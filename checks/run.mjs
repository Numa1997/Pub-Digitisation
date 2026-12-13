// The project's checks, as one command: node checks/run.mjs [venue.json]   (or: make check)
// Builds the pages into dist/, then runs every check below and prints one summary line per check.
// A failure listed in checks/known-failures.json is reported as KNOWN and does not fail the run;
// a known failure that no longer happens fails the run, so the list is kept honest. Exit code 1 on
// any new failure or stale entry.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { ROOT, DEFAULT_VENUE, loadVenue, readJSON, totals, sectionTotals } from "../tools/venue.mjs";
import { makeVenue } from "../tools/make-venue.mjs";
import { legacyLayout } from "../tools/legacy.mjs";
import { buildPages } from "../tools/build.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];   // phone upright, phone sideways, tablet, desktop (px)
const PAGES = ["floor.html", "reservations.html", "app.html"];
const SETTLE_MS = 900;                 // time for a page to draw and finish its opening motion
const RANDOM_BOOKINGS = 3000;          // size of the random booking set for the law
const RANDOM_SEED = 20261213;
const OVERFLOW_TOLERANCE_PX = 1;
const CHAIR_R = 4.2;                   // plan units: half the footprint of a drawn chair, as in the original overlap check
const BENCH_TOLERANCE = 0.5;           // plan units a bench cushion may press into a wall face
const RIM_SAMPLES = 48;                // points round a table's edge when testing it against walls and other tables
const LOCAL = /^(file|data|blob|about):/;

const venuePath = resolve(process.argv[2] ?? DEFAULT_VENUE);
const DIST = join(ROOT, "dist");
const results = [];
const record = (check, summary, failures = []) => results.push({ check, summary, failures });
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(q => [q, x[q]])) : x);

/* ---- 1. the venue file ---- */
const { venue, errors } = loadVenue(venuePath);
record("schema", errors.length ? `${errors.length} problems in ${venuePath}` : `venue.json valid against the schema and the section rules (${venue.tables.length} tables, ${venue.sections.length} sections)`,
  errors.map(e => ({ key: e, msg: e })));
if (errors.length) { report(); process.exit(1); }

/* ---- 2. the importer keeps every value of the source plan ---- */
{
  const made = makeVenue(readJSON(join(ROOT, "source/floor-layout.json")), readFileSync(join(ROOT, "source/seat-counts.txt"), "utf8"));
  const same = canon(legacyLayout(made)) === canon(readJSON(join(ROOT, "source/floor-layout.json")));
  record("import", same ? "venue made from source/ gives back floor-layout.json unchanged" : "round trip differs from floor-layout.json",
    same ? [] : [{ key: "round trip", msg: "legacyLayout(makeVenue(source)) != floor-layout.json" }]);
}

/* ---- 3. totals in the data add up ---- */
{
  const all = totals(venue), per = sectionTotals(venue), f = [];
  for (const k of ["tables", "chairs", "extra", "maxGuests", "unknown"]) {
    const s = per.reduce((a, x) => a + x[k], 0); if (s !== all[k]) f.push({ key: `sum ${k}`, msg: `sections sum ${k} = ${s}, venue ${all[k]}` }); }
  record("totals-data", `venue ${all.tables} tables, ${all.chairs} chairs + ${all.extra} extra = ${all.maxGuests} guests at most; ${all.unknown} tables without seat counts; ` +
    per.map(s => `${s.name} ${s.chairs}+${s.extra}`).join(", "), f);
}

/* ---- build ---- */
mkdirSync(DIST, { recursive: true });
for (const [name, html] of Object.entries(buildPages(venue))) writeFileSync(join(DIST, name), html);
const url = name => "file://" + join(DIST, name);

const browser = await chromium.launch();
async function open(name, [w, h]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const page = await ctx.newPage(), errs = [], external = [];
  page.on("pageerror", e => errs.push(e.message));
  page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  await ctx.route("**/*", r => LOCAL.test(r.request().url()) ? r.continue() : (external.push(r.request().url()), r.abort()));
  await page.goto(url(name)); await page.waitForTimeout(SETTLE_MS);
  return { ctx, page, errs, external };
}

/* ---- 4. every page loads at every width: no errors, no sideways overflow, no network ---- */
{
  const f = [];
  for (const name of PAGES) for (const wh of WIDTHS) {
    const { ctx, page, errs, external } = await open(name, wh), at = `${name} @${wh[0]}`;
    const over = await Promise.all(page.frames().map(fr => fr.evaluate(t => {
      const d = document.documentElement; return d.scrollWidth - d.clientWidth > t ? `${d.scrollWidth} > ${d.clientWidth}` : null; }, OVERFLOW_TOLERANCE_PX).catch(() => null)));
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    over.forEach((o, i) => o && f.push({ key: `${at} overflow${i ? " frame" + i : ""}`, msg: `${at}: content ${o} px wide` }));
    [...new Set(external)].forEach(u => f.push({ key: `${at} network ${new URL(u).host}`, msg: `${at}: asked the network for ${u}` }));
    await ctx.close();
  }
  record("pages", `${PAGES.length} pages x ${WIDTHS.length} widths (${WIDTHS.map(w => w[0]).join(", ")} px): console errors, sideways overflow, network requests`, f);
}

/* ---- 5-8. the floor: overlaps, drawn chairs, totals on the page, options ----
   The page exposes what it drew as window.FLOOR (layout from src/floor/engine.mjs). The measures here are
   the check's own: chair footprint CHAIR_R, and a bench may touch a wall but not cross its face. */
{
  const { ctx, page } = await open("floor.html", WIDTHS[3]);
  const overlaps = await page.evaluate(({ CHR, BTOL, SAMPLES }) => {
    const { layout: L } = FLOOR, out = [], dist = (b, x, y) => FloorEngine.bodyDist(b, x, y);
    const drawn = L.tables.filter(x => x.placed), all = drawn.flatMap(x => x.chairs.map(c => ({ ...c, id: x.id })));
    const tag = c => c.id + (c.ex ? "x" : ""), reach = c => c.bench ? c.d / 2 - BTOL : CHR - 1;
    const rim = b => b.r !== undefined ? Array.from({ length: SAMPLES }, (_, k) => [b.cx + b.r * Math.cos(2 * Math.PI * k / SAMPLES), b.cy + b.r * Math.sin(2 * Math.PI * k / SAMPLES)])
      : Array.from({ length: SAMPLES }, (_, k) => { const u = k / SAMPLES * 4, s = Math.floor(u), f = u - s, X = b.cx - b.hw, Y = b.cy - b.hh, w = 2 * b.hw, h = 2 * b.hh;
          return [[X + f * w, Y], [X + w, Y + f * h], [X + w - f * w, Y + h], [X, Y + h - f * h]][s]; });
    all.forEach(c => { const w = L.wall(c.x, c.y); if (w < reach(c)) out.push({ key: `${tag(c)} wall`, msg: `chair of ${tag(c)} ${w.toFixed(1)} units from a wall` });
      L.fixed.forEach(f => { if (dist(f, c.x, c.y) < reach(c)) out.push({ key: `${tag(c)} on ${f.what}`, msg: `chair of ${tag(c)} on the ${f.what}` }); }); });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < 2 * CHR) out.push({ key: `${tag(a)}~${tag(b)}`, msg: `chairs of ${tag(a)} and ${tag(b)} ${d.toFixed(1)} units apart` }); }
    all.forEach(c => drawn.forEach(x => { if (x.id !== c.id && dist(x.body, c.x, c.y) < CHR - 1) out.push({ key: `${tag(c)} on ${x.id}`, msg: `chair of ${tag(c)} on table ${x.id}` }); }));
    drawn.forEach((x, i) => { const pts = rim(x.body);
      if (pts.some(([px, py]) => L.wall(px, py) < 0)) out.push({ key: `table ${x.id} wall`, msg: `table ${x.id} crosses a wall` });
      L.fixed.forEach(f => { if (pts.some(([px, py]) => dist(f, px, py) < 0)) out.push({ key: `table ${x.id} on ${f.what}`, msg: `table ${x.id} on the ${f.what}` }); });
      drawn.slice(i + 1).forEach(y => { if (pts.some(([px, py]) => dist(y.body, px, py) < 0)) out.push({ key: `table ${x.id}/${y.id}`, msg: `tables ${x.id} and ${y.id} overlap` }); }); });
    return { out, chairs: all.length, tables: drawn.length, sweeps: L.sweeps, settled: L.settled };
  }, { CHR: CHAIR_R, BTOL: BENCH_TOLERANCE, SAMPLES: RIM_SAMPLES });
  if (!overlaps.settled) overlaps.out.push({ key: "not settled", msg: `the layout did not settle in ${overlaps.sweeps} passes` });
  record("floor-overlaps", `${overlaps.chairs} chairs at ${overlaps.tables} tables (layout settled in ${overlaps.sweeps} passes): no chair on a wall, a pier, the bar, a table or another chair; no table on a wall or another table (benches touch walls)`, overlaps.out);

  const drawn = await page.evaluate(() => Object.fromEntries(FLOOR.drawn.map(x => [x.id, {
    reg: x.chairs.filter(c => !c.ex).length, ex: x.chairs.filter(c => c.ex).length, section: x.section.id, el: !!document.querySelector(`.t[data-id="${x.id}"]`) }])));
  const placed = venue.tables.filter(t => t.pos), singleStool = t => t.kind === "stool" && t.chairs === 1 && !t.extraChairs;
  const counted = placed.filter(t => t.chairs !== null && !singleStool(t)), fc = [];
  placed.forEach(t => { if (!drawn[t.id]?.el) fc.push({ key: `${t.id} missing`, msg: `table ${t.id} not drawn` }); });
  counted.forEach(t => { const d = drawn[t.id];
    if (d && (d.reg !== t.chairs || d.ex !== (t.extraChairs ?? 0))) fc.push({ key: `${t.id} chairs`, msg: `table ${t.id}: drawn ${d.reg}+${d.ex}, venue ${t.chairs}+${t.extraChairs}` }); });
  const unplaced = venue.tables.filter(t => !t.pos).map(t => t.id);
  record("floor-chairs", `all ${placed.length} placed tables drawn; ${counted.length} with chairs draw exactly c chairs and e extra chairs` +
    (unplaced.length ? `; not on the plan, so not drawn: ${unplaced.join(", ")}` : ""), fc);

  const ft = [], keys = ["tables", "known", "unknown", "chairs", "extra", "maxGuests"];
  const page_ = await page.evaluate(() => ({ totals: FLOOR.totals,
    cells: [...document.querySelectorAll("#sheetRows tr")].map(r => ({ sec: r.dataset.sec, v: Object.fromEntries([...r.querySelectorAll("td[data-k]")].map(td => [td.dataset.k, +td.textContent])) })),
    head: document.getElementById("tot").textContent }));
  venue.sections.forEach(s => s.tables.filter(id => drawn[id]).forEach(id => { if (drawn[id].section !== s.id)
    ft.push({ key: `${id} section`, msg: `page puts ${id} in ${drawn[id].section}, venue in ${s.id}` }); }));
  const want = [...sectionTotals(venue), { id: "*", name: "venue", ...totals(venue) }];
  const got = [...page_.totals.sections, { id: "*", ...page_.totals.venue }];
  want.forEach((w, i) => keys.forEach(k => { if (got[i]?.[k] !== w[k]) ft.push({ key: `${w.name} ${k}`, msg: `${w.name}: page computes ${k} = ${got[i]?.[k]}, venue ${w[k]}` });
    const cell = page_.cells.find(c => c.sec === w.id)?.v[k]; if (k !== "known" && cell !== w[k]) ft.push({ key: `${w.name} ${k} shown`, msg: `${w.name}: page shows ${k} = ${cell}, venue ${w[k]}` }); }));
  keys.filter(k => k !== "known").forEach(k => { const s = page_.cells.filter(c => c.sec !== "*").reduce((a, c) => a + c.v[k], 0), v = page_.cells.find(c => c.sec === "*")?.v[k];
    if (s !== v) ft.push({ key: `rows ${k}`, msg: `section rows sum ${k} = ${s}, venue row shows ${v}` }); });
  const all = totals(venue);
  [`${all.tables} places`, `${all.chairs} chairs`, `${all.maxGuests} guests`].forEach(x => { if (!page_.head.includes(x)) ft.push({ key: `header ${x}`, msg: `page header "${page_.head}" lacks "${x}"` }); });
  record("floor-totals", `page totals per section and for the venue equal the venue file, shown and summed (${all.tables} places, ${all.chairs} chairs + ${all.extra} extra = ${all.maxGuests}, ${all.unknown} without count)`, ft);

  /* the options and the section choice change classes only: no element is added or removed */
  const opt = await page.evaluate(async () => {
    const out = [], nodes = () => document.querySelectorAll("#plan *").length, n0 = nodes(), app = document.getElementById("app");
    for (const [id, cls] of [["chairs", "no-chairs"], ["extra", "no-extra"], ["counts", "no-counts"]]) {
      const b = document.querySelector(`#nav [data-o="${id}"]`); b.click(); if (!app.classList.contains(cls)) out.push(`${id} off did not set ${cls}`);
      b.click(); if (app.classList.contains(cls)) out.push(`${id} on did not clear ${cls}`); }
    const sec = FLOOR.venue.sections.find(s => document.querySelector(`#nav [data-s="${s.id}"]`));
    document.querySelector(`#nav [data-s="${sec.id}"]`).click();
    const off = FLOOR.drawn.filter(x => x.g.classList.contains("off")).length, want = FLOOR.drawn.filter(x => x.section.id !== sec.id).length;
    if (off !== want) out.push(`section ${sec.name}: ${off} tables dimmed, expected ${want}`);
    document.querySelector("#nav [data-t]").click(); if (!document.getElementById("sheet").classList.contains("open")) out.push("totals did not open");
    if (nodes() !== n0) out.push(`the plan changed from ${n0} to ${nodes()} elements`);
    return out; });
  record("floor-options", "chairs, extra chairs, seat counts, section and totals toggle classes only; the plan keeps every element", opt.map(m => ({ key: m, msg: m })));
  await ctx.close();
}

/* ---- 8-9. the law on the reservation engine ---- */
{
  const { ctx, page } = await open("reservations.html", WIDTHS[3]);
  const seats = Object.fromEntries(venue.tables.map(t => [t.id, [t.chairs, t.extraChairs]]));
  const res = await page.evaluate(({ N, seed, seats }) => {
    let a = seed >>> 0; const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = l => l[Math.floor(rnd() * l.length)];
    const ids = T.map(t => t.id), d0 = today(), dates = [d0, addDays(d0, 1)];
    const ce = id => (seats[id]?.[0] ?? cap[idx[id]]) + (seats[id]?.[1] ?? 0);   // c+e from venue.json; toy value where unknown
    // reservation ids come from Date.now and Math.random: make both repeatable so the run is the same every time
    let clock = Date.UTC(2026, 0, 1); Date.now = () => clock++; Math.random = rnd;
    LOG = [];
    let accepted = 0, moves = 0, cancels = 0;
    for (let k = 0; k < N; k++) {
      const live = fold(LOG.length), r = rnd();
      if (r < 0.12 && live.size) { cancelRes(pick([...live.keys()])); cancels++; continue; }
      const tables = [pick(ids)]; if (rnd() < 0.3) tables.push(pick(ids));
      const uniq = [...new Set(tables)], room = uniq.reduce((s, id) => s + ce(id), 0);
      const start = Math.floor(rnd() * (S - 2)), len = 2 + Math.floor(rnd() * 10), n = 1 + Math.floor(rnd() * (room + 2));
      const D = { name: "Test party", n, date: pick(dates), tables: uniq, start, len };
      if (r < 0.3 && live.size) { const q = pick([...live.values()]); Object.assign(D, { rid: q.rid, name: q.name }); moves++; }
      if (commit(D)) accepted++;
    }
    const live = fold(LOG.length); let maxO = 0;
    for (const d of dates) { const { O } = occupancy(live, d); for (const row of O) for (const x of row) maxO = Math.max(maxO, x); }
    const tooBig = [...live.values()].filter(p => p.tables.reduce((s, id) => s + ce(id), 0) < p.n).map(p => `${p.tables.join("+")} for ${p.n}`);
    // second half of the law: a party that fits with extra chairs on free tables must be accepted
    const refused = [];
    for (const id of ids) { const s = seats[id]; if (!s || s[0] === null || !s[1]) continue;
      LOG = []; if (!commit({ name: "Test party", n: s[0] + s[1], date: d0, tables: [id], start: 30, len: 8 })) refused.push(`${id} (${s[0]}+${s[1]}) for ${s[0] + s[1]}`); }
    LOG = []; save();
    return { accepted, moves, cancels, maxO, live: live.size, tooBig, refused };
  }, { N: RANDOM_BOOKINGS, seed: RANDOM_SEED, seats });
  const f = [];
  if (res.maxO > 1) f.push({ key: "max O", msg: `a table is double-booked: max of O = ${res.maxO}` });
  res.tooBig.forEach(x => f.push({ key: `too big ${x}`, msg: `accepted a party that does not fit c+e: ${x}` }));
  record("law-random", `${RANDOM_BOOKINGS} random book/move/cancel attempts, ${res.accepted} accepted, ${res.live} live at the end: max of O = ${res.maxO}; every live party fits c + e`, f);
  record("law-extra-chairs", "a party of c+e at a free table with extra chairs is accepted",
    res.refused.map(x => ({ key: `refused ${x.split(" ")[0]}`, msg: `refused ${x}` })));
  await ctx.close();
}
await browser.close();
report();

function report() {
  let known = []; try { known = readJSON(join(ROOT, "checks/known-failures.json")).failures; } catch { }
  let bad = 0; const lines = [];
  for (const r of results) {
    const isKnown = x => known.find(k => k.check === r.check && k.key === x.key);
    const fresh = r.failures.filter(x => !isKnown(x)), old = r.failures.filter(isKnown);
    const stale = known.filter(k => k.check === r.check && !r.failures.some(x => x.key === k.key));
    const status = fresh.length || stale.length ? "FAIL " : old.length ? "KNOWN" : "PASS ";
    if (fresh.length || stale.length) bad++;
    lines.push(`${status} ${r.check}: ${r.summary}${old.length ? ` [${old.length} known: ${[...new Set(old.map(x => isKnown(x).owner))].join(", ")}]` : ""}`);
    fresh.forEach(x => lines.push(`      new: ${x.msg}`));
    old.forEach(x => lines.push(`      known: ${x.msg}`));
    stale.forEach(k => lines.push(`      fixed: "${k.key}" no longer fails; remove it from checks/known-failures.json`));
  }
  console.log(lines.join("\n"));
  console.log(bad ? `\n${bad} of ${results.length} checks FAIL` : `\nall ${results.length} checks pass or fail only as known`);
  process.exitCode = bad ? 1 : 0;
}
