// The front page (index.html) as a visitor meets it: node checks/home.mjs [venue.json]   (make check runs it per venue)
// checks/run.mjs already covers it for console errors, sideways overflow, cut-off controls and network requests.
//  home-links: every link leads somewhere: a page of the build, a place on a page, or a file of this repository.
//  home-plan: at the clock's times the plan shows as taken exactly the tables that the sample bookings hold, computed
//    here from the bookings; the counts in words agree; on a phone every table number shown is at least READABLE_PX.
//  home-law: in the sample evening no table is held twice and every party fits its chairs and extra chairs.
//  home-story: scrolling to each step brings up that step, and the plan and the slip show what the step says.
//  home-totals: the table of totals equals the venue file, and its sections add up to the last row.
//  home-scroll: the mouse wheel reaches the end of the page, and nothing inside the page has a scroll of its own.
//  home-still: with reduced motion nothing moves; the page stores nothing in the browser.
// It builds the venue's pages itself: the pub's into dist/, another venue's into dist/check/<venue id>/.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { ROOT, DEFAULT_VENUE, loadVenue, totals, sectionTotals } from "../tools/venue.mjs";
import { buildPages, REPO } from "../tools/build.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];   // phone upright, phone sideways, small desk, desk (px)
const READABLE_PX = 17;                // smallest table number on a phone, as in checks/run.mjs
const WAIT_MS = 5000;                  // longest wait for the page to show what is expected
const WHEEL_PX = 1500;                 // one turn of the wheel
const EDGE = 0.5;                      // px a table may touch the edge of the plan

const venuePath = resolve(process.argv[2] ?? DEFAULT_VENUE), { venue, errors } = loadVenue(venuePath);
if (errors.length) { console.log(`FAIL  venue: ${errors.join("; ")}`); process.exit(1); }
const DIST = venuePath === resolve(DEFAULT_VENUE) ? join(ROOT, "dist") : join(ROOT, "dist", "check", venue.id);
const PAGES = buildPages(venue); mkdirSync(DIST, { recursive: true });
for (const [name, html] of Object.entries(PAGES)) writeFileSync(join(DIST, name), html);

const results = [];
const record = (check, summary, failures) => results.push({ check, summary, failures });
const browser = await chromium.launch();
async function open([w, h], reducedMotion = "reduce") {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion }), page = await ctx.newPage();
  await page.goto("file://" + join(DIST, "index.html")); await page.waitForFunction(() => window.HOME);
  return { ctx, page };
}
const seats = Object.fromEntries(venue.tables.map(t => [t.id, t]));

/* ---- links ---- */
{
  const f = [], { ctx, page } = await open(WIDTHS[3]);
  const hrefs = await page.$$eval("a", l => l.map(a => a.getAttribute("href")));
  for (const h of new Set(hrefs)) {
    if (h?.startsWith(REPO + "/")) { if (!existsSync(join(ROOT, h.slice(REPO.length + 1)))) f.push(`${h}: no such file in the repository`); continue; }
    if (!h || /^[a-z]+:/i.test(h)) { f.push(`${h}: a link to somewhere this check does not know`); continue; }
    const [, file, , id] = h.match(/^([^?#]*)(\?[^#]*)?(?:#(.*))?$/), html = file ? PAGES[file] : PAGES["index.html"];
    if (!html) f.push(`${h}: no page ${file} in the build`); else if (id && !html.includes(`id="${id}"`)) f.push(`${h}: nothing has the id ${id}`);
  }
  for (const want of ["app.html", "floor.html", "app.html?tour=reset", `${REPO}/docs/guide.md`]) if (!hrefs.includes(want)) f.push(`no link to ${want}`);
  record("home-links", `${new Set(hrefs).size} different links lead to a page of the build, a place on it, or a file of the repository`, f);
  await ctx.close();
}

/* ---- the plan, the law and the story, at every size ---- */
{
  const plan = [], law = [], story = [], sizes = []; let times = 0, parties = 0, steps = 0;
  await Promise.all(WIDTHS.map(async wh => {
    const { ctx, page } = await open(wh), at = `@${wh[0]}`, phone = wh[0] <= 760 || wh[1] <= 500;
    const H = await page.evaluate(() => ({ live: [...HOME.LIVE.values()], S: HOME.M.S, call: HOME.STORY, next: HOME.EVE.next, n: HOME.STEPS.length, id: HOME.STORY.tables[0] }));
    parties = H.live.length; steps = H.n;
    for (const p of H.live) {
      const most = p.tables.length === 1 ? Math.min(seats[p.tables[0]].maxGuests ?? Infinity, seats[p.tables[0]].chairs + (seats[p.tables[0]].extraChairs ?? 0))
        : venue.combinations.find(c => [...c.tables].sort().join() === [...p.tables].sort().join())?.maxGuests ?? p.tables.reduce((s, id) => s + seats[id].chairs + (seats[id].extraChairs ?? 0), 0);
      if (p.n > most) law.push(`${at}: ${p.n} guests at ${p.tables.join("+")}, which takes ${most}`);
      if (p.start < 0 || p.start + p.len > H.S) law.push(`${at}: ${p.name} is outside opening hours`);
      for (const q of H.live) if (q !== p && q.tables.some(id => p.tables.includes(id)) && q.start < p.start + p.len && p.start < q.start + q.len) law.push(`${at}: ${p.tables.join("+")} is held twice`);
    }
    for (const s of [0, H.call.start - 2, H.call.start, H.call.start + H.call.len, H.S - 1]) {
      times++;
      const shown = await page.evaluate(s => { HOME.setTime(s); return { busy: [...document.querySelectorAll("#hero .t.busy")].map(g => g.dataset.id).sort().join(), here: document.getElementById("here").textContent }; }, s);
      const now = H.live.filter(p => p.start <= s && s < p.start + p.len), want = now.flatMap(p => p.tables).sort().join(), guests = now.reduce((a, p) => a + p.n, 0);
      if (shown.busy !== want) plan.push(`${at} slot ${s}: the plan shows ${shown.busy || "none"} as taken, the bookings hold ${want || "none"}`);
      if (!shown.here.startsWith(`${guests} guest`)) plan.push(`${at} slot ${s}: "${shown.here}", but ${guests} guests are present`);
    }
    if (await page.evaluate(id => { const g = [...document.querySelectorAll("#hero .t")].find(g => !g.classList.contains("away")); g.dispatchEvent(new MouseEvent("click", { bubbles: true })); return !g.classList.contains("sel") || !document.getElementById("who").textContent.includes(`Table ${g.dataset.id}`); }))
      plan.push(`${at}: a tap on a table does not select and name it`);
    /* the number sizes, and no table cut at the edge */
    for (const id of ["hero", "act"]) {
      const t = await page.evaluate(({ id, E }) => { const svg = document.getElementById(id), k = svg.getScreenCTM().a, R = svg.getBoundingClientRect();
        return [...svg.querySelectorAll(".t:not(.away)")].map(g => { const b = g.querySelector(".top").getBoundingClientRect();
          return { id: g.dataset.id, px: +g.querySelector(".num").getAttribute("font-size") * k, small: g.classList.contains("stool"), cut: b.left < R.left - E || b.right > R.right + E || b.top < R.top - E || b.bottom > R.bottom + E }; }); }, { id, E: EDGE });
      const rect = t.filter(x => !x.small && seats[x.id].kind !== "stool"), min = Math.min(...rect.map(x => x.px));
      sizes.push(`${id} ${at} ${min.toFixed(1)}`); if (!t.length) plan.push(`${at} ${id}: no table shown`);
      if (phone && min < READABLE_PX) plan.push(`${at} ${id}: a table number is ${min.toFixed(1)} px, under ${READABLE_PX}`);
      t.filter(x => x.cut).forEach(x => plan.push(`${at} ${id}: table ${x.id} is cut at the edge`));
    }
    /* each step, reached by scrolling */
    for (let k = 0; k < H.n; k++) {
      await page.evaluate(k => { const r = document.querySelectorAll("#steps li")[k].getBoundingClientRect(), top = innerWidth <= 760 ? document.querySelector(".stage").offsetHeight : 0;
        scrollTo({ top: scrollY + (r.top + r.bottom) / 2 - (innerHeight + top) / 2, behavior: "instant" }); }, k);
      const came = await page.waitForFunction(k => HOME.step === k, k, { timeout: WAIT_MS }).then(() => true, () => false);
      if (!came) { story.push(`${at}: scrolling to step ${k + 1} does not bring it up`); continue; }
      const st = await page.evaluate(id => { const g = document.querySelector(`#act .t[data-id="${id}"]`), P = HOME.ACT.byId[id], R = document.querySelector(".stage").getBoundingClientRect(), S = document.getElementById("act").getBoundingClientRect(), b = g.getBoundingClientRect(),
          words = document.querySelector("#steps li.now p").getBoundingClientRect();
        return { busy: g.classList.contains("busy"), fit: g.classList.contains("fit"), sel: g.classList.contains("sel"), used: P.chairEls.filter(c => c.classList.contains("used")).length,
          slip: Object.fromEntries([...document.querySelectorAll(".slip dd")].map(d => [d.dataset.f, d.textContent])),
          stage: R.top >= -1 && R.bottom <= innerHeight + 1, table: b.left >= S.left && b.right <= S.right && b.top >= S.top && b.bottom <= S.bottom,
          read: words.top >= 0 && words.bottom <= innerHeight && (words.right <= R.left || words.top >= R.bottom) }; }, H.id);
      const p = k >= 4 ? H.next : H.call, want = { busy: k >= 3, fit: k === 1, sel: k === 2 || k === 5, used: k >= 3 ? p.n : 0 };
      Object.entries(want).forEach(([key, v]) => { if (st[key] !== v) story.push(`${at} step ${k + 1}: table ${H.id} ${key} is ${st[key]}, expected ${v}`); });
      if (st.slip.n !== String(p.n) || (k >= 2) !== (st.slip.table === H.id)) story.push(`${at} step ${k + 1}: the slip reads ${JSON.stringify(st.slip)}`);
      if (!st.stage) story.push(`${at} step ${k + 1}: the plan and its slip are not wholly on screen`);
      if (!st.table) story.push(`${at} step ${k + 1}: table ${H.id} is not wholly in the plan`);
      if (!st.read) story.push(`${at} step ${k + 1}: the words are off screen or under the plan`);
    }
    await ctx.close();
  }));
  record("home-plan", `the opening plan at ${times} times equals the sample bookings; no table cut at the edge; smallest number of a table (px): ${sizes.join(", ")}`, plan);
  record("home-law", `${parties} sample bookings: no table held twice, every party fits, all inside opening hours`, [...new Set(law)]);
  record("home-story", `${steps} steps at ${WIDTHS.length} sizes, reached by scrolling: the table, its filled chairs and the slip show what the step says, and nothing lies over the words`, story);
}

/* ---- totals ---- */
{
  const f = [], { ctx, page } = await open(WIDTHS[3]);
  const rows = await page.$$eval("#sums tbody tr", l => l.map(r => [...r.cells].map(c => c.textContent)));
  const want = [...sectionTotals(venue), { name: "Whole house", ...totals(venue) }].map(t => [t.name, t.tables, t.chairs, t.extra, t.maxGuests].map(String));
  want.forEach((w, i) => { if (rows[i]?.slice(0, 5).join() !== w.join()) f.push(`row ${i + 1} reads ${rows[i]?.slice(0, 5).join(", ")}, the venue file gives ${w.join(", ")}`); });
  for (let k = 1; k < 6; k++) { const s = rows.slice(0, -1).reduce((a, r) => a + +r[k], 0); if (s !== +rows.at(-1)[k]) f.push(`column ${k + 1}: the sections sum to ${s}, the last row says ${rows.at(-1)[k]}`); }
  record("home-totals", `${rows.length} rows equal the venue file, and the sections add up to the whole house in every column`, f);
  /* the example entry: the drawing follows it */
  const one = await page.evaluate(() => { const n = () => document.querySelectorAll("#one .chair").length, out = [], b = s => document.querySelector(`#set ${s}`);
    const c0 = n(); b('[data-k="chairs"][data-d="1"]').click(); if (n() !== c0 + 1) out.push(`one chair more draws ${n()} chairs, not ${c0 + 1}`);
    b('[data-kind="round"]').click(); if (!document.querySelector("#one circle.top")) out.push("Round does not draw a round table"); if (!document.getElementById("entry").textContent.includes('"round"')) out.push("the entry does not say round"); return out; });
  record("home-entry", "changing the example entry draws the table again from it", one);
  await ctx.close();
}

/* ---- the wheel, and with motion on: the evening plays and stops at the story's time ---- */
{
  const f = [], seen = [];
  for (const wh of WIDTHS.slice(2)) {
    const { ctx, page } = await open(wh, "no-preference"); await page.mouse.move(wh[0] * 0.7, wh[1] * 0.6);
    const own = await page.evaluate(() => [...document.querySelectorAll("body *")].filter(e => /auto|scroll/.test(getComputedStyle(e).overflowY + getComputedStyle(e).overflowX)).map(e => e.id || e.className || e.tagName));
    own.forEach(e => f.push(`@${wh[0]}: ${e} has a scroll of its own`));
    const end = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (let k = 0; k * WHEEL_PX <= end; k++) { const y = await page.evaluate(() => scrollY); await page.mouse.wheel(0, WHEEL_PX); await page.waitForFunction(y => scrollY > y, y, { timeout: WAIT_MS }).catch(() => {}); }
    const there = await page.waitForFunction(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 2, null, { timeout: WAIT_MS }).then(() => true, () => false);
    if (!there) f.push(`@${wh[0]}: the wheel does not reach the end of the page`); seen.push(`${end} px at ${wh[0]}`);
    const played = await page.waitForFunction(() => HOME.now === HOME.STORY.start && document.getElementById("play").textContent === "Play", null, { timeout: 4 * WAIT_MS }).then(() => true, () => false);
    if (!played) f.push(`@${wh[0]}: the evening does not play to its end and stop`);
    await ctx.close();
  }
  record("home-scroll", `the wheel over the plan moves the page to its end (${seen.join(", ")}); nothing in it scrolls by itself; the evening plays once and stops`, f);
}
{
  const f = [], { ctx, page } = await open(WIDTHS[3]);
  const r = await page.evaluate(async () => { const n0 = HOME.now, v = () => document.getElementById("act").getAttribute("viewBox"); HOME.setStep(3); const v0 = v(), moving = document.getAnimations().length;
    await new Promise(d => setTimeout(d, 400)); return { clock: HOME.now === n0, camera: v() === v0, moving, stored: localStorage.length + sessionStorage.length }; });
  if (!r.clock) f.push("the clock runs with reduced motion"); if (!r.camera) f.push("the camera flies with reduced motion"); if (r.moving) f.push(`${r.moving} animations run with reduced motion`);
  if (r.stored) f.push(`the page stored ${r.stored} items in the browser`);
  record("home-still", "with reduced motion the clock, the camera and every transition stand still; the page stores nothing", f);
  await ctx.close();
}
await browser.close();
let bad = 0;
for (const r of results) { console.log(`${r.failures.length ? "FAIL " : "PASS "} ${r.check}: ${r.summary}`); r.failures.forEach(m => console.log(`      ${m}`)); if (r.failures.length) bad++; }
console.log(bad ? `\n${venue.name}: ${bad} of ${results.length} front page checks FAIL` : `\n${venue.name}: all ${results.length} front page checks pass`);
process.exitCode = bad ? 1 : 0;
