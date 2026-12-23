// Unit tests of the reservation engine: node --test test/   (or: make test)
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import * as E from "../src/engine/engine.mjs";
import { DEFAULT_VENUE, readJSON } from "../tools/venue.mjs";
import { inlineModule } from "../tools/build.mjs";

/* ---- tunable constants ---- */
const RANDOM_ATTEMPTS = 5000;
const RANDOM_SEED = 20261213;
const DATES = ["2026-12-13", "2026-12-14"];

const pub = readJSON(DEFAULT_VENUE), M = E.model(pub);
const d0 = DATES[0];
const P = (rid, n, tables, start = 30, len = 8, date = d0) => ({ rid, name: "Test party", n, date, tables, start, len });
const live = (...ps) => new Map(ps.map(p => [p.rid, p]));
/* a small invented venue for rules the pub's file does not exercise */
const toy = {
  id: "toy", hours: { open: "18:00", close: "23:00", slotMinutes: 30 },
  sections: [{ id: "a", name: "A", tables: ["1", "2", "3"] }, { id: "b", name: "B", tables: ["4"] }],
  combinations: [{ tables: ["1", "2"], priority: 2 }, { tables: ["2", "3"], priority: 1, minGuests: 5, maxGuests: 9 }],
  tables: [{ id: "1", chairs: 4, extraChairs: 0 }, { id: "2", chairs: 4, extraChairs: 1 }, { id: "3", chairs: 2, extraChairs: 0 },
    { id: "4", chairs: 6, extraChairs: 2, minGuests: 4, maxGuests: 7 }],
};
const TM = E.model(toy);

test("time slots come from the venue's hours", () => {
  assert.equal(M.S, 56);                                       // 11:00 to 01:00 in 15 minutes
  assert.equal(E.slotClock(M, 0), "11:00");
  assert.equal(E.slotClock(M, 55), "00:45");
  assert.equal(E.clockSlot(M, "19:30"), 34);
  assert.equal(E.clockSlot(M, "00:30"), 54);
  assert.equal(TM.S, 10);
  assert.equal(E.clockSlot(M, "10:00"), -1);                   // closed: before opening
  assert.equal(E.clockSlot(M, "02:00"), -1);                   // closed: after closing
  assert.equal(E.clockSlot(TM, "23:30"), -1);
});

test("the working day: after midnight the evening keeps its date until closing", () => {
  assert.deepEqual(E.businessDay(M, "2026-12-14", 30), { date: "2026-12-13", slot: 54 });        // 00:30 belongs to the 13th
  assert.deepEqual(E.businessDay(M, "2026-12-14", 65), { date: "2026-12-14", slot: -1 });        // 01:05: closed, the new day
  assert.deepEqual(E.businessDay(M, "2026-12-14", 11 * 60), { date: "2026-12-14", slot: 0 });
  assert.deepEqual(E.businessDay(M, "2027-01-01", 10), { date: "2026-12-31", slot: 52 });       // 00:10, across a year
  assert.deepEqual(E.businessDay(TM, "2026-12-14", 30), { date: "2026-12-14", slot: -1 });       // a venue that closes before midnight
  assert.equal(E.shiftDate("2026-03-01", -1), "2026-02-28");
});

test("limits: c + e for one table, listed combinations only, unknown seats closed", () => {
  assert.deepEqual(pick(E.limits(M, ["500"])), { allowed: true, known: true, min: 1, max: 3, chairs: 2, extra: 1 });
  assert.deepEqual(pick(E.limits(M, ["540"])), { allowed: true, known: true, min: 1, max: 11, chairs: 9, extra: 2 });
  assert.equal(E.limits(M, ["280", "290"]).allowed, true);
  assert.equal(E.limits(M, ["290", "280"]).allowed, true, "order of tables does not matter");
  assert.equal(E.limits(M, ["500", "600"]).allowed, false);
  assert.equal(E.limits(M, ["180"]).known, false);
  assert.deepEqual(pick(E.limits(TM, ["4"])), { allowed: true, known: true, min: 4, max: 7, chairs: 6, extra: 2 });
  assert.deepEqual(pick(E.limits(TM, ["3", "2"])), { allowed: true, known: true, min: 5, max: 9, chairs: 6, extra: 1 });
});
const pick = l => ({ allowed: l.allowed, known: l.known, min: l.min, max: l.max, chairs: l.chairs, extra: l.extra });

test("the law accepts c + e: the audit's case, 3 guests at 500 (2 + 1)", () => {
  const v = E.law(M, new Map(), P("a", 3, ["500"]));
  assert.equal(v.ok, true);
  assert.equal(v.extraChairs, 1);
  const w = E.law(M, new Map(), P("a", 4, ["500"]));
  assert.deepEqual(w.reasons.map(r => r.code), ["too-many"]);
});

test("every table with extra chairs takes c + e guests and refuses c + e + 1", () => {
  pub.tables.filter(t => t.extraChairs > 0).forEach(t => {
    assert.equal(E.law(M, new Map(), P("a", t.chairs + t.extraChairs, [t.id])).ok, true, t.id);
    assert.equal(E.law(M, new Map(), P("a", t.chairs + t.extraChairs + 1, [t.id])).ok, false, t.id);
  });
});

test("the law refuses with a reason code", () => {
  const codes = p => E.law(M, live(P("x", 2, ["210"], 30, 8)), p).reasons.map(r => r.code);
  assert.deepEqual(codes(P("a", 2, [])), ["no-table"]);
  assert.deepEqual(codes(P("a", 2, ["999"])), ["unknown-table"]);
  assert.deepEqual(codes(P("a", 2, ["210", "210"], 10)), ["table-twice"]);
  assert.deepEqual(codes(P("a", 2, ["180"])), ["seats-unknown"]);
  assert.deepEqual(codes(P("a", 2, ["500", "600"])), ["not-combinable"]);
  assert.deepEqual(codes(P("a", 0, ["220"])), ["no-guests"]);
  assert.deepEqual(codes(P("a", 2, ["220"], 50, 8)), ["outside-hours"]);
  assert.deepEqual(codes(P("a", 2, ["210"], 37, 4)), ["taken"]);
  assert.deepEqual(codes(P("a", 2, ["210"], 38, 4)), [], "a booking may start the slot the other ends");
  assert.deepEqual(codes(P("x", 2, ["210"], 31, 8)), [], "a booking does not clash with itself when moved");
  assert.deepEqual(E.law(TM, new Map(), P("a", 3, ["4"], 0, 2)).reasons.map(r => r.code), ["too-few"]);
  assert.deepEqual(E.law(TM, new Map(), P("a", 8, ["4"], 0, 2)).reasons.map(r => r.code), ["too-many"]);
});

test("the law refuses a booking without a valid date", () => {
  for (const date of [undefined, "", "13.12.2026", 20261213])
    assert.ok(E.law(M, live(), { ...P("x", 2, ["500"]), date }).reasons.some(r => r.code === "no-date"), String(date));
});

test("audit names every stored booking that breaks the law, and nothing else", () => {
  const ok = P("a", 2, ["500"]), big = P("b", 12, ["510"]), c1 = P("c", 4, ["210"], 30, 8), c2 = P("d", 4, ["210"], 34, 8);
  assert.deepEqual(E.audit(M, live(ok)), []);
  const bad = E.audit(M, live(ok, big, c1, c2)).map(x => x.p.rid).sort();
  assert.deepEqual(bad, ["b", "c", "d"]);
});

test("a second book of a live rid changes nothing", () => {
  const a = P("a", 2, ["500"]), b = { ...P("a", 4, ["510"]) };
  const L = E.fold([{ type: "book", p: a }, { type: "book", p: b }]);
  assert.equal(L.size, 1); assert.deepEqual(L.get("a"), a);
});

test("clashes name who holds the table and when", () => {
  const v = E.law(M, live(P("x", 2, ["210", "200"], 30, 8)), P("a", 2, ["200"], 34, 8));
  assert.equal(v.clashes.length, 1);
  assert.deepEqual([v.clashes[0].by.rid, v.clashes[0].tables, v.clashes[0].from, v.clashes[0].to], ["x", ["200"], 34, 38]);
});

test("suggestions: fewest tables, then no extra chair, then least waste, then priority", () => {
  const top = (m, L, n) => E.suggest(m, L, { date: d0, start: Math.min(30, m.S - 2), len: 2, n })[0];
  assert.equal(top(M, new Map(), 3).extraChairs, 0, "a table with 3 chairs before a 2 + 1");
  assert.equal(top(M, new Map(), 3).waste, 0);
  assert.deepEqual(top(M, new Map(), 11).ids, ["540"]);
  assert.equal(top(M, new Map(), 12).ids.length, 2, "12 guests need a combination");
  assert.deepEqual(top(TM, new Map(), 5).ids, ["4"], "no extra chair needed at 4");
  assert.deepEqual(top(TM, live(P("x", 4, ["4"], 0, 10)), 5).ids, ["2"], "one table with an extra chair before two tables");
  // two equal combinations: priority decides
  const tie = { ...toy, tables: toy.tables.slice(0, 3).map(t => ({ ...t, extraChairs: 0, chairs: 4 })), sections: [{ id: "a", name: "A", tables: ["1", "2", "3"] }],
    combinations: [{ tables: ["1", "2"], priority: 2 }, { tables: ["2", "3"], priority: 1 }] };
  assert.deepEqual(top(E.model(tie), new Map(), 8).ids, ["2", "3"]);
  // every suggestion obeys the law
  E.suggest(M, new Map(), { date: d0, start: 30, len: 8, n: 7 }).forEach(x => assert.equal(E.law(M, new Map(), P("a", 7, x.ids)).ok, true, x.ids.join("+")));
});

test("the law holds on a large random set of bookings, moves and cancels", () => {
  let a = RANDOM_SEED >>> 0;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const any = l => l[Math.floor(rnd() * l.length)];
  const sets = [...M.ids.map(id => [id]), ...M.combinations.map(x => x.ids), ["500", "600"], ["180"]];
  const log = []; let accepted = 0, refused = 0;
  for (let k = 0; k < RANDOM_ATTEMPTS; k++) {
    const L = E.fold(log), r = rnd();
    if (r < 0.1 && L.size) { log.push({ type: "cancel", p: any([...L.values()]) }); continue; }
    const tables = any(sets), lim = E.limits(M, tables);
    const p = P("r" + k, 1 + Math.floor(rnd() * (lim.max + 3)), tables, Math.floor(rnd() * M.S), 1 + Math.floor(rnd() * 12), any(DATES));
    const moving = r < 0.3 && L.size ? any([...L.values()]) : null;
    if (moving) p.rid = moving.rid;
    if (E.law(M, L, p).ok) { log.push(moving ? { type: "move", from: moving, to: p } : { type: "book", p }); accepted++; } else refused++;
  }
  const L = E.fold(log);
  assert.ok(accepted > RANDOM_ATTEMPTS / 10 && refused > RANDOM_ATTEMPTS / 10, `${accepted} accepted, ${refused} refused`);
  assert.ok(E.maxOccupancy(M, L, DATES) <= 1, "max of O is 1");
  for (const p of L.values()) { const l = E.limits(M, p.tables);
    assert.ok(l.allowed && l.known && l.min <= p.n && p.n <= l.max, `${p.tables.join("+")} for ${p.n}`); }
});

test("guests present: g spreads n over chairs then extra chairs; sections sum to the total", () => {
  assert.deepEqual(E.spread(M, P("a", 7, ["280", "290"])), [[M.index["280"], 4], [M.index["290"], 3]]);
  assert.deepEqual(E.spread(M, P("a", 3, ["500"])), [[M.index["500"], 3]]);
  const L = live(P("a", 3, ["500"], 30, 8), P("b", 7, ["280", "290"], 32, 4), P("c", 1, ["150"], 30, 2), P("d", 4, ["610"], 30, 8, DATES[1]));
  const G = E.guestMatrix(M, L, d0);
  const at = s => E.present(M, L, d0, s, G);
  assert.equal(at(31).total, 4);
  assert.equal(at(33).total, 10);
  assert.equal(at(36).total, 3);
  const s33 = at(33);
  assert.equal(s33.perSection.reduce((x, y) => x + y.guests, 0), s33.total);
  assert.deepEqual(Object.fromEntries(at(31).perSection.filter(x => x.guests).map(x => [x.id, x.guests])), { "500s": 3, bar: 1 });
  // the matrix contracts to the sum of n over bookings live in each slot
  for (let s = 0; s < M.S; s++) {
    const want = [...L.values()].filter(p => p.date === d0 && p.start <= s && s < p.start + p.len).reduce((x, p) => x + p.n, 0);
    assert.equal(at(s).total, want, `slot ${s}`);
  }
});

test("capacity: sections add up to the venue", () => {
  const cap = E.capacity(M);
  for (const k of ["tables", "unknown", "chairs", "extra", "maxGuests"]) assert.equal(cap.sections.reduce((a, s) => a + s[k], 0), cap.venue[k], k);
  assert.equal(cap.venue.maxGuests, cap.venue.chairs + cap.venue.extra);
});

test("event log: fold, and undo by the inverse event", () => {
  const a = P("a", 2, ["220"]), a2 = { ...a, tables: ["230"] }, log = [{ type: "book", p: a }, { type: "move", from: a, to: a2 }, { type: "cancel", p: a2 }];
  assert.equal(E.fold(log).size, 0);
  assert.deepEqual(E.fold(log, 2).get("a").tables, ["230"]);
  const undone = [...log, E.inverse(log[2])];
  assert.deepEqual(E.fold(undone).get("a").tables, ["230"]);
  const back = [...undone, E.inverse(log[1])];
  assert.deepEqual(E.fold(back).get("a").tables, ["220"]);
  assert.deepEqual(E.inverse(E.inverse(log[1])), log[1]);
  assert.equal(E.added(E.inverse(log[0])), null);
  // Undo twice walks back two events, not back and forth over one
  const u = [{ type: "book", p: a }, { type: "move", from: a, to: a2 }];
  assert.equal(E.undoTarget(u), 1);
  u.push({ ...E.inverse(u[1]), undo: 1 });
  assert.equal(E.undoTarget(u), 0);
  u.push({ ...E.inverse(u[0]), undo: 0 });
  assert.equal(E.undoTarget(u), -1);
  assert.equal(E.fold(u).size, 0);
});

test("the build's inlined engine is the same engine", () => {
  const ctx = {}; vm.runInNewContext(inlineModule("src/engine/engine.mjs", "Engine") + "\nthis.Engine = Engine;", ctx);
  const m = ctx.Engine.model(pub);
  assert.equal(ctx.Engine.law(m, new Map(), P("a", 3, ["500"])).ok, true);
  assert.equal(ctx.Engine.suggest(m, new Map(), { date: d0, start: 30, len: 8, n: 11 })[0].ids[0], "540");
});

test("suggestions: a single table before a combination, then no extra chairs, then the fewest empty seats", () => {
  let seed = RANDOM_SEED;
  const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const key = x => [x.ids.length, x.extraChairs > 0 ? 1 : 0, x.waste];
  const before = (a, b) => a.reduce((d, v, k) => d || v - b[k], 0) <= 0;
  let lists = 0;
  for (let round = 0; round < 40; round++) {
    const L = new Map(Array.from({ length: rnd(60) }, (_, i) => P(`r${i}`, 1, [M.ids[rnd(M.N)]], rnd(M.S - 8), 1 + rnd(8))).map(p => [p.rid, p]));
    for (let q = 0; q < 25; q++) {
      const n = 1 + rnd(10), start = rnd(M.S - 8), near = [M.ids[rnd(M.N)]];
      const out = E.suggest(M, L, { date: d0, start, len: 8, n, near });
      out.slice(1).forEach((x, i) => assert.ok(before(key(out[i]), key(x)), `${out[i].ids} before ${x.ids} for ${n}`));
      const singles = M.ids.filter(id => E.law(M, L, { rid: null, n, date: d0, tables: [id], start, len: 8 }).ok);
      assert.equal(out.filter(x => x.ids.length === 1).length, singles.length);
      lists += out.length > 1;
    }
  }
  assert.ok(lists > 500, "too few lists with something to order");
});
