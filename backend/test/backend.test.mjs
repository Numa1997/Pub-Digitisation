/* The backend, tested as it would run: the real Worker, a real local database, signed tokens, real connections. */
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import * as Engine from "../../src/engine/engine.mjs";
import { remoteStore } from "../adapter/store.mjs";
import { restoreSql } from "../restore.mjs";
import { refusal, deployConfig } from "../release.mjs";
import { VENUES } from "./venues.mjs";
import { startBackend } from "./harness.mjs";

/* ---- tunable constants ---- */
const HOSTS = 12;                        // hosts of the pub, so that no single one meets the rate limit
const RACES = 15, RIVALS = 6;            // races for one table, and hosts in each race
const RANDOM_STEPS = 60, AT_ONCE = 4;    // rounds of random changes, and how many are sent together
const SEED = 20261223;
const WAIT = 8000;                       // ms a screen may take to show another screen's change (the slow poll is off)

const M = Engine.model(VENUES[0]), CAFE = Engine.model(VENUES[1]);
const day = k => Engine.shiftDate(new Date().toISOString().slice(0, 10), k);
const host = k => `host${k % HOSTS}`;
let b, count = 0;
const fresh = prefix => `${prefix}${++count}`;
const booking = (more = {}) => ({ rid: fresh("r"), name: "Murphy", n: 2, date: day(1), tables: ["500"], start: 0, len: 4, ...more });
const send = (who, body, venue = "pub") => b.call(who, "POST", `/api/venues/${venue}/events`, { op: fresh("op"), prev: 0, ...body });
const readAll = async (who = "manager", venue = "pub") => {
  const events = []; let page;
  do { page = (await b.call(who, "GET", `/api/venues/${venue}/log?after=${events.length}`)).body; events.push(...page.events); } while (page.more);
  return { events, erasures: page.erasures };
};
const codes = r => r.body.reasons?.map(x => x.code);
/* repeatable random numbers in [0, 1) (mulberry32) */
const random = (a => () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; })(SEED);
const pick = list => list[Math.floor(random() * list.length)];
const until = async (what, ok) => { const end = Date.now() + WAIT; while (!ok()) { assert.ok(Date.now() < end, "waited too long for: " + what); await new Promise(r => setTimeout(r, 20)); } };

before(async () => { b = await startBackend({ members: [["pub", "owner", "owner"], ["pub", "manager", "manager"], ["cafe", "stranger", "owner"],
  ...Array.from({ length: HOSTS }, (_, k) => ["pub", host(k), "host"])] }); });
after(() => b?.stop());

describe("the law on the server", () => {
  test("simultaneous bookings of one table: exactly one succeeds", async () => {
    for (let k = 0; k < RACES; k++) {
      const start = k * 3;                                   // every rival starts a little later, all overlap
      const answers = await Promise.all(Array.from({ length: RIVALS }, (_, j) => send(host(k + j), { type: "book", p: booking({ date: day(2), start: start + j % 3, len: 3 }) })));
      assert.equal(answers.filter(r => r.status === 201).length, 1, `race ${k}: ` + answers.map(r => r.status));
      answers.filter(r => r.status !== 201).forEach(r => { assert.equal(r.status, 409); assert.deepEqual(codes(r), ["taken"]); });
      const { rid } = (await readAll()).events.at(-1).p;     // free the table for the next race
      assert.equal((await send(host(k), { type: "cancel", rid, prev: (await readAll()).events.length })).status, 201);
    }
  });
  test("two simultaneous changes of one booking: exactly one succeeds", async () => {
    const p = booking({ date: day(3) }), { body } = await send(host(1), { type: "book", p });
    const answers = await Promise.all([1, 2, 3].map(j => send(host(j), { type: "move", to: { ...p, start: 10 * j }, prev: body.seq })));
    assert.deepEqual(answers.map(r => r.status).sort(), [201, 409, 409]);
    assert.ok(answers.filter(r => r.status === 409).every(r => r.body.error === "stale"));
  });
  test("a party that does not fit is refused, with the reason", async () => {
    const cases = [[{ n: 4 }, "too-many"], [{ tables: ["500", "510"], n: 4 }, null], [{ tables: ["180"], n: 1 }, "seats-unknown"], [{ tables: ["nowhere"] }, "unknown-table"],
      [{ tables: ["500", "500"] }, "table-twice"], [{ tables: [] }, "no-table"], [{ start: M.S - 2, len: 4 }, "outside-hours"], [{ date: day(5000) }, "date-out-of-range"], [{ date: day(-400) }, "date-out-of-range"]];
    for (const [more, code] of cases) {
      const p = booking({ date: day(4), ...more }), r = await send(host(2), { type: "book", p });
      const expected = code ?? (Engine.law(M, new Map(), p).ok ? "none" : Engine.law(M, new Map(), p).reasons[0].code);
      if (expected === "none") assert.equal(r.status, 201); else { assert.equal(r.status, 409, JSON.stringify(more)); assert.ok(codes(r).includes(expected), `${expected} in ${codes(r)}`); }
    }
    const extra = await send(host(2), { type: "book", p: booking({ date: day(5), n: 3 }) });   // 500 has 2 chairs + 1 extra
    assert.equal(extra.status, 201);
  });
  test("input that is not a booking is refused", async () => {
    const p = booking(), wrong = [{ type: "book" }, { type: "erase", p }, { type: "book", p: { ...p, name: " " } }, { type: "book", p: { ...p, name: "x".repeat(81) } }, { type: "book", p: { ...p, date: "2027-02-30" } },
      { type: "book", p: { ...p, n: 1.5 } }, { type: "book", p: { ...p, tables: "500" } }, { type: "book", p: { ...p, rid: "a b" } }, { type: "book", p, prev: -1 }, { type: "book", p, op: "'; DROP TABLE events" }];
    for (const w of wrong) assert.equal((await send(host(3), w)).status, 400, JSON.stringify(w));
    assert.equal((await b.call(host(3), "POST", "/api/venues/pub/events", { op: "big", prev: 0, type: "book", p: { ...p, name: "x".repeat(9000) } })).status, 413);
    assert.equal((await b.call(host(3), "POST", "/api/venues/pub/events", "text", { "content-type": "text/plain" })).status, 415);
  });
  test("the same change sent twice counts once", async () => {
    const body = { op: fresh("op"), type: "book", p: booking({ date: day(6) }) };
    const [x, y] = await Promise.all([send(host(4), body), send(host(4), body)]), again = await send(host(4), body);
    assert.deepEqual([x.status, y.status].sort(), [200, 201]); assert.equal(again.status, 200);
    assert.equal(new Set([x, y, again].map(r => r.body.seq)).size, 1);
    assert.equal((await send(host(5), body)).status, 409);   // somebody else's op
  });
  test("undo: only the exact inverse, and only once", async () => {
    const p = booking({ date: day(7) }), { seq } = (await send(host(5), { type: "book", p })).body;
    assert.equal((await send(host(5), { type: "move", to: { ...p, start: 9 }, prev: seq, undo: seq })).body.error, "not-an-undo");
    const undone = await send(host(5), { type: "cancel", rid: p.rid, prev: seq, undo: seq }); assert.equal(undone.status, 201);
    const back = await send(host(5), { type: "book", p, prev: undone.body.seq }); assert.equal(back.status, 201);
    assert.equal((await send(host(5), { type: "cancel", rid: p.rid, prev: back.body.seq, undo: seq })).status, 409);
  });
});

describe("access", () => {
  const LOG = "/api/venues/pub/log";
  test("without a valid sign-in nothing is answered", async () => {
    const jwt = async (id, options) => (await b.call(null, "GET", LOG, undefined, { "cf-access-jwt-assertion": await b.token(id, options) })).status;
    assert.equal((await b.call(null, "GET", LOG)).status, 401);
    assert.equal(await jwt("host1"), 200);
    assert.equal(await jwt("host1", { key: b.stranger }), 401);
    assert.equal(await jwt("host1", { audience: "another-application" }), 401);
    assert.equal(await jwt("host1", { issuer: "https://elsewhere.example.com" }), 401);
    assert.equal(await jwt("host1", { expires: "-1m" }), 401);
    assert.equal((await b.call(null, "GET", LOG, undefined, { "cf-access-jwt-assertion": "e30.e30." })).status, 401);
    assert.equal((await b.call(null, "POST", "/api/venues/pub/events", { op: "x", prev: 0, type: "book", p: booking() })).status, 401);
  });
  test("a member of one venue neither reads nor changes another, and cannot tell that it exists", async () => {
    const foreign = await b.call("stranger", "GET", LOG), missing = await b.call("stranger", "GET", "/api/venues/no-such-venue/log");
    const { ref, ...said } = foreign.body, { ref: other, ...alsoSaid } = missing.body;
    assert.deepEqual([foreign.status, said, typeof ref, typeof other], [404, { error: "not-found" }, "string", "string"]); assert.deepEqual([missing.status, alsoSaid], [404, said]);
    for (const [method, path, body] of [["POST", "/events", { op: "x", prev: 0, type: "book", p: booking() }], ["GET", "/guests/r1"], ["DELETE", "/guests/r1"], ["POST", "/guests/r1/link", {}], ["GET", "/staff"], ["GET", "/live"]])
      assert.equal((await b.call("stranger", method, "/api/venues/pub" + path, body)).status, 404, path);
    assert.equal((await b.call("nobody", "GET", LOG)).status, 404);
    const table = CAFE.ids.find((id, t) => CAFE.known[t]);
    assert.equal((await send("stranger", { type: "book", p: booking({ tables: [table], len: 2 }) }, "cafe")).status, 201);
    assert.equal((await readAll("stranger", "cafe")).events.length, 1);
  });
  test("each role does only what it may", async () => {
    const p = booking({ date: day(8) }); await send(host(6), { type: "book", p });
    const status = async (who, method, path, body) => (await b.call(who, method, "/api/venues/pub" + path, body)).status;
    assert.deepEqual([await status(host(6), "GET", `/guests/${p.rid}`), await status("manager", "GET", `/guests/${p.rid}`)], [403, 200]);
    assert.deepEqual([await status(host(6), "DELETE", `/guests/${p.rid}`), await status(host(6), "GET", "/staff"), await status("manager", "GET", "/staff")], [403, 403, 403]);
    assert.equal(await status("manager", "POST", "/staff", { email: "x@example.com", role: "owner" }), 403);
    const added = await b.call("owner", "POST", "/api/venues/pub/staff", { email: "New@Example.com", role: "host" }); assert.equal(added.status, 201);
    assert.equal(await status("new", "GET", "/log"), 200);
    assert.equal(await status("owner", "PUT", `/staff/${added.body.id}`, { role: "manager" }), 200);
    assert.equal(await status("owner", "DELETE", `/staff/${added.body.id}`), 200);
    assert.equal(await status("new", "GET", "/log"), 404);   // at once, although the token is still valid
    assert.equal(await status("owner", "DELETE", "/staff/owner"), 409); assert.equal(await status("owner", "PUT", "/staff/owner", { role: "host" }), 409);
  });
  test("a request made by another website is refused", async () => {
    const body = { op: fresh("op"), prev: 0, type: "book", p: booking({ date: day(9) }) }, from = origin => b.call(host(7), "POST", "/api/venues/pub/events", body, { origin });
    assert.equal((await from("https://elsewhere.example.com")).status, 403); assert.equal((await from(b.base)).status, 201);
    assert.equal((await b.call(host(7), "GET", "/api/venues/pub/live")).status, 403);
  });
  test("answers carry the security headers", async () => {
    const { headers } = await b.call(host(7), "GET", LOG);
    assert.equal(headers.get("cache-control"), "no-store"); assert.equal(headers.get("x-content-type-options"), "nosniff"); assert.match(headers.get("content-security-policy"), /default-src 'none'/);
  });
});

describe("guests", () => {
  const guest = (method, token) => b.call("host0", method, "/api/public/guest", undefined, token ? { authorization: "Bearer " + token } : {});
  test("a guest sees what is stored, and deletes it without breaking the log", async () => {
    const p = booking({ date: day(10), name: "Zebedee Quill" }), { seq } = (await send(host(8), { type: "book", p })).body;
    await send(host(8), { type: "move", to: { ...p, start: 8 }, prev: seq });
    const first = (await b.call("manager", "POST", `/api/venues/pub/guests/${p.rid}/link`, {})).body.token, { token } = (await b.call("manager", "POST", `/api/venues/pub/guests/${p.rid}/link`, {})).body;
    assert.equal((await guest("GET", first)).status, 404); assert.equal((await guest("GET", "0".repeat(32))).status, 404); assert.equal((await guest("GET")).status, 404);
    const seen = (await guest("GET", token)).body;
    assert.deepEqual(seen.personal, { name: "Zebedee Quill" }); assert.deepEqual(seen.changes.map(c => [c.type, c.role]), [["book", "host"], ["move", "host"]]);
    assert.equal(seen.booking.from, Engine.slotClock(M, 8)); assert.ok(seen.why && seen.nameDeletedAfter > day(10));

    const held = (await readAll()).events;
    assert.deepEqual((await guest("DELETE", token)).body, { erased: true, cancelled: true });
    assert.equal((await guest("GET", token)).status, 404);
    const now = (await readAll()).events;
    assert.ok(JSON.stringify(held).includes("Zebedee")); assert.ok(!JSON.stringify(now).includes("Zebedee"));
    const plain = list => list.map(({ p, from, to, ...e }) => ({ ...e, b: [p, from, to].map(x => x && { ...x, name: 0 }) }));
    assert.deepEqual(plain(now).slice(0, held.length), plain(held));   // nothing but the name has changed
    assert.deepEqual([now.at(-1).type, now.at(-1).by.role], ["cancel", "guest"]);
    assert.equal((await send(host(8), { type: "book", p, prev: now.at(-1).seq })).body.error, "erased");
    const record = (await b.call("manager", "GET", `/api/venues/pub/guests/${p.rid}`)).body;
    assert.equal(record.personal, null); assert.equal(record.erased.role, "guest");
  });
  test("the booking form: robot check, a table of the engine's choice, no word about others", async () => {
    const book = (more, address) => b.call("host0", "POST", "/api/public/venues/pub/book", { op: fresh("op"), name: "Walsh", n: 2, date: day(11), start: 12, len: 8, robotCheck: b.PASS, ...more }, { "cf-connecting-ip": address ?? "192.0.2.1" });
    assert.equal((await book({ robotCheck: "robot" })).status, 403); assert.equal((await book({ robotCheck: undefined })).status, 403);
    const [x, y] = await Promise.all([book(), book()]);
    assert.deepEqual([x.status, y.status], [201, 201], JSON.stringify([x.body, y.body])); assert.notDeepEqual(x.body.booked.tables, y.body.booked.tables);
    assert.equal((await guest("GET", x.body.token)).body.personal.name, "Walsh");
    const full = await book({ n: 500 }); assert.deepEqual([full.status, full.body.error, Object.keys(full.body).sort()], [409, "full", ["error", "ref"]]);
    assert.equal((await book({ date: day(-2) })).status, 400); assert.equal((await book({ len: 40 })).status, 400);
  });
  test("names older than the retention period are deleted by the daily run", async () => {
    await b.sql(`INSERT INTO bookings VALUES ('pub', 'old', 0, 1, '${day(-40)}', 0, 4, 2, '["500"]', 0); INSERT INTO guests VALUES ('pub', 'old', 'Old Name', NULL)`);
    const before = (await readAll()).erasures;
    assert.equal((await fetch(b.base + "/cdn-cgi/handler/scheduled")).status, 200);
    const [guests, entry] = await b.sql("SELECT * FROM guests WHERE rid = 'old'; SELECT seq, action, role FROM admin_log WHERE subject = 'old'");
    assert.deepEqual([guests, entry.length, entry[0].action, entry[0].role], [[], 1, "erase", "system"]);
    assert.ok(entry[0].seq > before); assert.equal((await readAll()).erasures, entry[0].seq);
  });
  test("a visitor who asks too often is stopped", async () => {
    const answers = []; for (let k = 0; k < 12; k++) answers.push((await b.call("host0", "GET", "/api/public/guest", undefined, { "cf-connecting-ip": "192.0.2.99" })).status);
    assert.ok(answers.includes(429), String(answers));
  });
});

describe("the log", () => {
  test("replaying it gives exactly the occupancy the database holds", async () => {
    const dates = [day(20), day(21)], known = new Map();     // rid -> {p, seq, alive} as last seen
    const p0 = () => { const [ids] = [pick([...M.ids.filter((_, t) => M.known[t]).map(id => [id]), ...M.combinations.map(c => c.ids)])]; return { rid: fresh("q"), name: "Kelly", tables: ids, n: Math.max(1, Engine.limits(M, ids).min), date: pick(dates), start: Math.floor(random() * (M.S - 8)), len: 1 + Math.floor(random() * 8) }; };
    let accepted = 0, refused = 0;
    for (let k = 0; k < RANDOM_STEPS; k++) {
      const used = new Set(), jobs = Array.from({ length: AT_ONCE }, (_, j) => {
        const live = [...known.values()].filter(x => x.alive && !used.has(x.p.rid)), x = live.length && random() < .5 ? pick(live) : null; if (x) used.add(x.p.rid);
        const c = !x ? { type: "book", p: p0() } : random() < .4 ? { type: "cancel", rid: x.p.rid, prev: x.seq } : { type: "move", to: { ...p0(), rid: x.p.rid }, prev: x.seq };
        return send(host(k * AT_ONCE + j), c).then(r => ({ c, r, x }));
      });
      for (const { c, r, x } of await Promise.all(jobs)) {
        if (r.status !== 201) { assert.equal(r.status, 409, JSON.stringify(r.body)); refused++; continue; }
        accepted++; const p = c.p ?? c.to ?? x.p; known.set(p.rid, { p, seq: r.body.seq, alive: c.type !== "cancel" });
      }
    }
    const { events } = await readAll(), live = Engine.fold(events), all = [...new Set([...live.values()].map(p => p.date))];
    assert.deepEqual(events.map(e => e.seq), events.map((_, k) => k + 1));
    assert.equal(Engine.maxOccupancy(M, live, all), 1); assert.deepEqual(Engine.audit(M, live), []);
    const [claims, rows] = await b.sql("SELECT date, tbl, slot, rid FROM claims WHERE venue = 'pub'; SELECT rid FROM bookings WHERE venue = 'pub' AND alive = 1");
    const stored = new Map(all.map(d => [d, new Uint16Array(M.N * M.S)])); claims.forEach(c => { stored.get(c.date)[M.index[c.tbl] * M.S + c.slot]++; });
    all.forEach(d => assert.deepEqual(stored.get(d), Engine.occupancy(M, live, d)));
    assert.deepEqual(rows.map(r => r.rid).sort(), [...live.keys()].sort());
    assert.ok(accepted > 50 && refused > 5, `${accepted} accepted, ${refused} refused`);
  });
  test("nobody can rewrite it, not even with direct access to the database", async () => {
    /* one at a time: each statement is its own process on the same database file, and four at once can find it locked */
    for (const s of ["UPDATE events SET role = 'owner'", "DELETE FROM events", "UPDATE admin_log SET actor = 'x'", "DELETE FROM admin_log"])
      await assert.rejects(b.sql(s), e => /append-only/.test((e.stdout ?? "") + (e.stderr ?? "") + e.message));
  });
  test("it holds no name and no address", async () => {
    const text = JSON.stringify(await b.sql("SELECT * FROM events; SELECT * FROM admin_log"));
    assert.ok(!/Murphy|Kelly|Zebedee|Walsh|@/.test(text));
    assert.ok(!/Murphy|Kelly|Zebedee|Walsh/.test(b.log()), "a guest's name reached the server's own log");
  });
});

describe("the storage adapter", () => {
  /* a screen: the page's side of the storage module, as core.js uses it */
  async function screen(who, options = {}) {
    const window = new EventTarget(), kept = new Map(), refused = [], token = await b.token(who);
    const local = { key: k => "reservations.pub." + k, get: (k, def) => kept.has(k) ? kept.get(k) : def, set: (k, v) => { kept.set(k, v); } };
    const headers = { "cf-access-jwt-assertion": token }, net = { down: false };
    const store = await remoteStore({ venue: "pub", local, base: b.base, window, poll: 1e9, retry: [50, 100], reload: () => {},
      fetch: (url, o) => net.down ? Promise.reject(new TypeError("offline")) : fetch(url, { ...o, headers: { ...o.headers, ...headers } }),
      WebSocket: class extends WebSocket { constructor(url) { super(url, { headers: { ...headers, origin: b.base } }); } }, ...options });
    const s = { store, refused, net, kept, LOG: store.get("log.v1", null), append(ev) { s.LOG = store.get("log.v1", null); s.LOG.push({ ...ev, at: new Date().toISOString() }); store.set("log.v1", s.LOG); } };
    window.addEventListener("storage", e => { if (e.key === store.key("log.v1")) s.LOG = store.get("log.v1", null); });
    window.addEventListener("store:refused", e => { refused.push(e.detail); s.LOG = store.get("log.v1", null); });
    return s;
  }
  test("a change on one screen reaches the other; a refused one is taken back; undo and a lost connection work", async () => {
    const [x, y] = await Promise.all([screen(host(9)), screen(host(10))]);
    try {
      await new Promise(r => setTimeout(r, 300));            // both doorbell lines open
      const p = booking({ date: day(30), name: "Byrne" }), rival = booking({ date: day(30), start: 2 }), has = (s, rid) => Engine.fold(s.LOG).has(rid);
      x.append({ type: "book", p }); assert.ok(has(x, p.rid));   // visible at once on the screen that made it
      await until("the booking on the second screen", () => has(y, p.rid));
      assert.equal(Engine.fold(y.LOG).get(p.rid).name, "Byrne");

      y.append({ type: "book", p: rival });
      await until("the refusal", () => y.refused.length === 1);
      assert.equal(y.refused[0].reasons[0].code, "taken"); assert.ok(!has(y, rival.rid));

      x.net.down = true;                                     // three changes made offline, the last one undoing the second
      const later = { ...p, start: 20 };
      x.append({ type: "move", from: p, to: later }); const k = x.LOG.length - 1;
      x.append({ ...Engine.inverse(x.LOG[k]), undo: k });
      await new Promise(r => setTimeout(r, 200)); assert.equal(x.store.waiting(), 2);
      x.net.down = false;
      await until("the waiting changes", () => x.store.waiting() === 0 && y.LOG.length === x.LOG.length);
      assert.equal(Engine.fold(y.LOG).get(p.rid).start, p.start); assert.equal(y.LOG.at(-1).undo, y.LOG.length - 2);
      assert.notEqual(Engine.undoTarget(y.LOG), y.LOG.length - 1);

      await b.call("manager", "DELETE", `/api/venues/pub/guests/${p.rid}`);
      await until("the deleted name to vanish", () => !JSON.stringify([x.LOG, y.LOG]).includes("Byrne"));
      x.store.set("view", "floor"); assert.equal(x.store.get("view"), "floor"); assert.deepEqual([...x.kept.keys()], ["view"]);   // the log never touches the browser's storage
    } finally { x.store.close(); y.store.close(); }
  });
});

describe("arrived, note and no-show", () => {
  const NOTE = "Wheelchair, Zebrafish";
  const one = async rid => (await readAll()).events.filter(e => (e.p ?? e.to).rid === rid);
  const claimed = async rid => (await b.sql(`SELECT slot FROM claims WHERE venue = 'pub' AND rid = '${rid}' ORDER BY slot`))[0].map(c => c.slot);
  test("arrived is set and unset by a move, ignored on a new booking, and leaves the claims alone", async () => {
    const p = booking({ date: day(20), arrived: true }), first = await send(host(1), { type: "book", p });
    assert.equal(first.status, 201);
    const { arrived, ...plain } = p;
    assert.equal((await one(p.rid))[0].p.arrived, undefined);
    const set = await send(host(2), { type: "move", to: { ...plain, arrived: true }, prev: first.body.seq });
    assert.equal(set.status, 201);
    assert.equal((await one(p.rid)).at(-1).to.arrived, true);
    assert.deepEqual(await claimed(p.rid), [0, 1, 2, 3]);
    assert.equal((await send(host(3), { type: "move", to: plain, prev: set.body.seq })).status, 201);
    assert.equal((await one(p.rid)).at(-1).to.arrived, undefined);
    assert.equal((await send(host(4), { type: "move", to: { ...plain, arrived: false }, prev: (await readAll()).events.at(-1).seq })).status, 400);
  });
  test("a shorter booking frees its later slots at once", async () => {
    const p = booking({ date: day(21), len: 6 }), first = await send(host(1), { type: "book", p });
    assert.equal((await send(host(2), { type: "book", p: booking({ date: day(21), start: 4, len: 2 }) })).status, 409);
    assert.equal((await send(host(3), { type: "move", to: { ...p, len: 4 }, prev: first.body.seq })).status, 201);
    assert.deepEqual(await claimed(p.rid), [0, 1, 2, 3]);
    assert.equal((await send(host(4), { type: "book", p: booking({ date: day(21), start: 4, len: 2 }) })).status, 201);
  });
  test("a no-show is recorded, any other reason is refused, and it can be undone", async () => {
    const p = booking({ date: day(22) }), first = await send(host(1), { type: "book", p });
    assert.equal((await send(host(2), { type: "cancel", rid: p.rid, why: "rude", prev: first.body.seq })).status, 400);
    const gone = await send(host(3), { type: "cancel", rid: p.rid, why: "noshow", prev: first.body.seq });
    assert.equal(gone.status, 201);
    assert.equal((await one(p.rid)).at(-1).why, "noshow");
    assert.equal((await send(host(4), { type: "book", p, undo: gone.body.seq, prev: gone.body.seq })).status, 201);
  });
  test("a note is shown to staff and guest, kept out of every log, and erased with the name", async () => {
    const p = booking({ date: day(23), note: `  ${NOTE}  ` });
    assert.equal((await send(host(1), { type: "book", p: { ...p, note: "x".repeat(141) } })).status, 400);
    const first = await send(host(1), { type: "book", p });
    assert.equal(first.status, 201);
    assert.equal((await one(p.rid))[0].p.note, NOTE);
    assert.equal((await b.call("manager", "GET", `/api/venues/pub/guests/${p.rid}`)).body.personal.note, NOTE);
    const logs = async () => JSON.stringify(await b.sql("SELECT * FROM events; SELECT * FROM admin_log")) + b.log();
    assert.ok(!(await logs()).includes("Zebrafish"));
    const [events] = await b.sql(`SELECT body FROM events WHERE rid = '${p.rid}'`);
    assert.equal(JSON.parse(events[0].body).noteChanged, true);
    assert.equal((await b.call("manager", "DELETE", `/api/venues/pub/guests/${p.rid}`)).status, 200);
    assert.ok(!JSON.stringify([await readAll(), await b.sql("SELECT * FROM guests"), await logs()]).includes("Zebrafish"));
  });
});

describe("door, errors, release and way back", () => {
  const LOG = "/api/venues/pub/log";
  test("every file and path needs the sign-in, and the reply says nothing else", async () => {
    for (const path of ["/", "/app.html", "/guest.html", "/nothing", "/api/me", "/api/version", LOG, "/api/venues/pub/live", "/api/venues/pub/backup", "/api/public/guest"]) {
      const r = await b.call(null, "GET", path);
      assert.deepEqual([r.status, r.body.error, Object.keys(r.body).sort()], [401, "sign-in", ["error", "ref"]], path);
    }
    assert.equal((await b.call("nobody", "GET", "/app.html")).status, 404);
  });
  test("unknown key ids do not make the keys be fetched again and again", async () => {
    await b.call("owner", "GET", "/api/me");
    const before = b.keyFetches();
    for (let k = 0; k < 8; k++) assert.equal((await b.call(null, "GET", LOG, undefined, { "cf-access-jwt-assertion": await b.token("owner", { key: b.stranger, kid: "forged" + k }) })).status, 401);
    assert.ok(b.keyFetches() - before <= 1, `${b.keyFetches() - before} fetches`);
  });
  test("a refusal gets a reference number that can be looked up, without personal data, a few a minute", async () => {
    await b.sql("DELETE FROM errors");
    const r = await b.call("stranger", "DELETE", "/api/venues/pub/guests/Zebrafish");
    await new Promise(done => setTimeout(done, 500));
    const [[row]] = await b.sql(`SELECT route, status, reason FROM errors WHERE ref = '${r.body.ref}'`);
    assert.deepEqual(row, { route: "DELETE /api/venues/pub/guests/:id", status: 404, reason: "not-found" });
    for (let k = 0; k < 30; k++) await b.call(null, "GET", "/Zebrafish" + k);
    await new Promise(done => setTimeout(done, 500));
    const [rows] = await b.sql("SELECT * FROM errors");
    assert.ok(rows.length <= 20, String(rows.length)); assert.ok(!JSON.stringify(rows).includes("Zebrafish"));
  });
  test("a backup restored into an empty database gives the same occupancy", async () => {
    await send(host(1), { type: "book", p: booking({ date: day(30), name: "O'Hara", note: "by the window" }) });
    assert.equal((await b.call(host(1), "GET", "/api/venues/pub/backup")).status, 403);
    const { body } = await b.call("owner", "GET", "/api/venues/pub/backup");
    const empty = await startBackend();
    try {
      await empty.load(restoreSql(body));
      const cells = "SELECT date, tbl, slot, rid FROM claims WHERE venue = 'pub' ORDER BY date, tbl, slot";
      const [there] = await empty.sql(cells), [here] = await b.sql(cells);
      assert.ok(here.length > 0); assert.deepEqual(there, here);
      assert.deepEqual((await empty.call("owner", "GET", "/api/venues/pub/backup")).body.tables, body.tables);
    } finally { await empty.stop(); }
  });
  test("only a commit on main with green checks is released", async () => {
    const commit = "a".repeat(40), github = (status, runs) => async url => ({ ok: true, json: async () => url.includes("compare") ? { status } : { check_runs: runs } });
    const green = [{ name: "build", status: "completed", conclusion: "success" }];
    assert.equal(await refusal(commit, github("behind", green)), null);
    assert.match(await refusal(commit, github("ahead", green)), /not on main/);
    assert.match(await refusal(commit, github("identical", [])), /no green/);
    assert.match(await refusal(commit, github("identical", [...green, { name: "deploy", status: "completed", conclusion: "failure" }])), /red/);
    assert.match(await refusal(undefined), /no commit/);
    assert.equal(deployConfig('{"d1_databases":[{}]}', { D1_DATABASE_ID: "x" }).workers_dev, false);
    assert.throws(() => deployConfig('{"d1_databases":[{}]}', {}));
  });
});
