// The project's checks, as one command: node checks/run.mjs [venue.json]   (or: make check)
// Builds the pages into dist/, then runs every check below and prints one summary line per check.
// A failure listed in checks/known-failures.json is reported as KNOWN and does not fail the run;
// a known failure that no longer happens fails the run, so the list is kept honest. Exit code 1 on
// any new failure or stale entry.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { returning } from "./visitor.mjs";
import { ROOT, DEFAULT_VENUE, loadVenue, readJSON, totals, sectionTotals } from "../tools/venue.mjs";
import { makeVenue } from "../tools/make-venue.mjs";
import { legacyLayout } from "../tools/legacy.mjs";
import { buildPages } from "../tools/build.mjs";
import { shapesOverlap, shapeSeg } from "./geometry.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];   // phone upright, phone sideways, tablet, desktop (px)
const PAGES = ["floor.html", "reservations.html", "app.html"];
const ALL_PAGES = [...PAGES, "index.html"];   // the front page has its own checks too: checks/home.mjs
const SETTLE_MS = 900;
const STILL_FRAMES = 10;               // frames in a row with the plan's camera unchanged before table numbers are measured
const WHEEL_STEPS = 25, WHEEL_PX = 300, WHEEL_GAP_MS = 40;   // 25 notches of a mouse wheel, 300 px each: more than any page here is long
const WHEEL_AT = [0.25, 0.75];          // where the pointer is, as a fraction of the width: over the list and over the plan
const RANDOM_BOOKINGS = 3000;          // size of the random booking set for the law
const RANDOM_SEED = 20261213;
const LAW_MIX = { cancel: .1, undo: .12, move: .3, combo: .4, every: 50, prefixStep: 7 };   // shares of each step kind; how often a state is kept
const LAW_STAY = 8;                    // slots a test party stays (fewer when the venue has fewer)
const OVERFLOW_TOLERANCE_PX = 1;
const OVERLAP_TOLERANCE = 0.05;        // plan units two drawn shapes may share (rounding of the drawn numbers)
const READABLE_PX = 17;                // smallest table number on the opening view of a phone held sideways: Apple's default
                                       // body text size (17 pt, about 17 CSS px), developer.apple.com/design/human-interface-guidelines/typography
const BENCH_TOLERANCE = 0.5;           // plan units a bench cushion may press into a wall face
const LOCAL = /^(file|data|blob|about):/;
const CONTROLS = "button, select, input, nav a, .sec";   // what must be wholly in view on every page

const venuePath = resolve(process.argv[2] ?? DEFAULT_VENUE);
/* the pub's pages go to dist/ (published); another venue's go to dist/check/<venue id>/, so dist/ is never overwritten */
const isDefault = venuePath === resolve(DEFAULT_VENUE);
const results = [];
const record = (check, summary, failures = []) => results.push({ check, summary, failures });
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(q => [q, x[q]])) : x);

/* ---- 1. the venue file ---- */
const { venue, errors } = loadVenue(venuePath);
record("schema", errors.length ? `${errors.length} problems in ${venuePath}` : `venue.json valid against the schema and the section rules (${venue.tables.length} tables, ${venue.sections.length} sections)`,
  errors.map(e => ({ key: e, msg: e })));
if (errors.length) { report(); process.exit(1); }

/* ---- 2. the importer keeps every value of the source plan (only the default venue has a source plan) ---- */
if (isDefault) {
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
const DIST = isDefault ? join(ROOT, "dist") : join(ROOT, "dist", "check", venue.id);
mkdirSync(DIST, { recursive: true });
for (const [name, html] of Object.entries(buildPages(venue))) writeFileSync(join(DIST, name), html);
const url = name => "file://" + join(DIST, name);

const browser = returning(await chromium.launch());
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
  for (const name of ALL_PAGES) for (const wh of WIDTHS) {
    const { ctx, page, errs, external } = await open(name, wh), at = `${name} @${wh[0]}`;
    const over = await Promise.all(page.frames().map(fr => fr.evaluate(t => {
      const d = document.documentElement; return d.scrollWidth - d.clientWidth > t ? `${d.scrollWidth} > ${d.clientWidth}` : null; }, OVERFLOW_TOLERANCE_PX).catch(() => null)));
    /* every control and every number box must be wholly in view: not past the window's edge, and not cut off
       sideways by a box that clips or scrolls (a hidden sideways scroll is not seen on a phone) */
    const clipped = (await Promise.all(page.frames().map(fr => fr.evaluate(({ t, sel }) => {
      const out = [], W = innerWidth, seen = e => { const st = getComputedStyle(e); return st.display !== "none" && st.visibility !== "hidden" && e.getClientRects().length; };
      for (const e of document.querySelectorAll(sel)) {
        if (!seen(e) || e.closest("[aria-hidden=true],.off-screen,#tuner")) continue;
        let anc = e.parentElement, hidden = false; while (anc) { if (!seen(anc) || getComputedStyle(anc).opacity === "0") { hidden = true; break; } anc = anc.parentElement; } if (hidden) continue;
        const r = e.getBoundingClientRect(); if (!r.width) continue;
        let bad = r.left < -t || r.right > W + t;
        for (let p = e.parentElement; p && !bad; p = p.parentElement) { const ox = getComputedStyle(p).overflowX;
          if (ox !== "visible") { const q = p.getBoundingClientRect(); if (r.left < q.left - t || r.right > q.right + t) bad = true; } }
        if (bad) out.push((e.id ? "#" + e.id : "") + " " + (e.getAttribute("aria-label") || e.textContent).trim().replace(/\s+/g, " ").slice(0, 30));
      }
      return out; }, { t: OVERFLOW_TOLERANCE_PX, sel: CONTROLS }).catch(() => [])))).flat();
    clipped.forEach(c => f.push({ key: `${at} clipped ${c}`, msg: `${at}: "${c}" is cut off at the side` }));
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    over.forEach((o, i) => o && f.push({ key: `${at} overflow${i ? " frame" + i : ""}`, msg: `${at}: content ${o} px wide` }));
    [...new Set(external)].forEach(u => f.push({ key: `${at} network ${new URL(u).host}`, msg: `${at}: asked the network for ${u}` }));
    await ctx.close();
  }
  record("pages", `${ALL_PAGES.length} pages x ${WIDTHS.length} widths (${WIDTHS.map(w => w[0]).join(", ")} px): console errors, sideways overflow, controls and counts cut off at the side, network requests`, f);
}

/* ---- 5-8. the floor: overlaps, drawn chairs, totals on the page, options ----
   The page exposes what it drew as window.FLOOR (layout from src/floor/engine.mjs). The overlap measures
   are the check's own (checks/geometry.mjs), on the shapes read back from the drawn SVG: seat rectangles with their
   turn, table tops, walls with their thickness from venue.json; a bench may touch a wall but not cross its face. */
{
  const { ctx, page } = await open("floor.html", WIDTHS[3]);
  /* the shapes as drawn: every seat rectangle with its turn, every table top, read back from the SVG */
  const shapes = await page.evaluate(() => [...document.querySelectorAll("#plan .t")].map(g => {
    const top = g.querySelector(".top"), num = a => +top.getAttribute(a);
    const body = top.tagName === "circle" ? { cx: num("cx"), cy: num("cy"), r: num("r") }
      : { cx: num("x") + num("width") / 2, cy: num("y") + num("height") / 2, hw: num("width") / 2, hh: num("height") / 2, th: 0 };
    const chairs = [...g.querySelectorAll(".chair")].map(c => { const m = c.getAttribute("transform").match(/translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/), r = c.querySelector(".seat");
      return { cx: +m[1], cy: +m[2], th: +m[3] * Math.PI / 180, hw: +r.getAttribute("width") / 2, hh: +r.getAttribute("height") / 2, ex: c.classList.contains("ex"), bench: c.classList.contains("bench") }; });
    return { id: g.dataset.id, body, chairs }; }));
  const settled = await page.evaluate(() => ({ sweeps: FLOOR.layout.sweeps, settled: FLOOR.layout.settled }));
  const overlaps = { out: [], chairs: 0, tables: shapes.length, ...settled };
  {
    const D = venue.drawing, out = overlaps.out, rect = ([x, y, w, h], what) => ({ cx: x + w / 2, cy: y + h / 2, hw: w / 2, hh: h / 2, th: 0, what });
    const walls = (D.walls ?? []).flatMap(w => w.pts.slice(1).map((p, i) => ({ a: w.pts[i], b: p, h: w.t / 2 })));
    const fixed = [...(D.bar ? [rect([D.bar.x, D.bar.y, D.bar.w, D.bar.h], "bar")] : []), ...(D.piers ?? []).map(p => rect(p, "pier"))];
    const all = shapes.flatMap(x => x.chairs.map((c, k) => ({ ...c, id: x.id, k }))); overlaps.chairs = all.length;
    const tag = c => `${c.id}${c.ex ? "x" : ""}#${c.k}`, wallGap = A => Math.min(...walls.map(w => shapeSeg(A, w.a, w.b) - w.h));
    all.forEach(c => { const g = wallGap(c); if (g < -(c.bench ? BENCH_TOLERANCE : OVERLAP_TOLERANCE)) out.push({ key: `${c.id} wall`, msg: `a chair of ${tag(c)} is ${(-g).toFixed(1)} units into a wall` });
      fixed.forEach(f => { if (shapesOverlap(c, f) > OVERLAP_TOLERANCE) out.push({ key: `${c.id} on ${f.what}`, msg: `a chair of ${tag(c)} on the ${f.what}` }); });
      shapes.forEach(x => { if (x.id !== c.id && shapesOverlap(c, x.body) > OVERLAP_TOLERANCE) out.push({ key: `${c.id} on ${x.id}`, msg: `a chair of ${tag(c)} on table ${x.id}` }); }); });
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const o = shapesOverlap(all[i], all[j]);
      if (o > OVERLAP_TOLERANCE) out.push({ key: `${all[i].id}~${all[j].id}`, msg: `chairs ${tag(all[i])} and ${tag(all[j])} overlap by ${o.toFixed(1)} units` }); }
    shapes.forEach((x, i) => { if (wallGap(x.body) < -OVERLAP_TOLERANCE) out.push({ key: `table ${x.id} wall`, msg: `table ${x.id} crosses a wall` });
      fixed.forEach(f => { if (shapesOverlap(x.body, f) > OVERLAP_TOLERANCE) out.push({ key: `table ${x.id} on ${f.what}`, msg: `table ${x.id} on the ${f.what}` }); });
      shapes.slice(i + 1).forEach(y => { if (shapesOverlap(x.body, y.body) > OVERLAP_TOLERANCE) out.push({ key: `table ${x.id}/${y.id}`, msg: `tables ${x.id} and ${y.id} overlap` }); }); });
  }
  record("floor-overlaps", `${overlaps.chairs} chairs at ${overlaps.tables} tables (layout settled in ${overlaps.sweeps} passes): drawn seat rectangles and table tops: no chair on a wall, a pier, the bar, a table or another chair, of its own table or another; no table on a wall or another table (benches touch walls)`, overlaps.out);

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

/* ---- 8a. the wheel scrolls every page, like any web page, on a desk (1100 and 1440 px) ----
   The mouse wheel is turned over the left and over the right of the page, from the top each time. Whatever the
   pointer is over, the page must move when there is more below,
   and the last thing on the page must come into view whole: on the floor plan the lowest table, inside the plan's
   frame; on the bookings the last booking row. */
{
  const f = [], seen = [];
  const last = () => {   // the last thing on the page, and whether it is wholly in view
    const inView = (r, R) => r.top >= R.top - 1 && r.bottom <= R.bottom + 1 && r.left >= R.left - 1 && r.right <= R.right + 1;
    const win = { top: 0, left: 0, bottom: innerHeight, right: innerWidth };
    const svg = document.querySelector("#app > main > svg, main svg#plan");
    if (window.FLOOR && svg) { const nums = [...svg.querySelectorAll(".t .num")].map(n => [n, n.getBoundingClientRect()]).sort((a, b) => b[1].bottom - a[1].bottom);
      const [n, r] = nums[0], R = svg.getBoundingClientRect();
      return { what: `table ${n.closest(".t").dataset.id}`, ok: inView(r, win) && inView(r, R), y: scrollY, more: document.documentElement.scrollHeight > innerHeight + 1 }; }
    const rows = [...document.querySelectorAll("article.row")].filter(e => e.getClientRects().length), e = rows[rows.length - 1];
    return { what: "the last booking row", ok: !!e && inView(e.getBoundingClientRect(), win), y: scrollY, more: document.documentElement.scrollHeight > innerHeight + 1 };
  };
  for (const name of PAGES) for (const wh of WIDTHS.slice(2)) {
    const { ctx, page } = await open(name, wh), [w, h] = wh;
    const target = page;
    for (const [side, x] of [["left", w * WHEEL_AT[0]], ["right", w * WHEEL_AT[1]]]) {
      await target.evaluate(() => scrollTo(0, 0)); await page.mouse.move(x, h * 0.6);
      const before = await target.evaluate(last);
      for (let i = 0; i < WHEEL_STEPS; i++) { await page.mouse.wheel(0, WHEEL_PX); await page.waitForTimeout(WHEEL_GAP_MS); }
      await page.waitForTimeout(SETTLE_MS);
      const after = await target.evaluate(last), at = `${name} @${w}, wheel over the ${side}`;
      if (before.more && after.y <= before.y) f.push({ key: `${name} ${w} ${side} still`, msg: `${at}: the page does not move (scroll ${before.y} -> ${after.y}) though there is more below` });
      if (!after.ok) f.push({ key: `${name} ${w} ${side} last`, msg: `${at}: ${after.what} is not wholly in view after scrolling to the end` });
      if (side === "right") seen.push(`${name} @${w} scrolls ${after.y} px`);
    }
    await ctx.close();
  }
  record("scroll-wheel", `the mouse wheel over the left and the right of each page at 1100 and 1440 px moves the page and brings its last item (lowest table, last booking) into view: ${seen.join(", ")}`, f);
}

/* ---- 8b. table numbers readable on a phone held sideways, in every section ----
   floor.html opens on a section there, and so does the full-screen map of reservations.html and app.html (one page); each section the user can choose is measured as shown:
   the size on screen of every table number not dimmed, its font size in plan units times the plan's scale. */
{
  const f = [], seen = [];
  /* the camera has landed: the plan's viewBox has not changed for STILL_FRAMES frames in a row (a fixed wait was not
     enough on a slow machine, where the 0.75 s flight can still be moving when the numbers are measured) */
  const still = page => page.evaluate(n => new Promise(done => { const svg = document.getElementById("plan"); let last = null, same = 0, k = 0;
    const tick = () => { const v = svg.getAttribute("viewBox"); same = v === last ? same + 1 : 0; last = v; if (same >= n || ++k > 600) done(); else requestAnimationFrame(tick); }; tick(); }), STILL_FRAMES);
  const measure = fr => fr.evaluate(() => { const svg = document.getElementById("plan"), k = svg.getScreenCTM().a;
    return [...svg.querySelectorAll(".t:not(.off) .num")].map(t => ({ id: t.closest(".t").dataset.id, px: +t.getAttribute("font-size") * k })); });
  for (const name of ["floor.html"]) {
    const { ctx, page } = await open(name, WIDTHS[1]);
    const fr = page, choose = id => page.evaluate(id => FLOOR.show(id), id);
    const start = await fr.evaluate(() => FLOOR.startFrame()), ids = await fr.evaluate(() => [...document.querySelectorAll("#nav [data-s]")].map(b => b.dataset.s).filter(s => s !== "all"));
    if (start === "all" && ids.length) f.push({ key: `${name} opens on the whole floor`, msg: `${name} @${WIDTHS[1].join("x")} opens on the whole floor, not a section` });
    const worst = [];
    for (const id of [start, ...ids.filter(s => s !== start)]) {
      if (id !== start) { await choose(id); } await page.waitForTimeout(SETTLE_MS); await still(page);
      const n = await measure(fr), small = n.filter(x => x.px < READABLE_PX), min = Math.min(...n.map(x => x.px));
      worst.push(`${id} ${min.toFixed(1)}`);
      if (small.length) f.push({ key: `${name} ${id} small numbers`, msg: `${name} @${WIDTHS[1].join("x")} section ${id}: ${small.length} of ${n.length} table numbers under ${READABLE_PX} px (smallest ${min.toFixed(1)} px, table ${small.sort((a, b) => a.px - b.px)[0].id})` });
    }
    seen.push(`${name} opens on ${start}; smallest per section ${worst.join(", ")} px`);
    await ctx.close();
  }
  /* reservations.html and app.html: the map, asked for on a phone held sideways, fills the screen on one section; the tables of that
     section are measured, and each must also lie whole inside the plan (a number cut at the edge is not read) */
  for (const name of ["reservations.html", "app.html"]) {
    const { ctx, page } = await open(name, WIDTHS[1]);
    await page.click("#mapBtn");
    const worst = [];
    for (const sec of venue.sections) {
      await page.evaluate(id => RES.setSection(id, false), sec.id); await page.waitForTimeout(SETTLE_MS); await still(page);
      const n = await page.evaluate(ids => { const svg = document.getElementById("plan"), k = svg.getScreenCTM().a, R = svg.getBoundingClientRect(), E = 0.5;
        return [...svg.querySelectorAll(".t")].filter(t => ids.includes(t.dataset.id)).map(t => { const b = t.querySelector(":scope > :not(.chair)").getBoundingClientRect();
          return { id: t.dataset.id, px: +t.querySelector(".num").getAttribute("font-size") * k, cut: b.left < R.left - E || b.right > R.right + E || b.top < R.top - E || b.bottom > R.bottom + E }; }); },
        sec.tables.map(String));
      if (!n.length) continue;
      const small = n.filter(x => x.px < READABLE_PX), cut = n.filter(x => x.cut), min = Math.min(...n.map(x => x.px));
      worst.push(`${sec.id} ${min.toFixed(1)}`);
      if (small.length) f.push({ key: `${name} ${sec.id} small numbers`, msg: `${name} map @${WIDTHS[1].join("x")} section ${sec.id}: ${small.length} of ${n.length} table numbers under ${READABLE_PX} px (smallest ${min.toFixed(1)} px, table ${small.sort((a, b) => a.px - b.px)[0].id})` });
      if (cut.length) f.push({ key: `${name} ${sec.id} cut`, msg: `${name} map @${WIDTHS[1].join("x")} section ${sec.id}: tables cut at the edge of the plan: ${cut.map(x => x.id).join(", ")}` });
    }
    seen.push(`${name} full-screen map: smallest per section ${worst.join(", ")} px, no table cut at the edge`);
    await ctx.close();
  }
  record("floor-numbers", `table numbers at ${WIDTHS[1].join(" x ")} px (phone sideways), every section, at least ${READABLE_PX} px: ${seen.join("; ")}`, f);
}

/* ---- 8-9. the law, driven through the reservation page ----
   Random bookings, moves, cancels and undos, with listed combinations and parties at and just past c + e, go
   through the page's own commit, cancelRes and undoLast. What is measured is computed here, apart from the engine:
   O[t][s] counted from the stored bookings, c + e from venue.json, combinations from venue.json. */
{
  const { ctx, page } = await open("reservations.html", WIDTHS[3]);
  const seats = Object.fromEntries(venue.tables.map(t => [t.id, [t.chairs, t.extraChairs ?? 0, t.maxGuests ?? null]]));
  const combos = (venue.combinations ?? []).map(c => ({ ids: [...c.tables], max: c.maxGuests ?? null }));
  const slots = (() => { const m = x => { const [h, mm] = x.split(":").map(Number); return h * 60 + mm; }, H = venue.hours;
    return ((m(H.close) - m(H.open) + 1440) % 1440 || 1440) / H.slotMinutes; })();
  const res = await page.evaluate(({ N, seed, combos, P }) => {
    let a = seed >>> 0; const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const pick = l => l[Math.floor(rnd() * l.length)];
    const ids = T.map(t => t.id), d0 = today(), dates = [d0, addDays(d0, 1)], drawnCombos = combos.filter(c => c.ids.every(id => ids.includes(id)));
    const tally = { book: 0, move: 0, cancel: 0, undo: 0, combo: 0, accepted: 0 }, snapshots = [];
    LOG = []; save();
    for (let k = 0; k < N; k++) {
      const live = fold(LOG.length), r = rnd();
      if (r < P.cancel && live.size) { cancelRes(pick([...live.keys()])); tally.cancel++; }
      else if (r < P.cancel + P.undo) { if (undoLast()) tally.undo++; }
      else {
        const combo = drawnCombos.length && rnd() < P.combo, tables = combo ? pick(drawnCombos).ids : [pick(ids)]; if (combo) tally.combo++;
        const start = Math.floor(rnd() * Math.max(1, S - 2)), len = 1 + Math.floor(rnd() * Math.min(10, S)), n = 1 + Math.floor(rnd() * 14);
        const D = { name: "Test party", n, date: pick(dates), tables, start, len };
        if (rnd() < P.move && live.size) { const q = pick([...live.values()]); Object.assign(D, { rid: q.rid, name: q.name }); tally.move++; } else tally.book++;
        if (commit(D)) tally.accepted++;
      }
      if (k % P.every === 0) snapshots.push([...fold(LOG.length).values()]);
    }
    snapshots.push([...fold(LOG.length).values()]);
    /* the prefixes of the log that history replay shows */
    const prefixes = []; for (let k = 0; k <= LOG.length; k += P.prefixStep) prefixes.push([...fold(k).values()]);
    LOG = []; save();
    return { tally, snapshots, prefixes, events: 0 };
  }, { N: RANDOM_BOOKINGS, seed: RANDOM_SEED, combos, P: LAW_MIX });
  /* the measures, computed here */
  const comboKey = l => [...l].sort().join("+"), listed = new Map(combos.map(c => [comboKey(c.ids), c]));
  const most = p => p.tables.length === 1 ? (seats[p.tables[0]][2] ?? seats[p.tables[0]][0] + seats[p.tables[0]][1])
    : (listed.get(comboKey(p.tables))?.max ?? p.tables.reduce((s, id) => s + seats[id][0] + seats[id][1], 0));
  const f = []; let maxO = 0, states = 0;
  for (const state of [...res.snapshots, ...res.prefixes]) {
    states++;
    const O = new Map();
    for (const p of state) for (const id of p.tables) for (let s = p.start; s < p.start + p.len; s++) { const k = `${p.date} ${id} ${s}`; O.set(k, (O.get(k) ?? 0) + 1); }
    const m = Math.max(0, ...O.values()); maxO = Math.max(maxO, m);
    if (m > 1) f.push({ key: "max O", msg: `a table is double-booked in a stored state: max of O = ${m}` });
    for (const p of state) {
      if (p.tables.some(id => seats[id][0] === null)) f.push({ key: `unknown seats ${p.tables}`, msg: `a party at ${p.tables.join("+")}, which has no seat count` });
      if (p.tables.length > 1 && !listed.has(comboKey(p.tables))) f.push({ key: `not listed ${comboKey(p.tables)}`, msg: `a party at ${p.tables.join("+")}, not a listed combination` });
      if (p.n > most(p)) f.push({ key: `too big ${p.tables}`, msg: `a party of ${p.n} at ${p.tables.join("+")}, which takes ${most(p)}` });
      if (p.start < 0 || p.start + p.len > slots) f.push({ key: "hours", msg: `a party outside opening hours: slots ${p.start} to ${p.start + p.len}` });
    }
  }
  const t = res.tally;
  record("law-random", `${RANDOM_BOOKINGS} random steps through the page (${t.book} books, ${t.move} moves, ${t.combo} on listed combinations, ${t.cancel} cancels, ${t.undo} undos; ${t.accepted} accepted): in ${states} stored states, O counted here has max ${maxO}; every party fits c + e or its combination, from venue.json`,
    [...new Map(f.map(x => [x.key, x])).values()]);

  /* a party of c + e at a free table with extra chairs is accepted */
  const refused = await page.evaluate(({ seats, len }) => {
    const out = [];
    for (const id of T.map(t => t.id)) { const s = seats[id]; if (!s || s[0] === null || !s[1]) continue;
      LOG = []; save(); if (!commit({ name: "Test party", n: s[0] + s[1], date: today(), tables: [id], start: 0, len })) out.push(`${id} (${s[0]}+${s[1]}) for ${s[0] + s[1]}`); }
    LOG = []; save(); return out; }, { seats, len: Math.min(LAW_STAY, slots) });
  record("law-extra-chairs", "a party of c+e at a free table with extra chairs is accepted", refused.map(x => ({ key: `refused ${x.split(" ")[0]}`, msg: `refused ${x}` })));
  await ctx.close();
}
await browser.close();
report();

function report() {
  let known = []; try { known = readJSON(join(ROOT, "checks/known-failures.json")).failures.filter(k => !k.venue || k.venue === venue.id); } catch { }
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
