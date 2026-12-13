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

/* ---- 5-7. the floor: overlaps, drawn chairs, totals on the page ---- */
{
  const { ctx, page } = await open("floor.html", WIDTHS[3]);
  const overlaps = await page.evaluate(CHR => {
    const out = [], all = TABLE.flatMap(x => x.chairs.map(c => ({ ...c, id: x.t.id })));
    const tag = c => c.id + (c.ex ? "x" : "");
    all.forEach(c => { const w = wallDist(c.x, c.y); if (w < (c.bench ? BENCH / 2 - 1.2 : CHR - 1)) out.push({ key: `${tag(c)} wall`, msg: `chair of ${tag(c)} ${w.toFixed(1)} units from a wall` }); });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.id === b.id) continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < 2 * CHR) out.push({ key: `${tag(a)}~${tag(b)}`, msg: `chairs of ${tag(a)} and ${tag(b)} ${d.toFixed(1)} units apart` }); }
    all.forEach(c => TABLE.forEach(x => { if (x.t.id === c.id) return; const t = x.t; let inside;
      if (t.kind === "table") { const L = x.L || 30, [hw, hh] = t.rot ? [10, L / 2] : [L / 2, 10], X = x.cx ?? t.cx, Y = x.cy ?? t.cy;
        inside = Math.abs(c.x - X) < hw + CHR - 1 && Math.abs(c.y - Y) < hh + CHR - 1; }
      else inside = Math.hypot(c.x - t.cx, c.y - t.cy) < (x.d || 16) / 2 + CHR - 1;
      if (inside) out.push({ key: `${tag(c)} on ${t.id}`, msg: `chair of ${tag(c)} on table ${t.id}` }); }));
    const B = LAYOUT.bar; all.forEach(c => { if (c.x > B.x - 4 && c.x < B.x + B.w + 4 && c.y > B.y - 4 && c.y < B.y + B.h + 4) out.push({ key: `${tag(c)} on bar`, msg: `chair of ${tag(c)} on the bar` }); });
    return out; }, CHAIR_R);
  record("floor-overlaps", "no chair on a wall, a table, the bar or another chair (benches against a wall excepted)", overlaps);

  const drawn = await page.evaluate(() => Object.fromEntries(TABLE.map(x => [x.t.id, {
    reg: x.chairs.filter(c => !c.ex).length, ex: x.chairs.filter(c => c.ex).length, n: x.n, e: x.e,
    region: typeof regionOf === "function" ? regionOf(x.t.id)?.name ?? null : null }])));
  const head = await page.evaluate(() => document.getElementById("tot").textContent);
  const placed = venue.tables.filter(t => t.pos), singleStool = t => t.kind === "stool" && t.chairs === 1 && !t.extraChairs;
  const fc = [];
  placed.filter(t => t.chairs !== null && !singleStool(t)).forEach(t => { const d = drawn[t.id];
    if (!d) fc.push({ key: `${t.id} missing`, msg: `table ${t.id} not drawn` });
    else if (d.reg !== t.chairs || d.ex !== t.extraChairs) fc.push({ key: `${t.id} chairs`, msg: `table ${t.id}: drawn ${d.reg}+${d.ex}, venue ${t.chairs}+${t.extraChairs}` }); });
  record("floor-chairs", `every placed table draws exactly its chairs c and extra chairs e (${placed.filter(t => t.chairs !== null && !singleStool(t)).length} tables)`, fc);

  const ft = [];
  // the page's own grouping must be the venue's sections
  venue.sections.forEach(s => s.tables.filter(id => drawn[id]).forEach(id => { if (drawn[id].region !== s.name)
    ft.push({ key: `${id} section`, msg: `page puts ${id} in ${drawn[id].region}, venue in ${s.name}` }); }));
  // sums over the tables the page shows, per section and for the venue, against the venue file
  const pageSum = ids => ids.filter(id => drawn[id] && drawn[id].n !== null).reduce((a, id) => [a[0] + drawn[id].n, a[1] + drawn[id].e], [0, 0]);
  sectionTotals(venue).forEach((s, i) => { const [n, e] = pageSum(venue.sections[i].tables);
    if (n !== s.chairs || e !== s.extra) ft.push({ key: `${s.name} sum`, msg: `${s.name}: page ${n}+${e}, venue ${s.chairs}+${s.extra}` }); });
  const counted = venue.tables.filter(t => t.chairs !== null && !singleStool(t));
  const want = [counted.length, counted.reduce((a, t) => a + t.chairs, 0), counted.reduce((a, t) => a + t.extraChairs, 0)];
  const m = head.match(/(\d+) tables, (\d+) chairs, room for (\d+) more/), got = m ? m.slice(1).map(Number) : null;
  ["tables", "chairs", "extra chairs"].forEach((k, i) => { if (!got || got[i] !== want[i]) ft.push({ key: `header ${k}`, msg: `page header shows ${got ? got[i] : "?"} ${k}, venue has ${want[i]}` }); });
  record("floor-totals", `page totals per section and in the header equal the venue file (header: "${head.slice(0, 70)}...")`, ft);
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
