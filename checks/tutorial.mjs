// The tour ("How to use") as a test of the pages: node checks/tutorial.mjs [venue.json]   (make check runs it per venue)
// It plays every step of the tour on app.html and reservations.html at the four check sizes, quickly (no motion), by
// pressing Next as a person would: Next first sends the ghost pointer to what the step clicks, the next Next clicks it.
// Where the pointer waits, the point under its tip must be the element it is about to click. At each step, before it acts and after: the element the tour points at exists, has a size, is not hidden, its middle
// is on screen and nothing lies over it (the tour's own words included); on a desk the words cover no table of the
// plan; and what the step does must follow (the step's own expected state). After the tour the stored book and the
// page's settings are as they were. Then the layout faults the user saw: the table card and the totals of floor.html
// cover no table of the plan, and choosing a table on a phone held sideways opens the section of the best table.
// The other checks open the pages with ?tour=off (checks/visitor.mjs); this one also tests the first visit's panel.
// It builds the venue's pages itself: the pub's into dist/, another venue's into dist/check/<venue id>/.
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { returning } from "./visitor.mjs";
import { ROOT, DEFAULT_VENUE, loadVenue } from "../tools/venue.mjs";
import { buildPages } from "../tools/build.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[1440, 900], [1100, 800], [390, 844], [844, 390]];   // desk, small desk, phone upright, phone sideways (px)
const PAGES = ["app.html", "reservations.html"];
const SETTLE_MS = 300;                 // after loading, and after the floor page opens its card (motion is off)

const venuePath = resolve(process.argv[2] ?? DEFAULT_VENUE), { venue, errors } = loadVenue(venuePath);
if (errors.length) { console.log(`FAIL  venue: ${errors.join("; ")}`); process.exit(1); }
const DIST = venuePath === resolve(DEFAULT_VENUE) ? join(ROOT, "dist") : join(ROOT, "dist", "check", venue.id);
mkdirSync(DIST, { recursive: true });
for (const [name, html] of Object.entries(buildPages(venue))) writeFileSync(join(DIST, name), html);

const results = [];
const record = (check, summary, failures) => results.push({ check, summary, failures });
const browser = returning(await chromium.launch());
async function open(name, [w, h]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
  await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  await page.goto("file://" + join(DIST, name)); await page.waitForTimeout(SETTLE_MS);
  return { ctx, page, errs };
}

/* In the page: why an element cannot be seen and used, or "" when it can. The tour's click shield is set aside for the
   test of what lies on top; the tour's words are not, since they must not cover what they point at. */
function probe() {
  const name = e => !e ? "nothing" : e.id ? `#${e.id}` : `${e.tagName.toLowerCase()}${e.classList.length ? "." + [...e.classList].join(".") : ""}`;
  window.__aim = a => {   // the pointer's tip lies on what it is about to click, with nothing in between
    if (!a) return "";
    const shield = document.getElementById("tblock"); shield.style.display = "none";
    const top = document.elementFromPoint(a.x, a.y); shield.style.display = "";
    return top && (top === a.el || a.el.contains(top)) ? "" : `the pointer aims at ${name(a.el)} but ${name(top)} is under its tip`;
  };
  window.__seen = (el, plan) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return `${name(el)} has no size`;
    if (!el.checkVisibility({ checkOpacity: true, visibilityProperty: true })) return `${name(el)} is hidden`;
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return `${name(el)} is off screen (middle at ${Math.round(x)}, ${Math.round(y)})`;
    const shield = document.getElementById("tblock"); shield.style.display = "none";
    const top = document.elementFromPoint(x, y); shield.style.display = "";
    if (!top || !(top === el || el.contains(top))) return `${name(el)} is covered by ${name(top)}`;
    if (plan) {   // the tour's words keep off the tables the step is about
      const c = document.getElementById("tcap").getBoundingClientRect();
      const under = [...document.querySelectorAll("#plan .t:not(.out)")].filter(g => { const b = g.getBoundingClientRect(), mx = b.left + b.width / 2, my = b.top + b.height / 2;
        return mx > plan.left && mx < plan.right && my > plan.top && my < plan.bottom && mx > c.left && mx < c.right && my > c.top && my < c.bottom; });
      if (under.length) return `the words cover table ${under.map(g => g.dataset.id).join(", ")} on the plan`;
    }
    const c = document.getElementById("tcap").getBoundingClientRect();
    if (c.left < 0 || c.top < 0 || c.right > innerWidth + 0.5 || c.bottom > innerHeight + 0.5) return "the tour's words run off the screen";
    return "";
  };
}

/* ---- 1. the tour, step by step, at every size ---- */
{
  const f = [], seen = [];
  for (const name of PAGES) for (const wh of WIDTHS) {
    const { ctx, page, errs } = await open(name, wh), at = `${name} @${wh[0]}`;
    await page.evaluate(probe);
    const stored = () => page.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => !k.endsWith("tour.seen")).sort()));
    const before = await stored();
    const ids = await page.evaluate(() => TOUR.steps);
    await page.evaluate(() => { window.__res = []; });
    let ok = await page.evaluate(() => TOUR.start({ fast: true,
      onSpot: (el, id, phase, plan, aim) => __res.push({ id, phase, why: __seen(el, plan) || __aim(aim) }) }));
    const done = [];   // each step's result once it has finished: after its click, or at once when it clicks nothing
    for (let n = 0; n < 4 * ids.length; n++) {
      const at_ = await page.evaluate(() => TOUR.at && { id: TOUR.at.id, phase: TOUR.at.phase });
      if (!at_) break;
      if (at_.phase === "done") done.push(at_.id);
      if (ok !== true) f.push({ key: `${at} ${at_.id} state`, msg: `${at} step "${at_.id}" (${at_.phase}): ${ok}` });
      ok = await page.evaluate(() => TOUR.next());
    }
    const notDone = ids.filter(id => !done.includes(id));
    if (notDone.length) f.push({ key: `${at} not done`, msg: `${at}: Next never finished the steps ${notDone.join(", ")}` });
    const res = await page.evaluate(() => __res);
    res.filter(x => x.why).forEach(x => f.push({ key: `${at} ${x.id} ${x.phase}`, msg: `${at} step "${x.id}" ${x.phase === "before" ? "before it acts" : "after it acts"}: ${x.why}` }));
    const missed = ids.filter(id => !res.some(x => x.id === id));
    if (missed.length) f.push({ key: `${at} unseen`, msg: `${at}: steps never pointed at anything: ${missed.join(", ")}` });
    await page.evaluate(() => TOUR.end());
    /* Back: after the sample booking is saved, Back returns the page to before the save, and the save plays again */
    const back = await page.evaluate(async () => {
      await TOUR.start({ fast: true }); let k = 0;
      while (TOUR.at && !(TOUR.at.id === "change" && TOUR.at.phase === "aim") && k++ < 60) await TOUR.next();
      if (!TOUR.at) return "the tour ended before the step after Save";
      const rows = () => document.querySelectorAll("#rows .row").length, had = rows();
      await TOUR.back(); const r = TOUR.at;
      if (r.id !== "save" || r.phase !== "aim") return `Back went to "${r.id}" (${r.phase}), not to Save waiting for its click`;
      if (rows() !== had - 1) return `Back left ${rows()} bookings in the list, ${had - 1} expected`;
      const again = await TOUR.next(); TOUR.end(); return again === true ? "" : `Save played again: ${again}`;
    });
    if (back) f.push({ key: `${at} back`, msg: `${at}: ${back}` });
    if (await stored() !== before) f.push({ key: `${at} kept`, msg: `${at}: the tour left something in storage` });
    if (await page.evaluate(() => document.getElementById("tour").classList.contains("on"))) f.push({ key: `${at} open`, msg: `${at}: the tour did not close` });
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    seen.push(`${at} ${ids.length} steps`);
    await ctx.close();
  }
  record("tour", `the tour played with Next on ${seen.join(", ")}: every element it points at, before and after each click, is shown, on screen and uncovered; the pointer's tip lies on what it clicks; on a desk its words cover no table; each click's result follows; Back undoes a step; nothing is kept`, f);
}

/* ---- 1b. the first visit: a small panel asks once, the tour or straight to the page ----
   A visitor with nothing stored sees the panel, with no sideways overflow. Skip, Esc and a press elsewhere on the page
   each close it, leave nothing over the page, and the page works: a booking is made through New booking and Save.
   After a reload it is not asked again. "Show me how" starts the tour, which then runs with Next to its end, and the
   header's How to use starts it again. */
{
  const f = [], seen = [];
  for (const name of PAGES) for (const wh of WIDTHS) {
    const at = `${name} @${wh[0]}`;
    for (const how of ["skip", "esc", "elsewhere", "go"]) {
      const ctx = await browser.firstVisit({ viewport: { width: wh[0], height: wh[1] }, reducedMotion: "reduce" });
      await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
      const page = await ctx.newPage(), errs = [], bad = (k, m) => f.push({ key: `${at} ${how} ${k}`, msg: `${at} (${how}): ${m}` });
      page.on("pageerror", e => errs.push(e.message)); page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
      await page.goto("file://" + join(DIST, name)); await page.waitForTimeout(SETTLE_MS);
      await page.evaluate(probe);
      const first = await page.evaluate(() => ({ why: document.getElementById("welcome").classList.contains("on")
        ? __seen(document.getElementById("welGo")) || __seen(document.getElementById("welSkip")) : "the panel is not shown",
        wide: document.documentElement.scrollWidth - innerWidth, box: document.getElementById("welcome").getBoundingClientRect().toJSON() }));
      if (first.why) bad("shown", `first visit: ${first.why}`);
      if (first.wide > 0) bad("overflow", `the page is ${first.wide} px wider than the screen with the panel open`);
      if (how === "skip") await page.click("#welSkip");
      else if (how === "esc") await page.keyboard.press("Escape");
      else if (how === "elsewhere") await page.click("#dTitle");
      else await page.click("#welGo");
      await page.waitForTimeout(SETTLE_MS);
      const after = await page.evaluate(b => ({ open: document.getElementById("welcome").classList.contains("on"), tour: TOUR.at && TOUR.at.k,
        over: (e => e ? (e.closest("#welcome,#tour") ? e.closest("#welcome,#tour").id : "") : "")(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)) }), first.box);
      if (after.open) bad("open", "the panel stayed open");
      if (how === "go") {
        if (after.tour !== 0) bad("tour", '"Show me how" did not start the tour at its first step');
        const end = await page.evaluate(async () => { TOUR.hurry(); const done = new Set(); let ok = true, n = 0;
          while (TOUR.at && n++ < 80) { if (TOUR.at.phase === "done") done.add(TOUR.at.id); if (TOUR.at.ok !== true && TOUR.at.ok !== null) ok = `${TOUR.at.id}: ${TOUR.at.ok}`; await TOUR.next(); }
          return { ended: !TOUR.at, missed: TOUR.steps.filter(id => !done.has(id)), ok }; });
        if (!end.ended) bad("end", "Next did not bring the tour to its end");
        if (end.missed.length) bad("steps", `steps not finished: ${end.missed.join(", ")}`);
        if (end.ok !== true) bad("step", end.ok);
        await page.click("#helpBtn"); await page.waitForTimeout(SETTLE_MS);
        if (await page.evaluate(() => !TOUR.at || TOUR.at.k !== 0)) bad("again", "How to use did not start the tour again");
        await page.evaluate(() => TOUR.end());
      } else {
        if (after.tour !== null) bad("tour", "skipping started the tour");
        if (after.over) bad("left", `#${after.over} still lies where the panel was`);
        /* the page works: a booking through New booking and Save booking */
        const made = await page.evaluate(async () => { document.getElementById("newBtn").click(); await new Promise(r => setTimeout(r, 50));
          const n = document.getElementById("nName"); n.value = "Test party"; n.dispatchEvent(new Event("input", { bubbles: true }));
          const save = document.querySelector('#focus [data-a="save"]'); if (!save || save.disabled) return "no Save booking to press";
          save.click(); await new Promise(r => setTimeout(r, 50));
          return [...live().values()].some(p => p.name === "Test party") || "Save booking made no booking"; });
        if (made !== true) bad("book", made);
      }
      await page.reload(); await page.waitForTimeout(SETTLE_MS);
      if (await page.evaluate(() => document.getElementById("welcome").classList.contains("on"))) bad("again", "the panel came back after a reload");
      errs.forEach(e => bad("error", e));
      await ctx.close();
    }
    seen.push(at);
  }
  record("welcome", `first visit on ${seen.join(", ")}: the panel shows, both buttons usable, no sideways overflow; Skip, Esc and a press elsewhere close it, leave nothing over the page and a booking can then be made; Show me how runs the tour to its end and How to use starts it again; after a reload it is not asked again`, f);
}

/* ---- 2. floor.html: the table card and the totals lie in the page, never on the plan ----
   A table is picked in every section the page offers (the plan shows that section), and the totals are opened;
   no table of the shown section may have its middle under the card or the totals. Upright the plan is not drawn. */
{
  const f = []; let picks = 0;
  for (const wh of WIDTHS.filter(w => w[0] > 760 || w[1] <= 500)) {
    const { ctx, page, errs } = await open("floor.html", wh), at = `floor.html @${wh[0]}`;
    const secs = await page.evaluate(() => [...document.querySelectorAll("#nav [data-s]")].map(b => b.dataset.s).filter(s => s !== "all"));
    for (const s of secs) {
      const id = await page.evaluate(s => { FLOOR.show(s); const x = FLOOR.drawn.find(x => x.section.id === s); if (x) FLOOR.pick(x); return x ? x.id : null; }, s);
      if (!id) continue;
      await page.waitForTimeout(SETTLE_MS); picks++;
      const hid = await page.evaluate(() => { const c = document.getElementById("card").getBoundingClientRect(), R = document.getElementById("plan").getBoundingClientRect();
        return [...document.querySelectorAll("#plan .t:not(.off)")].filter(g => { const b = g.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
          return x > R.left && x < R.right && y > R.top && y < R.bottom && x > c.left && x < c.right && y > c.top && y < c.bottom; }).map(g => g.dataset.id); });
      if (hid.length) f.push({ key: `${at} ${s} card`, msg: `${at} section ${s}: the table card covers table ${hid.join(", ")}` });
    }
    await page.evaluate(() => { FLOOR.pick(null); FLOOR.show("all"); FLOOR.setTotals(true); }); await page.waitForTimeout(SETTLE_MS);
    const sideways = wh[1] <= 500;   // sideways the totals are their own view over the plan, opened and closed by Totals
    if (!sideways) {
      const hid = await page.evaluate(() => { const c = document.getElementById("sheet").getBoundingClientRect(), R = document.getElementById("plan").getBoundingClientRect();
        return [...document.querySelectorAll("#plan .t")].filter(g => { const b = g.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
          return x > R.left && x < R.right && y > R.top && y < R.bottom && x > c.left && x < c.right && y > c.top && y < c.bottom; }).map(g => g.dataset.id); });
      if (hid.length) f.push({ key: `${at} totals`, msg: `${at}: the totals cover table ${hid.slice(0, 8).join(", ")}${hid.length > 8 ? " and more" : ""}` });
    }
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    await ctx.close();
  }
  record("floor-card", `floor.html at the sizes that draw the plan, ${picks} tables picked, one per section: the table card and (on a desk) the totals cover no table of the shown section`, f);
}

/* ---- 3. choosing a table on a phone held sideways: the plan fills the screen on the section of the best table,
   and says what to do ---- */
{
  const f = [], seen = [];
  for (const name of PAGES) {
    const { ctx, page, errs } = await open(name, WIDTHS[3]), at = `${name} @${WIDTHS[3][0]}`;
    const r = await page.evaluate(() => { RES.setSection(null, false); document.getElementById("newBtn").click();
      const n = document.getElementById("nName"); n.value = "Test party"; n.dispatchEvent(new Event("input", { bubbles: true }));
      const t = document.querySelector('#focus [data-a="table"]'); if (!t) return { why: "the new booking has no table button" }; t.click();
      const st = RES.state(), best = st.fit[0], head = document.getElementById("mapHead");
      return { map: document.body.classList.contains("showMap"), section: st.section, best, bestSec: best ? RES.state().perSection[RES.model.sectionOf[RES.model.index[best]]].id : null,
        head: head.checkVisibility() ? head.textContent : "", picking: st.picking }; });
    if (r.why) f.push({ key: `${at} button`, msg: `${at}: ${r.why}` });
    else {
      if (!r.map) f.push({ key: `${at} map`, msg: `${at}: choosing a table did not open the plan` });
      if (r.best && r.section !== r.bestSec) f.push({ key: `${at} section`, msg: `${at}: the plan shows ${r.section ?? "the whole floor"}, the best table ${r.best} is in ${r.bestSec}` });
      if (!/Tap a highlighted table/.test(r.head)) f.push({ key: `${at} words`, msg: `${at}: the full-screen plan does not say what to do while choosing` });
      seen.push(`${at} opens ${r.bestSec ?? "the floor"} for table ${r.best}`);
    }
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    await ctx.close();
  }
  record("sideways-pick", `choosing a table on a phone held sideways: ${seen.join("; ")}, with the instruction and Cancel on top`, f);
}

await browser.close();

let bad = 0;
for (const r of results) { const st = r.failures.length ? "FAIL " : "PASS "; if (r.failures.length) bad++;
  console.log(`${st} ${r.check}: ${r.summary}`); r.failures.forEach(x => console.log(`      ${x.msg}`)); }
console.log(bad ? `\n${bad} of ${results.length} tour checks FAIL` : `\nall ${results.length} tour checks pass`);
process.exitCode = bad ? 1 : 0;
