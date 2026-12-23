/* What is stored about a guest: showing it, deleting it, and the private link that lets guests do both themselves. */
import * as Engine from "../../src/engine/engine.mjs";
import { Refusal } from "./http.mjs";
import { append, asBooking, clock } from "./bookings.mjs";

/* ---- tunable constants ---- */
const TOKEN_BYTES = 16;                  // 128 random bits: not guessable
const ERASE_TRIES = 3;                   // times an erasure looks again when the booking changes meanwhile
const ERASE_BATCH = 200;                 // names erased per venue and daily run (the next run takes the rest)
/* Shown to the guest. The legal basis and the period are unconfirmed (docs/cloudflare.md, part 5). */
const PURPOSE = "To keep a table for you and to recognise your booking when you arrive.";

const hex = bytes => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
const fingerprint = async token => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token)));

/* one line of the admin log, numbered in the database */
const adminEntry = (env, venue, action, subject, who, detail = null) => env.DB.prepare(
  `INSERT INTO admin_log (venue, seq, at, action, subject, role, actor, detail)
   SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7 FROM admin_log WHERE venue = ?1`)
  .bind(venue, new Date().toISOString(), action, subject, who.role, who.id, detail);

/* everything stored about one booking's guest, why, for how long, and every change made to the booking */
async function record(env, M, venue, rid) {
  const [b, events, erased] = (await env.DB.batch([
    env.DB.prepare("SELECT b.*, g.name, g.note FROM bookings b LEFT JOIN guests g ON g.venue = b.venue AND g.rid = b.rid WHERE b.venue = ? AND b.rid = ?").bind(venue.id, rid),
    env.DB.prepare("SELECT at, type, role, json_extract(body, '$.why') AS why FROM events WHERE venue = ? AND rid = ? ORDER BY seq").bind(venue.id, rid),
    env.DB.prepare("SELECT at, role FROM admin_log WHERE venue = ? AND subject = ? AND action = 'erase' ORDER BY seq LIMIT 1").bind(venue.id, rid),
  ])).map(r => r.results);
  if (!b.length) throw new Refusal(404, "not-found");
  const p = asBooking(b[0]);
  return {
    venue: venue.name,
    booking: { status: b[0].alive ? "booked" : "cancelled", date: p.date, from: Engine.slotClock(M, p.start), to: Engine.slotClock(M, p.start + p.len), guests: p.n, tables: p.tables },
    personal: erased.length ? null : { name: b[0].name, ...(b[0].note ? { note: b[0].note } : {}) },
    erased: erased[0] ?? null,
    why: PURPOSE,
    nameDeletedAfter: Engine.shiftDate(p.date, Number(env.RETENTION_DAYS)),
    keptAfterwards: "The booking without your name: date, time, tables and number of guests.",
    changes: events.map(({ why, ...e }) => ({ ...e, ...(why ? { why } : {}) })),
  };
}

/* A new private link for a booking; an older one stops working. The token itself is not stored. */
async function linkStatements(env, venue, rid, date, who) {
  const token = hex(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)));
  return { token, statements: [
    env.DB.prepare(`INSERT INTO guest_links (hash, venue, rid, expires) VALUES (?, ?, ?, ?)
      ON CONFLICT (venue, rid) DO UPDATE SET hash = excluded.hash, expires = excluded.expires`)
      .bind(await fingerprint(token), venue, rid, Engine.shiftDate(date, Number(env.RETENTION_DAYS))),
    adminEntry(env, venue, "link", rid, who),
  ] };
}
async function makeLink(env, venue, rid, who) {
  const b = await env.DB.prepare("SELECT b.date FROM bookings b JOIN guests g ON g.venue = b.venue AND g.rid = b.rid WHERE b.venue = ? AND b.rid = ?").bind(venue, rid).first();
  if (!b) throw new Refusal(404, "not-found");
  const { token, statements } = await linkStatements(env, venue, rid, b.date, who);
  await env.DB.batch(statements);
  return token;
}
/* the booking a guest's token opens; one answer for a wrong, an old and a missing token */
async function guestOf(env, request) {
  const token = /^Bearer ([0-9a-f]{32})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const row = token && await env.DB.prepare("SELECT venue, rid FROM guest_links WHERE hash = ? AND expires >= ?")
    .bind(await fingerprint(token), new Date().toISOString().slice(0, 10)).first();
  if (!row) throw new Refusal(404, "not-found");
  return row;
}

/* Delete the name and the note. A booking that is still to come is cancelled with it, since a table cannot be kept for nobody.
   The log stays whole: it never held the name. */
async function erase(env, M, venue, rid, who) {
  for (let k = 0; ; k++) {
    const b = await env.DB.prepare("SELECT alive, seq, date FROM bookings WHERE venue = ? AND rid = ?").bind(venue, rid).first();
    if (!b) throw new Refusal(404, "not-found");
    const removal = [
      env.DB.prepare("DELETE FROM guests WHERE venue = ? AND rid = ?").bind(venue, rid),
      env.DB.prepare("DELETE FROM guest_links WHERE venue = ? AND rid = ?").bind(venue, rid),
      adminEntry(env, venue, "erase", rid, who),
    ];
    const cancel = b.alive === 1 && b.date >= clock(M, env.TIME_ZONE).date;
    try {
      if (cancel) await append(env, M, venue, { type: "cancel", op: crypto.randomUUID(), prev: b.seq, undo: null, p: { rid }, name: null }, who, removal);
      else await env.DB.batch(removal);
      return { erased: true, cancelled: cancel };
    } catch (e) { if (e.code !== "stale" || k >= ERASE_TRIES) throw e; }   // changed by the staff in the same moment: look again
  }
}
/* the daily run: names of bookings older than the retention period */
async function eraseOld(env, venue, M) {
  const before = Engine.shiftDate(clock(M, env.TIME_ZONE).date, -Number(env.RETENTION_DAYS));
  const { results } = await env.DB.prepare("SELECT g.rid FROM guests g JOIN bookings b ON b.venue = g.venue AND b.rid = g.rid WHERE g.venue = ? AND b.date < ? LIMIT ?")
    .bind(venue, before, ERASE_BATCH).all();
  if (!results.length) return 0;
  const rids = JSON.stringify(results.map(r => r.rid)), at = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM guests WHERE venue = ?1 AND rid IN (SELECT value FROM json_each(?2))").bind(venue, rids),
    env.DB.prepare("DELETE FROM guest_links WHERE venue = ?1 AND rid IN (SELECT value FROM json_each(?2))").bind(venue, rids),
    env.DB.prepare(`INSERT INTO admin_log (venue, seq, at, action, subject, role, actor)
      SELECT ?1, (SELECT COALESCE(MAX(seq), 0) FROM admin_log WHERE venue = ?1) + j.key + 1, ?3, 'erase', j.value, 'system', 'system' FROM json_each(?2) j`).bind(venue, rids, at),
  ]);
  return results.length;
}

export { record, makeLink, linkStatements, guestOf, erase, eraseOld, adminEntry };
