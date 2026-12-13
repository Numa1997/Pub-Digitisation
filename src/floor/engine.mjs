/* Floor engine: one venue.json in, every table's drawn body and chairs out.
   Pure geometry, no page: the floor page draws what it returns, the checks measure it, and any other
   page can reuse it. Everything it knows about a venue comes from the venue file:
     table.kind, table.pos (centre and turn), table.chairs (c), table.extraChairs (e),
     table.endChair ("wall" or "open"), table.wallSide ("bench" or "chairs"), table.parts,
     drawing.walls, drawing.piers, drawing.bar, drawing.furniture (drawn sizes of tables, chairs, benches).
   Lengths below are given as multiples of the venue's own chair, so a venue drawn at another scale
   works unchanged. Positions from the plan never move; only drawn lengths change so that chairs fit.
   An ES module without imports; the build inlines it into the page as the constant FloorEngine. */

/* ---- tunable layout constants (dimensionless) ---- */
const K = {
  wallClear: 0.15,      // free space between a chair's back and a wall face, in chair depths
  bodyClear: 1.0,       // free space between a chair's back and another table, in chair depths (room to pull it out)
  chairClear: 1.1,      // smallest distance between the centres of two chairs of different tables, in chair widths
  tableWallClear: 0.2,  // free space between a table end and a wall face, in chair depths
  endMargin: 0.24,      // table length beyond its outer side chairs, per end, in chair pitches
  benchMin: 0.5,        // thinnest bench cushion, as a fraction of the venue's bench depth
  rayStep: 0.05,        // step when walking along a table's axis to find a wall, in chair depths
  rayMax: 20,           // farthest such walk, in chair depths
  roundTurns: 36,       // trial turns of the ring of chairs round a round table
  extraAngles: 72,      // trial directions for an extra chair at a round table
  extraMinAngle: 50,    // degrees between an extra chair and any other chair of the same round table
  tie: 0.02,            // a trial must be better by this many chair depths to replace an earlier one
  sweeps: 8,            // passes over all tables, until no drawn size changes
};

/* ---- small vector helpers ---- */
const sum = (list, f) => list.reduce((a, x) => a + f(x), 0);
const minOf = (list, f, empty = Infinity) => list.reduce((m, x) => Math.min(m, f(x)), empty);
const range = n => Array.from({ length: n }, (_, i) => i);
const angleGap = (a, b) => Math.abs(((a - b) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);

/* Signed distance from (x, y) to a body: negative inside. A body is a rect {cx,cy,hw,hh} or a circle {cx,cy,r}. */
function bodyDist(b, x, y) {
  if (b.r !== undefined) return Math.hypot(x - b.cx, y - b.cy) - b.r;
  const dx = Math.abs(x - b.cx) - b.hw, dy = Math.abs(y - b.cy) - b.hh;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
}
/* Distance from (x, y) to a segment a-b. */
function segDist(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1;
  const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l));
  return Math.hypot(x - ax - u * dx, y - ay - u * dy);
}

/* The walls of the drawing as one distance function: distance from a point to the nearest wall face. */
function wallField(drawing) {
  const segs = drawing.walls.flatMap(w => w.pts.slice(1).map((p, i) => ({ a: w.pts[i], b: p, h: w.t / 2 })));
  return (x, y) => minOf(segs, s => segDist(x, y, s.a, s.b) - s.h);
}
/* Fixed things that are not walls and not tables: the bar counter and the piers (free-standing columns). */
function fixedBodies(drawing) {
  const rect = ([x, y, w, h], what) => ({ cx: x + w / 2, cy: y + h / 2, hw: w / 2, hh: h / 2, what });
  const B = drawing.bar;
  return [...(B ? [rect([B.x, B.y, B.w, B.h], "bar")] : []), ...(drawing.piers ?? []).map(p => rect(p, "pier"))];
}

/* The seats a table has: c, e and whether it is drawn as a single bar stool (a seat by itself). */
const isSingleStool = t => t.kind === "stool" && t.chairs === 1 && (t.extraChairs ?? 0) === 0;

/* ---- the free space around a seat ----
   slack(P) >= 0 means a chair centred at P keeps its distance from walls, from other tables and from
   chairs already placed. Larger is roomier. */
function slackAt(env, x, y, a) {
  const C = env.F.chair, hd = C.d / 2;
  /* when the chair's turn a is known (round tables), its four corners must keep out of the walls too */
  const corner = a === undefined ? Infinity : minOf([[-1, -1], [1, -1], [1, 1], [-1, 1]], ([u, v]) =>
    env.wall(x + u * hd * Math.cos(a) - v * C.w / 2 * Math.sin(a), y + u * hd * Math.sin(a) + v * C.w / 2 * Math.cos(a)));
  return Math.min(
    Math.min(env.wall(x, y) - hd, corner) - K.wallClear * C.d,
    minOf(env.bodies, b => bodyDist(b, x, y)) - hd - K.bodyClear * C.d,
    minOf(env.chairs, c => Math.hypot(c.x - x, c.y - y)) - K.chairClear * C.w);
}

/* ---- rectangular tables ----
   Regular chairs go along the two long sides. A table of five or six with no extra chairs puts the
   seats beyond four on free short ends. Extra chairs take the free short ends first, the rest go to the
   long sides. A table longer than its standard length grows away from a wall. A long side that would put
   its chairs in a wall is a wall side: drawn as a bench (or as chairs, if the venue says so). */
function seatPlan(n, e, free) {
  const split = k => [Math.ceil(k / 2), Math.floor(k / 2)];
  let side = split(n), endReg = 0;
  if (n > 4 && n <= 6 && e === 0 && n - 4 <= free) { side = [2, 2]; endReg = n - 4; }
  const endEx = Math.min(e, free - endReg), sideEx = split(e - endEx);
  return { side, endReg, endEx, sideEx };
}
function layoutRect(t, env) {
  const F = env.F, C = F.chair, TW = F.table.short, n = t.chairs ?? 0, e = t.extraChairs ?? 0;
  const ax = t.pos.rot === 90 ? [0, 1] : [1, 0], nx = t.pos.rot === 90 ? [1, 0] : [0, 1];
  const minLen = F.table.long * (t.parts ?? 1);
  const lengthOf = p => Math.max(minLen,
    Math.max(p.side[0] + p.sideEx[0], p.side[1] + p.sideEx[1], 2) * C.pitch + 2 * K.endMargin * C.pitch);
  /* free walk from the centre along the axis to a wall, a pier or the bar: the table may not cross it */
  const ray = s => { const step = K.rayStep * C.d, need = K.tableWallClear * C.d;
    const free = (x, y) => Math.min(env.wall(x, y), minOf(env.fixed, b => bodyDist(b, x, y)));
    for (let d = 0; d < K.rayMax * C.d; d += step) if (free(t.pos.x + ax[0] * s * d, t.pos.y + ax[1] * s * d) < need) return d;
    return K.rayMax * C.d; };
  const rp = ray(1), rn = ray(-1), room = rp + rn;
  /* the drawn length fits between the walls along the axis; a table that would need more is drawn as long
     as the room allows and its chairs move closer together */
  const fit = L => Math.min(L, Math.max(room, minLen));
  const centre = L => { const h = L / 2, sh = L >= room ? (rp - rn) / 2 : rp < h ? -(h - rp) : rn < h ? h - rn : 0;
    return [t.pos.x + ax[0] * sh, t.pos.y + ax[1] * sh]; };
  const endSeat = ([cx, cy], L, s) => { const o = L / 2 + C.gap + C.d / 2; return { x: cx + ax[0] * s * o, y: cy + ax[1] * s * o, s }; };
  /* the short ends with room for a chair, preferred end first */
  const freeEnds = (c, L) => [1, -1].map(s => { const p = endSeat(c, L, s); return { ...p, slack: slackAt(env, p.x, p.y) }; })
    .filter(p => p.slack >= 0)
    .sort((p, q) => t.endChair === "wall" ? p.slack - q.slack : q.slack - p.slack);
  /* plan, length and ends depend on each other: settle them in two rounds */
  let plan = seatPlan(n, e, 2), L = fit(lengthOf(plan)), c = centre(L), ends = freeEnds(c, L);
  for (let k = 0; k < 2; k++) { plan = seatPlan(n, e, ends.length); L = fit(lengthOf(plan)); c = centre(L); ends = freeEnds(c, L); }
  plan = seatPlan(n, e, ends.length);
  const [cx, cy] = c, per = Math.max(plan.side[0] + plan.sideEx[0], plan.side[1] + plan.sideEx[1], 2);
  const pitch = Math.min(C.pitch, (L - 2 * K.endMargin * C.pitch) / per);   // closer together when the room is short
  const off = TW / 2 + C.gap + C.d / 2, B = F.bench, chairs = [];
  [1, -1].forEach((sd, k) => {
    const reg = plan.side[k], m = reg + plan.sideEx[k]; if (!m) return;
    const us = range(m).map(j => (j - (m - 1) / 2) * pitch * (m > per ? per / m : 1));
    const at = (u, o) => [cx + ax[0] * u + nx[0] * sd * o, cy + ax[1] * u + nx[1] * sd * o];
    const inWall = us.some(u => env.wall(...at(u, off)) < C.d / 2 + K.wallClear * C.d);
    const bench = inWall && (t.wallSide ?? F.wallSide) === "bench";
    /* a bench fills the space between the table edge and the wall, no deeper than the venue's bench */
    const space = minOf(us, u => env.wall(...at(u, TW / 2))) - B.gap;
    const depth = bench ? Math.max(B.d * K.benchMin, Math.min(B.d, space)) : C.d;
    const o = bench ? TW / 2 + B.gap + depth / 2 : off, wid = bench ? pitch * (m > per ? per / m : 1) - B.gap : Math.min(C.w, pitch - B.gap);
    us.forEach((u, j) => { const [x, y] = at(u, o);
      chairs.push({ x, y, a: Math.atan2(-nx[1] * sd, -nx[0] * sd), ex: j >= reg, bench, w: wid, d: depth }); });
  });
  ends.slice(0, plan.endReg + plan.endEx).forEach((p, i) =>
    chairs.push({ x: p.x, y: p.y, a: Math.atan2(-ax[1] * p.s, -ax[0] * p.s), ex: i >= plan.endReg, bench: false, w: C.w, d: C.d }));
  const [hw, hh] = t.pos.rot === 90 ? [TW / 2, L / 2] : [L / 2, TW / 2];
  return { body: { cx, cy, hw, hh }, length: L, parts: t.parts ?? 1, chairs };
}

/* ---- round tables (and small rounds of stool size) ----
   Regular chairs sit evenly round; the ring is turned to the roomiest turn. Each extra chair takes the
   roomiest free direction at least extraMinAngle from every other chair; where there is none, it goes
   into the middle of the widest gap between the chairs already there. */
function layoutRound(t, env, d) {
  const C = env.F.chair, n = t.chairs ?? 0, e = t.extraChairs ?? 0, R = d / 2 + C.gap + C.d / 2;
  const at = a => ({ x: t.pos.x + R * Math.cos(a), y: t.pos.y + R * Math.sin(a) });
  const score = a => { const p = at(a); return slackAt(env, p.x, p.y, a + Math.PI); };
  const ring = ph => range(n).map(i => ph + i * 2 * Math.PI / n);
  const best = range(K.roundTurns).map(q => q / K.roundTurns * 2 * Math.PI / Math.max(n, 1))
    .reduce((b, ph) => { const s = minOf(ring(ph), score); return s > b.s + K.tie * C.d ? { ph, s } : b; }, { ph: 0, s: -Infinity }).ph;
  const used = n ? ring(best) : [];
  const minGap = K.extraMinAngle * Math.PI / 180;
  for (let j = 0; j < e; j++) {
    const trial = range(K.extraAngles).map(q => q / K.extraAngles * 2 * Math.PI).filter(a => used.every(b => angleGap(a, b) >= minGap));
    const pick = (trial.length ? trial : widestGapMiddles(used)).reduce((b, a) => { const s = score(a); return s > b.s ? { a, s } : b; }, { a: 0, s: -Infinity }).a;
    used.push(pick);
  }
  /* If two neighbours of the ring stand closer than a chair width plus the gap (an extra chair squeezed between
     regular ones), the ring is spread again evenly with all n + e chairs, and the table grows if even that is
     too tight. The extra chairs then take the places with the least free space round them. */
  const m = used.length, sorted = used.map(a => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((p, q) => p - q);
  const tightest = m > 1 ? Math.min(...sorted.map((a, i) => (i + 1 < m ? sorted[i + 1] : sorted[0] + 2 * Math.PI) - a)) : 2 * Math.PI;
  const need = C.w + C.gap, chord = g => 2 * R * Math.sin(g / 2);
  if (e > 0 && m > 1 && chord(tightest) < need) {
    const R2 = Math.max(R, need / (2 * Math.sin(Math.PI / m))), grow = R2 - R, at2 = a => ({ x: t.pos.x + R2 * Math.cos(a), y: t.pos.y + R2 * Math.sin(a) });
    const ringM = ph => range(m).map(i => ph + i * 2 * Math.PI / m), score2 = a => { const p = at2(a); return slackAt(env, p.x, p.y, a + Math.PI); };
    const ph = range(K.roundTurns).map(q => q / K.roundTurns * 2 * Math.PI / m)
      .reduce((b, x) => { const s = minOf(ringM(x), score2); return s > b.s + K.tie * C.d ? { ph: x, s } : b; }, { ph: 0, s: -Infinity }).ph;
    const order = ringM(ph).map(a => ({ a, s: score2(a) })).sort((p, q) => q.s - p.s);      // roomiest first: regular chairs
    const chairs = order.map((x, i) => ({ ...at2(x.a), a: x.a + Math.PI, ex: i >= n, bench: false, w: C.w, d: C.d }));
    return { body: { cx: t.pos.x, cy: t.pos.y, r: d / 2 + grow }, chairs };
  }
  const chairs = used.map((a, i) => ({ ...at(a), a: a + Math.PI, ex: i >= n, bench: false, w: C.w, d: C.d }));
  return { body: { cx: t.pos.x, cy: t.pos.y, r: d / 2 }, chairs };
}

/* The middles of the widest gaps between the given directions (all of them when they are evenly spread). */
function widestGapMiddles(angles) {
  if (!angles.length) return [0];
  const a = angles.map(x => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((p, q) => p - q);
  const gaps = a.map((x, i) => ({ mid: x + ((i + 1 < a.length ? a[i + 1] : a[0] + 2 * Math.PI) - x) / 2, w: (i + 1 < a.length ? a[i + 1] : a[0] + 2 * Math.PI) - x }));
  const wmax = Math.max(...gaps.map(g => g.w));
  return gaps.filter(g => g.w > wmax - 1e-9).map(g => g.mid);
}

/* Standard body of a table before any chair is placed. */
function standardBody(t, F) {
  if (t.kind === "table") { const L = F.table.long * (t.parts ?? 1), W = F.table.short;
    return t.pos.rot === 90 ? { cx: t.pos.x, cy: t.pos.y, hw: W / 2, hh: L / 2 } : { cx: t.pos.x, cy: t.pos.y, hw: L / 2, hh: W / 2 }; }
  return { cx: t.pos.x, cy: t.pos.y, r: (t.kind === "round" ? F.round.d : F.stool.d) / 2 };
}

/* One table in its surroundings. */
function layoutTable(t, env) {
  const F = env.F, known = t.chairs !== null;
  if (isSingleStool(t)) return { body: standardBody(t, F), chairs: [], stool: true };
  if (t.kind === "table") return known ? layoutRect(t, env) : { body: standardBody(t, F), length: F.table.long * (t.parts ?? 1), parts: t.parts ?? 1, chairs: [] };
  const d = t.kind === "round" ? F.round.d : F.stool.d;
  return known ? layoutRound(t, env, d) : { body: standardBody(t, F), chairs: [] };
}

/* ---- the whole floor ----
   Tables are laid out in the order of the venue file. Each sees the walls, the bar, the current bodies of
   all other tables and the chairs of the tables before it, so an earlier table wins a contested spot.
   The passes repeat until no drawn body changes. */
function layout(venue) {
  const F = venue.drawing.furniture, wall = wallField(venue.drawing), fixed = fixedBodies(venue.drawing), placed = venue.tables.filter(t => t.pos);
  let bodies = placed.map(t => standardBody(t, F)), out = [], sweeps = 0, key = "";
  for (; sweeps < K.sweeps; sweeps++) {
    const chairs = [];
    out = placed.map((t, i) => {
      const r = layoutTable(t, { F, wall, fixed, bodies: [...fixed, ...bodies.filter((_, j) => j !== i)], chairs });
      bodies[i] = r.body; chairs.push(...r.chairs); return r;
    });
    const k = JSON.stringify(bodies.map(b => Object.values(b).map(v => +v.toFixed(3))));
    if (k === key) break; key = k;
  }
  const tables = venue.tables.map(t => {
    const i = placed.indexOf(t), r = i < 0 ? null : out[i];
    return { id: t.id, kind: t.kind, placed: !!r, n: t.chairs, e: t.extraChairs ?? (t.chairs === null ? null : 0),
      stool: isSingleStool(t), body: r?.body ?? null, length: r?.length, parts: r?.parts, chairs: r?.chairs ?? [], src: t };
  });
  return { tables, wall, fixed, sweeps: sweeps + 1, settled: sweeps < K.sweeps };
}

/* ---- totals: sums of c and e over a set of tables; tables without a seat count are counted apart ---- */
function totals(venue, ids = venue.tables.map(t => t.id)) {
  const set = new Set(ids), list = venue.tables.filter(t => set.has(t.id)), known = list.filter(t => t.chairs !== null);
  const chairs = sum(known, t => t.chairs), extra = sum(known, t => t.extraChairs ?? 0);
  return { tables: list.length, known: known.length, unknown: list.length - known.length, chairs, extra, maxGuests: chairs + extra,
    notOnPlan: list.filter(t => !t.pos).map(t => t.id) };
}
const sectionTotals = venue => venue.sections.map(s => ({ id: s.id, name: s.name, ...totals(venue, s.tables) }));

export { K, layout, totals, sectionTotals, bodyDist, isSingleStool };
