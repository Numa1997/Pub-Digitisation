/* The guests' own booking form: off unless PUBLIC_BOOKING is "on". A robot check comes first, then the engine picks
   the table; the guest never learns which tables are taken or by whom. */
import * as Engine from "../../src/engine/engine.mjs";
import { Refusal } from "./http.mjs";
import { id, whole, date, name } from "./validate.mjs";
import { append, dayQuery, asLive, clock } from "./bookings.mjs";
import { linkStatements } from "./guests.mjs";

/* ---- tunable constants ---- */
const MAX_STAY_MINUTES = 180;            // longest stay a guest can book without asking the staff
const PUBLIC_DAYS_AHEAD = 90;
const TRIES = 3;                         // other tables tried when the suggested one is taken in the same moment
const VERIFY_TIMEOUT = 5000;             // ms to wait for the robot check's answer
const GUEST = { id: "guest", role: "guest" };

/* Turnstile, Cloudflare's robot check: the page's token is worth nothing until Cloudflare confirms it here */
async function human(env, token, address) {
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const r = await fetch(env.TURNSTILE_VERIFY_URL, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(VERIFY_TIMEOUT),
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, ...(address ? { remoteip: address } : {}) }) });
    return (await r.json()).success === true;
  } catch (e) { console.error(JSON.stringify({ event: "turnstile-failed", reason: e.name })); return false; }
}
async function bookPublic(env, M, venue, body, address) {
  if (env.PUBLIC_BOOKING !== "on" || !env.TURNSTILE_SECRET) throw new Refusal(404, "not-found");
  const op = id(body.op, "op"), who = name(body.name, "name"), day = date(body.date, "date");
  const n = whole(body.n, "n", 1), start = whole(body.start, "start"), len = whole(body.len, "len", 1);
  const now = clock(M, env.TIME_ZONE);
  if (len * M.slotMinutes > MAX_STAY_MINUTES) throw new Refusal(400, "bad-input", { field: "len" });
  if (day < now.date || day > Engine.shiftDate(now.date, PUBLIC_DAYS_AHEAD) || (day === now.date && start <= now.slot)) throw new Refusal(400, "bad-input", { field: "date" });
  if (!await human(env, body.robotCheck, address)) throw new Refusal(403, "robot-check");
  const rid = "g" + crypto.randomUUID();
  for (let k = 0; k < TRIES; k++) {
    const live = asLive((await dayQuery(env, venue, day).all()).results);
    const best = start + len <= M.S ? Engine.suggest(M, live, { date: day, start, len, n })[0] : null;
    if (!best) break;
    const p = { rid, n, date: day, tables: best.ids, start, len }, link = await linkStatements(env, venue, rid, day, GUEST);
    try {
      await append(env, M, venue, { type: "book", op, prev: 0, undo: null, p, name: who }, GUEST, link.statements);
      return { booked: { date: day, from: Engine.slotClock(M, start), to: Engine.slotClock(M, start + len), guests: n, tables: best.ids }, token: link.token };
    } catch (e) { if (!(e instanceof Refusal) || e.code !== "law") throw e; }
  }
  throw new Refusal(409, "full");
}

export { bookPublic };
