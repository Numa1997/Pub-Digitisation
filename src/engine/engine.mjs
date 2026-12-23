/* The reservation engine. Pure functions over the project's data model; no page, no storage.

   Model. Tables T (index t), capacity vector c (chairs), extra-chair vector e. The opening hours are cut
   into S slots (index s). A booking r has guests n_r, a table set u_r (0/1 over t) and a time set v_r
   (0/1 over s, one unbroken run). Occupancy O[t][s] = sum over r of u_r[t] v_r[s].
   The law, one function for suggestion, guest stepper and validation:
     1. no table double-booked: u_p^T O v_p = 0 for a new booking p (O built without p), so max O = 1;
     2. the party fits: min(u) <= n <= max(u), where max(u) = c.u + e.u unless the venue sets a lower
        maxGuests; extra chairs used = max(0, n - c.u);
     3. a set of two or more tables is allowed only if the venue lists it under "combinations".
   State is an append-only event log (book, cancel, move); every view is a projection of O or of the
   guest matrix G[t][s] = sum over r of g_r[t] v_r[s], where g_r spreads n_r over the tables of u_r.

   This file is an ES module for node and the tests; the build inlines it into the pages as `Engine`.
   It must stay free of imports and of any venue-specific value. */

/* ---- tunable constants ---- */
const DAY_MINUTES = 1440;
const DEFAULT_MIN_GUESTS = 1;            // smallest party a table or combination takes when the venue says nothing
/* The rule of the suggestions, most important first, lower is better: a single table before any combination
   ("tables"), then no extra chairs before extra chairs ("extra"), then the fewest empty seats ("waste"; for a
   party using extra chairs, the chairs short), then the existing order: a table the party already sits at
   ("near"), the combination's priority and the section order of the venue file, and the table number. */
const SUGGEST_ORDER = ["tables", "extra", "waste", "near", "priority", "section"];
const NO_PRIORITY = 1e6;                 // rank of a combination without a priority, and of single tables after the ones listed

/* ---- the model made from one venue file ---- */
const clockMinutes = hhmm => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

function model(venue) {
  const tables = venue.tables, N = tables.length;
  const ids = tables.map(t => t.id), index = Object.fromEntries(ids.map((id, i) => [id, i]));
  const known = tables.map(t => t.chairs !== null && t.chairs !== undefined);
  const c = Int32Array.from(tables, t => t.chairs ?? 0);
  const e = Int32Array.from(tables, t => t.extraChairs ?? 0);
  const minGuests = Int32Array.from(tables, t => t.minGuests ?? DEFAULT_MIN_GUESTS);
  const maxGuests = Int32Array.from(tables, (t, i) => Math.min(t.maxGuests ?? Infinity, c[i] + e[i]));
  const sections = venue.sections.map(s => ({ id: s.id, name: s.name, tables: s.tables.map(id => index[id]) }));
  const sectionOf = new Int32Array(N).fill(-1);
  sections.forEach((s, k) => s.tables.forEach(t => { sectionOf[t] = k; }));
  const open = clockMinutes(venue.hours.open), close = clockMinutes(venue.hours.close), slot = venue.hours.slotMinutes;
  const span = ((close - open + DAY_MINUTES) % DAY_MINUTES) || DAY_MINUTES;
  const S = Math.floor(span / slot);
  const key = list => [...list].sort().join("+");
  const combinations = (venue.combinations ?? []).map(x => ({
    ids: [...x.tables], tables: x.tables.map(id => index[id]), key: key(x.tables),
    minGuests: x.minGuests, maxGuests: x.maxGuests, priority: x.priority ?? NO_PRIORITY,
  }));
  const comboByKey = new Map(combinations.map(x => [x.key, x]));
  return { N, S, open, slotMinutes: slot, ids, index, known, c, e, minGuests, maxGuests, sections, sectionOf,
    combinations, comboByKey, key };
}

/* ---- time: slot s <-> clock ---- */
const slotClock = (M, s) => { const m = (M.open + s * M.slotMinutes) % DAY_MINUTES;
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0"); };
/* slot holding a clock time, or -1 while the venue is closed */
const clockSlot = (M, hhmm) => { const d = (clockMinutes(hhmm) - M.open + DAY_MINUTES) % DAY_MINUTES;
  return d < M.S * M.slotMinutes ? Math.floor(d / M.slotMinutes) : -1; };
/* the working day of a moment: a venue open past midnight keeps the evening's date until it closes.
   date: the calendar date (YYYY-MM-DD), minutes: minutes since midnight. Returns {date, slot}; slot is -1 while closed. */
function businessDay(M, date, minutes) {
  const span = M.S * M.slotMinutes, after = M.open + span - DAY_MINUTES;   // minutes past midnight still open (<= 0: closes before midnight)
  if (after > 0 && minutes < after) return { date: shiftDate(date, -1), slot: Math.floor((minutes + DAY_MINUTES - M.open) / M.slotMinutes) };
  const d = minutes - M.open;
  return { date, slot: d >= 0 && d < span ? Math.floor(d / M.slotMinutes) : -1 };
}
const shiftDate = (date, k) => { const t = new Date(date + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/* ---- the event log: state is the fold of its first k events ---- */
function fold(log, k = log.length) {
  const live = new Map();
  for (const ev of log.slice(0, k)) {
    if (ev.type === "book") { if (!live.has(ev.p.rid)) live.set(ev.p.rid, ev.p); }   // a second book of a live rid changes nothing
    else if (ev.type === "cancel") live.delete(ev.p.rid);
    else if (ev.type === "move") { live.delete(ev.from.rid); live.set(ev.to.rid, ev.to); }
  }
  return live;
}
/* the event that undoes ev; appending it restores the state before ev, if the law allows it then */
const inverse = ev => ev.type === "book" ? { type: "cancel", p: ev.p }
  : ev.type === "cancel" ? { type: "book", p: ev.p }
  : { type: "move", from: ev.to, to: ev.from };
/* the event Undo reverses: the latest one that is not itself an undo and has not been undone yet.
   An undo event carries undo: k, the index of the event it reverses. Returns -1 when nothing is left. */
function undoTarget(log) {
  const done = new Set(log.filter(ev => Number.isInteger(ev.undo)).map(ev => ev.undo));
  for (let k = log.length - 1; k >= 0; k--) if (!Number.isInteger(log[k].undo) && !done.has(k)) return k;
  return -1;
}
/* the booking an event would add (null for a cancel) */
const added = ev => ev.type === "book" ? ev.p : ev.type === "move" ? ev.to : null;

/* ---- occupancy O[t][s], stored flat (t*S + s), for one date ---- */
const bookingsOn = (live, date, ignore) => [...live.values()].filter(p => p.date === date && p.rid !== ignore);
function occupancy(M, live, date, ignore = null) {
  const O = new Uint16Array(M.N * M.S);
  for (const p of bookingsOn(live, date, ignore)) {
    const s0 = Math.max(0, p.start), s1 = Math.min(M.S, p.start + p.len);
    for (const id of p.tables) { const t = M.index[id]; if (t === undefined) continue;
      O.subarray(t * M.S + s0, t * M.S + s1).forEach((x, j, a) => { a[j] = x + 1; }); }
  }
  return O;
}
/* largest entry of O over the given dates: the law holds when this is at most 1 */
const maxOccupancy = (M, live, dates) => Math.max(0, ...dates.map(d => occupancy(M, live, d).reduce((a, x) => Math.max(a, x), 0)));

/* ---- party-size limits of a table set: the guest stepper reads these ---- */
function limits(M, ids) {
  const ts = ids.map(id => M.index[id]);
  if (!ts.length || ts.some(t => t === undefined)) return { allowed: false, known: false, min: 0, max: 0, chairs: 0, extra: 0, combination: null };
  const chairs = ts.reduce((a, t) => a + M.c[t], 0), extra = ts.reduce((a, t) => a + M.e[t], 0);
  const known = ts.every(t => M.known[t]);
  if (ts.length === 1) { const t = ts[0];
    return { allowed: true, known, min: M.minGuests[t], max: known ? M.maxGuests[t] : 0, chairs, extra, combination: null }; }
  const combo = M.comboByKey.get(M.key(ids)) ?? null;
  return { allowed: combo !== null, known, combination: combo, chairs, extra,
    min: combo?.minGuests ?? DEFAULT_MIN_GUESTS, max: known ? combo?.maxGuests ?? chairs + extra : 0 };
}

/* ---- the law. p = {rid, n, date, tables, start, len}. Returns {ok, reasons, extraChairs, clashes}.
   reasons are codes with data; the page turns them into words. ---- */
function law(M, live, p, O = occupancy(M, live, p.date, p.rid)) {
  const reasons = [], ts = p.tables.map(id => M.index[id]);
  if (!p.tables.length) reasons.push({ code: "no-table" });
  p.tables.filter((id, i) => ts[i] === undefined).forEach(id => reasons.push({ code: "unknown-table", table: id }));
  if (new Set(p.tables).size !== p.tables.length) reasons.push({ code: "table-twice" });
  const lim = limits(M, p.tables);
  if (p.tables.length && !reasons.length) {
    p.tables.filter((id, i) => !M.known[ts[i]]).forEach(id => reasons.push({ code: "seats-unknown", table: id }));
    if (!lim.allowed) reasons.push({ code: "not-combinable", tables: [...p.tables] });
  }
  if (!Number.isInteger(p.n) || p.n < 1) reasons.push({ code: "no-guests" });
  else if (lim.allowed && lim.known) {
    if (p.n < lim.min) reasons.push({ code: "too-few", n: p.n, min: lim.min });
    if (p.n > lim.max) reasons.push({ code: "too-many", n: p.n, max: lim.max, chairs: lim.chairs, extra: lim.extra });
  }
  if (typeof p.date !== "string" || !ISO_DATE.test(p.date)) reasons.push({ code: "no-date" });
  const inHours = Number.isInteger(p.start) && Number.isInteger(p.len) && p.start >= 0 && p.len >= 1 && p.start + p.len <= M.S;
  if (!inHours) reasons.push({ code: "outside-hours" });
  /* part 1 of the law on O itself: u^T O v = 0 */
  const busy = inHours ? ts.filter(t => t !== undefined && O.subarray(t * M.S + p.start, t * M.S + p.start + p.len).some(x => x > 0)) : [];
  const clashes = busy.length ? clashesOf(M, live, p) : [];
  if (busy.length) reasons.push({ code: "taken", clashes });
  return { ok: !reasons.length, reasons, clashes, extraChairs: Math.max(0, p.n - lim.chairs), limits: lim };
}
/* every live booking that breaks the law against the others, e.g. after the venue file changed a seat count */
const audit = (M, live) => [...live.values()].flatMap(p => { const v = law(M, live, p); return v.ok ? [] : [{ p, reasons: v.reasons }]; });
/* who holds the tables of p in its time: the explanation of a nonzero u^T O v */
const clashesOf = (M, live, p) => bookingsOn(live, p.date, p.rid).flatMap(q => {
  const common = q.tables.filter(id => p.tables.includes(id)), from = Math.max(p.start, q.start), to = Math.min(p.start + p.len, q.start + q.len);
  return common.length && from < to ? [{ by: q, tables: common, from, to }] : []; });

/* ---- suggestions: every single table and every listed combination that obeys the law, best first ---- */
function suggest(M, live, { date, start, len, n, ignore = null, near = [] }) {
  const O = occupancy(M, live, date, ignore);
  const singles = M.ids.map((id, t) => ({ ids: [id], priority: NO_PRIORITY, section: M.sectionOf[t] }));
  const combos = M.combinations.map(x => ({ ids: x.ids, priority: x.priority, section: Math.min(...x.tables.map(t => M.sectionOf[t])) }));
  const rank = {
    tables: x => x.ids.length, extra: x => x.extraChairs > 0 ? 1 : 0, priority: x => x.priority, section: x => x.section,
    waste: x => x.extraChairs > 0 ? x.extraChairs : x.limits.chairs - n,
    near: x => x.ids.some(id => near.includes(id)) ? 0 : 1,
  };
  return [...singles, ...combos]
    .map(x => ({ ...x, ...law(M, live, { rid: ignore, n, date, tables: x.ids, start, len }, O) }))
    .filter(x => x.ok)
    .map(x => ({ ids: x.ids, extraChairs: x.extraChairs, chairs: x.limits.chairs, waste: rank.waste(x), priority: x.priority, section: x.section, limits: x.limits }))
    .sort((a, b) => SUGGEST_ORDER.reduce((d, k) => d || rank[k](a) - rank[k](b), 0) || a.ids.join().localeCompare(b.ids.join(), "en", { numeric: true }));
}

/* ---- guests: g_r spreads n_r over the tables of r, regular chairs first, then extra chairs, in the
   order the tables are listed. The sum of g_r is n_r exactly, so every total adds up. ---- */
function spread(M, p) {
  let left = p.n;
  const ts = p.tables.map(id => M.index[id]).filter(t => t !== undefined), g = ts.map(() => 0);
  [M.c, M.e].forEach(vec => ts.forEach((t, j) => { const k = Math.min(left, vec[t]); g[j] += k; left -= k; }));
  if (ts.length) g[g.length - 1] += left;          // a combination with a larger maxGuests: the rest sits at its last table
  return ts.map((t, j) => [t, g[j]]);
}
/* G[t][s], flat like O */
function guestMatrix(M, live, date) {
  const G = new Int32Array(M.N * M.S);
  for (const p of bookingsOn(live, date, null)) {
    const s0 = Math.max(0, p.start), s1 = Math.min(M.S, p.start + p.len);
    for (const [t, g] of spread(M, p)) G.subarray(t * M.S + s0, t * M.S + s1).forEach((x, j, a) => { a[j] = x + g; });
  }
  return G;
}
/* guests present at slot s: per table, per section (sums of rows of G) and in total */
function present(M, live, date, s, G = guestMatrix(M, live, date)) {
  const perTable = Int32Array.from({ length: M.N }, (_, t) => G[t * M.S + s]);
  const perSection = M.sections.map(x => ({ id: x.id, name: x.name, guests: x.tables.reduce((a, t) => a + perTable[t], 0) }));
  return { slot: s, perTable, perSection, total: perTable.reduce((a, x) => a + x, 0) };
}
/* seats: chairs, extra chairs and most guests per section and for the venue; tables without counts apart */
function capacity(M) {
  const sum = ts => { const k = ts.filter(t => M.known[t]);
    return { tables: ts.length, unknown: ts.length - k.length, chairs: k.reduce((a, t) => a + M.c[t], 0),
      extra: k.reduce((a, t) => a + M.e[t], 0), maxGuests: k.reduce((a, t) => a + M.maxGuests[t], 0) }; };
  return { sections: M.sections.map(x => ({ id: x.id, name: x.name, ...sum(x.tables) })), venue: sum(M.ids.map((_, t) => t)) };
}

export { model, slotClock, clockSlot, businessDay, shiftDate, fold, audit, inverse, undoTarget, added, occupancy, maxOccupancy, limits, law, suggest,
  spread, guestMatrix, present, capacity, SUGGEST_ORDER, DEFAULT_MIN_GUESTS };
