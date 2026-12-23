/* The event log on the server: reading it, and adding one event if the law allows it.

   How two hosts are kept from double-booking a table. Each accepted event is written in one transaction together
   with one row of "claims" per table and slot it occupies. The primary key of that table has room for one booking
   per table and slot. When two requests pass the engine's check at the same moment, the database still runs their
   transactions one after the other: the second finds a row taken, and all of it is undone. The engine is then asked
   again with the new state and gives the reason in words. The constraint decides; the engine explains. */
import * as Engine from "../../src/engine/engine.mjs";
import { Refusal } from "./http.mjs";

/* ---- tunable constants ---- */
const PAGE_EVENTS = 500;                 // events per answer when the log is read
const TRIES = 4;                         // how often a change is re-examined after losing a race
const MAX_DAYS_AHEAD = 730;              // a booking lies at most this far in the future
const ERASED = "Erased guest";           // shown in place of a deleted name

/* now on the venue's clock: calendar date, working day (see Engine.businessDay) and slot */
function clock(M, zone, now = new Date()) {
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(now).map(x => [x.type, x.value]));
  return Engine.businessDay(M, `${part.year}-${part.month}-${part.day}`, Number(part.hour) * 60 + Number(part.minute));
}
const asBooking = r => ({ rid: r.rid, name: r.name ?? ERASED, n: r.n, date: r.date, tables: JSON.parse(r.tables), start: r.start, len: r.len,
  ...(r.arrived ? { arrived: true } : {}), ...(r.note ? { note: r.note } : {}) });
const nameless = ({ name, note, ...p }) => p;           // what the log keeps: nothing personal
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/* the live bookings of one date, as the engine wants them */
const dayQuery = (env, venue, date) => env.DB.prepare(
  `SELECT b.rid, b.n, b.date, b.tables, b.start, b.len, b.arrived, g.name FROM bookings b LEFT JOIN guests g ON g.venue = b.venue AND g.rid = b.rid
   WHERE b.venue = ? AND b.date = ? AND b.alive = 1`).bind(venue, date);
const asLive = rows => new Map(rows.map(r => [r.rid, asBooking(r)]));

/* events after number "after", names and notes joined in; "erasures" grows when a name was deleted, which tells a page to read again */
async function readLog(env, venue, after) {
  const [events, erased] = await env.DB.batch([
    env.DB.prepare(`SELECT e.seq, e.at, e.type, e.undo, e.op, e.role, e.actor, e.body, g.name, g.note FROM events e
      LEFT JOIN guests g ON g.venue = e.venue AND g.rid = e.rid WHERE e.venue = ? AND e.seq > ? ORDER BY e.seq LIMIT ?`).bind(venue, after, PAGE_EVENTS),
    env.DB.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM admin_log WHERE venue = ? AND action = 'erase'").bind(venue),
  ]);
  const named = (body, name, note) => Object.fromEntries(Object.entries(body).map(([k, v]) =>
    [k, ["p", "from", "to"].includes(k) ? { rid: v.rid, name: name ?? ERASED, ...v, ...(note ? { note } : {}) } : v]));
  return {
    events: events.results.map(e => ({ seq: e.seq, at: e.at, type: e.type, ...named(JSON.parse(e.body), e.name, e.note), ...(e.undo ? { undo: e.undo } : {}), op: e.op, by: { role: e.role, id: e.actor } })),
    more: events.results.length === PAGE_EVENTS, erasures: erased.results[0].seq,
  };
}

/* Is this change allowed in the present state? Returns the event body and the booking it leaves behind, or the
   earlier answer if the same op was already accepted; otherwise throws the reason. */
async function decide(env, M, venue, ch, who) {
  const rid = ch.p.rid, day = ch.p.date ?? "";
  const [opRow, curRow, dayRows, undoRow, erasedRow] = (await env.DB.batch([
    env.DB.prepare("SELECT seq, at, type, rid, actor FROM events WHERE venue = ? AND op = ?").bind(venue, ch.op),
    env.DB.prepare(`SELECT b.rid, b.alive, b.seq, b.n, b.date, b.tables, b.start, b.len, b.arrived, g.note FROM bookings b
      LEFT JOIN guests g ON g.venue = b.venue AND g.rid = b.rid WHERE b.venue = ? AND b.rid = ?`).bind(venue, rid),
    dayQuery(env, venue, day),
    env.DB.prepare(`SELECT type, undo, body, EXISTS (SELECT 1 FROM events u WHERE u.venue = e.venue AND u.undo = e.seq) AS undone
      FROM events e WHERE venue = ? AND seq = ?`).bind(venue, ch.undo ?? 0),
    env.DB.prepare("SELECT 1 AS x FROM admin_log WHERE venue = ? AND subject = ? AND action = 'erase' LIMIT 1").bind(venue, rid),
  ])).map((r, i) => i === 2 ? r.results : r.results[0]);

  if (opRow) {
    if (opRow.rid !== rid || opRow.type !== ch.type || opRow.actor !== who.id) throw new Refusal(409, "op-used");
    return { done: { seq: opRow.seq, at: opRow.at, repeated: true } };
  }
  if ((curRow?.seq ?? 0) !== ch.prev) throw new Refusal(409, "stale", { seq: curRow?.seq ?? 0 });
  const current = curRow ? nameless(asBooking(curRow)) : null, alive = curRow?.alive === 1;
  if (ch.type === "book" ? alive : !alive) throw new Refusal(409, "stale", { seq: curRow?.seq ?? 0 });
  if (ch.type === "book" && erasedRow) throw new Refusal(409, "erased");

  const body = ch.type === "book" ? { p: ch.p } : ch.type === "cancel" ? { p: current } : { from: current, to: ch.p };
  if (ch.undo !== null) {                                   // an undo must be the exact inverse of a real, not yet undone event
    const target = undoRow && undoRow.undo === null && !undoRow.undone ? { type: undoRow.type, ...JSON.parse(undoRow.body) } : null;
    if (!target || !same(Engine.inverse(target), { type: ch.type, ...body })) throw new Refusal(409, "not-an-undo");
  }
  if (ch.type !== "cancel") {
    const today = clock(M, env.TIME_ZONE).date;
    if (day > Engine.shiftDate(today, MAX_DAYS_AHEAD) || day < Engine.shiftDate(today, -Number(env.RETENTION_DAYS))) throw new Refusal(409, "law", { reasons: [{ code: "date-out-of-range" }] });
    const verdict = Engine.law(M, asLive(dayRows), ch.p);
    if (!verdict.ok) throw new Refusal(409, "law", { reasons: verdict.reasons });
  }
  /* added after the undo comparison: why a booking was cancelled, and only the fact that a note changed */
  const noteChanged = ch.type !== "cancel" && (ch.note ?? null) !== (curRow?.note ?? null);
  return { body: { ...body, ...(ch.why ? { why: ch.why } : {}), ...(noteChanged ? { noteChanged: true } : {}) } };
}

/* everything one event writes, as the statements of one transaction */
function statements(env, venue, ch, body, who, at) {
  const p = ch.type === "move" ? body.to : body.p, alive = ch.type === "cancel" ? 0 : 1, sql = q => env.DB.prepare(q);
  const slots = Array.from({ length: p.len }, (_, j) => p.start + j);
  return [
    sql(`INSERT INTO events (venue, seq, at, type, rid, prev, undo, op, role, actor, body)
         SELECT ?1, COALESCE(MAX(seq), 0) + 1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM events WHERE venue = ?1 RETURNING seq`)
      .bind(venue, at, ch.type, p.rid, ch.prev, ch.undo, ch.op, who.role, who.id, JSON.stringify(body)),
    sql("DELETE FROM claims WHERE venue = ? AND rid = ?").bind(venue, p.rid),
    ...(alive ? [sql("INSERT INTO claims (venue, date, tbl, slot, rid) SELECT ?1, ?2, t.value, s.value, ?3 FROM json_each(?4) t, json_each(?5) s")
      .bind(venue, p.date, p.rid, JSON.stringify(p.tables), JSON.stringify(slots))] : []),
    sql(`INSERT INTO bookings (venue, rid, alive, seq, date, start, len, n, tables, arrived)
         VALUES (?1, ?2, ?3, (SELECT MAX(seq) FROM events WHERE venue = ?1), ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (venue, rid) DO UPDATE SET alive = excluded.alive, seq = excluded.seq, date = excluded.date, start = excluded.start,
           len = excluded.len, n = excluded.n, tables = excluded.tables, arrived = excluded.arrived`)
      .bind(venue, p.rid, alive, p.date, p.start, p.len, p.n, JSON.stringify(p.tables), p.arrived ? 1 : 0),
    /* a name or note that was erased never comes back, whatever a page still remembers */
    ...(ch.name ? [sql(`INSERT INTO guests (venue, rid, name, note) SELECT ?1, ?2, ?3, ?4
         WHERE NOT EXISTS (SELECT 1 FROM admin_log WHERE venue = ?1 AND subject = ?2 AND action = 'erase')
         ON CONFLICT (venue, rid) DO UPDATE SET name = excluded.name, note = excluded.note`).bind(venue, p.rid, ch.name, ch.note ?? null)] : []),
  ];
}

/* Add one event: decide, write, and if somebody else was faster, decide again on the new state.
   "extra" are statements that belong in the same transaction. */
async function append(env, M, venue, ch, who, extra = []) {
  for (let k = 0; k < TRIES; k++) {
    const { done, body } = await decide(env, M, venue, ch, who);
    if (done) return done;
    const at = new Date().toISOString();
    try { return { seq: (await env.DB.batch([...statements(env, venue, ch, body, who, at), ...extra]))[0].results[0].seq, at }; }
    catch (e) { if (!/UNIQUE constraint failed/.test(e.message)) throw e; }
  }
  throw new Refusal(503, "busy", {}, { "retry-after": "1" });
}

export { readLog, append, dayQuery, asLive, asBooking, clock, ERASED };
