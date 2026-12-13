// Drives reservations.html like a person: every view at every check width, the options, the guest stepper,
// a new booking, a move on the map, undo and history. Reports console errors, sideways overflow, and whether
// the totals on the page add up and equal the engine's sums over O.
// Usage: node checks/reservations.mjs   (make check runs it after checks/run.mjs; the pages must be built)
import { join } from "node:path";
import { chromium } from "playwright";
import { ROOT } from "../tools/venue.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];
const VIEWS = ["list", "floor", "timeline", "board", "tables", "week", "history"];
const SETTLE_MS = 120;                 // after a click; motion is switched off for the run
const OVERFLOW_TOLERANCE_PX = 1;
const PAGE = "file://" + join(ROOT, "dist", "reservations.html");
const APP_PAGE = "file://" + join(ROOT, "dist", "app.html");
const APP_READY_MS = 8000;             // longest wait for both frames of app.html to load
const APP_SLOT_STEP = 2;               // app.html is checked at every second slot

const results = [];
const record = (check, summary, failures) => results.push({ check, summary, failures });
const browser = await chromium.launch();

async function open([w, h], url = PAGE) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
  await page.goto(url); await page.waitForTimeout(SETTLE_MS);
  return { ctx, page, errs };
}
const overflow = page => page.evaluate(t => { const d = document.documentElement; return d.scrollWidth - d.clientWidth > t ? d.scrollWidth : 0; }, OVERFLOW_TOLERANCE_PX);

/* ---- 1. every view, every width, every option: no errors, no sideways overflow ---- */
{
  const f = []; let steps = 0;
  for (const wh of WIDTHS) {
    const { ctx, page, errs } = await open(wh), at = `@${wh[0]}`;
    for (const v of VIEWS) {
      await page.click(`#views [data-v="${v}"]`); await page.waitForTimeout(SETTLE_MS); steps++;
      const o = await overflow(page); if (o) f.push({ key: `${v} ${at} overflow`, msg: `${v} ${at}: page ${o} px wide` });
    }
    await page.click('#views [data-v="tables"]');
    for (const k of ["chairs", "extra", "counts"]) { await page.click(`#show [data-show="${k}"]`); await page.click(`#show [data-show="${k}"]`); steps += 2; }
    const secs = await page.$$eval("#secSel option", os => os.map(o => o.value));
    for (const s of secs) { await page.selectOption("#secSel", s); await page.waitForTimeout(SETTLE_MS); steps++;
      const o = await overflow(page); if (o) f.push({ key: `section ${s} ${at} overflow`, msg: `section ${s} ${at}: page ${o} px wide` }); }
    await page.selectOption("#secSel", "");
    await page.click("#totBtn"); await page.click("#tNext"); await page.click("#tPrev"); steps += 3;
    const o = await overflow(page); if (o) f.push({ key: `totals ${at} overflow`, msg: `totals open ${at}: page ${o} px wide` });
    errs.forEach(e => f.push({ key: `${at} error`, msg: `${at}: ${e}` }));
    await ctx.close();
  }
  record("res-views", `reservations.html: ${VIEWS.length} views, the options and every section at ${WIDTHS.map(w => w[0]).join(", ")} px (${steps} steps): no console error, no sideways overflow`, f);
}

/* ---- 2. totals on the page: sections add up to the venue, and equal the engine's sums at every slot ---- */
{
  const { ctx, page, errs } = await open(WIDTHS[3]), f = [];
  const out = await page.evaluate(() => {
    const read = () => { const rows = [...document.querySelectorAll("#totIn tbody tr")].map(r => [...r.cells].map(c => c.textContent));
      const foot = [...document.querySelector("#totIn tfoot tr").cells].map(c => c.textContent); return { rows, foot }; };
    const bad = [], L = live(); let slots = 0;
    for (let s = 0; s < S; s++) {
      document.getElementById("slot").value = s; document.getElementById("slot").dispatchEvent(new Event("input"));
      const { rows, foot } = read(); slots++;
      for (let col = 1; col <= 5; col++) { const sum = rows.reduce((a, r) => a + +r[col], 0); if (sum !== +foot[col]) bad.push(`slot ${s} column ${col}: sections ${sum}, venue ${foot[col]}`); }
      const want = [...L.values()].filter(p => p.date === V.date && p.start <= s && s < p.start + p.len).reduce((a, p) => a + p.n, 0);
      if (+foot[5] !== want) bad.push(`slot ${s}: page shows ${foot[5]} present, bookings hold ${want}`);
    }
    const cap = Engine.capacity(EM).venue, { foot } = read();
    if (+foot[2] !== cap.chairs || +foot[4] !== cap.maxGuests) bad.push(`venue row ${foot.join("|")} differs from the engine ${cap.chairs}/${cap.maxGuests}`);
    return { bad, slots };
  });
  out.bad.forEach(m => f.push({ key: m, msg: m })); errs.forEach(e => f.push({ key: "error", msg: e }));
  record("res-totals", `totals panel at all ${out.slots} slots: sections add up to the venue in every column; guests present = sum of n over the bookings running then`, f);
  await ctx.close();
}

/* ---- 3. a session: new booking with extra chairs, stepper limits, move on the map, undo, history ---- */
{
  const { ctx, page, errs } = await open(WIDTHS[3]), f = [];
  const fail = (key, msg) => f.push({ key, msg });
  await page.evaluate(() => { LOG = []; save(); V.s0 = 30; render(); });
  // a new booking for 3 at table 500 (2 + 1): the law accepts it, with one extra chair
  await page.evaluate(() => { const i = idx["500"]; plan.tEl; }).catch(() => {});
  await page.click("#newBtn"); await page.fill("#nName", "Test party");
  await page.click('.draft [data-a="n+"]');                                   // 2 -> 3
  const sug = await page.$$eval(".draft .sugs .btn", bs => bs.map(b => b.dataset.ids));
  if (!sug.length) fail("no suggestion", "no table suggested for 3 guests");
  await page.evaluate(() => { const b = document.querySelector('.draft [data-a="table"]'); b.click(); });
  await page.locator(`#plan .tb:nth-of-type(${await page.evaluate(() => idx["500"] + 1)})`).dispatchEvent("click");
  const chip = await page.textContent(".draft .tchip");
  if (!/500/.test(chip)) fail("pick 500", `tapping table 500 for 3 guests gave "${chip}"`);
  await page.click('.draft [data-a="save"]');
  let live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n, rid: p.rid })));
  if (!(live.length === 1 && live[0].t === "500" && live[0].n === 3)) fail("save 500 for 3", `after saving: ${JSON.stringify(live)}`);
  // stepper: 4 is past c + e = 3, so the row waits for a bigger table instead of saving
  await page.click('#views [data-v="list"]');
  await page.click(`#rows [data-r="${live[0].rid}"] .main [data-a="n+"]`);
  const pending = await page.$(`#rows [data-r="${live[0].rid}"].pending .warn`);
  if (!pending) fail("stepper limit", "4 guests at 500 did not ask for a bigger table");
  const swap = await page.$(`#rows [data-r="${live[0].rid}"] [data-a="swap"]`);
  if (swap) { await swap.click(); live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n })));
    if (live[0].n !== 4 || live[0].t === "500") fail("swap", `after moving: ${JSON.stringify(live)}`); }
  else fail("swap", "no table offered for 4");
  // undo twice brings back 500 for 3, then nothing
  await page.click("#undoBtn"); live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n })));
  if (!(live[0].t === "500" && live[0].n === 3)) fail("undo move", `after undo: ${JSON.stringify(live)}`);
  await page.click("#undoBtn"); const n0 = await page.evaluate(() => live().size);
  if (n0 !== 0) fail("undo book", `after the second undo ${n0} bookings remain`);
  // history: four events, replay to the first shows one booking
  await page.click('#views [data-v="history"]');
  const evs = await page.$$eval("#rows .ev", e => e.length);
  if (evs !== 4) fail("history", `history shows ${evs} events, expected 4`);
  await page.click('#rows .ev[data-k="1"]'); const at1 = await page.evaluate(() => live().size);
  if (at1 !== 1) fail("replay", `replay to change 1 shows ${at1} bookings`);
  await page.click("#bannerB");
  // selecting a row changes classes only: the row element stays the same node
  await page.evaluate(() => { LOG = demo(); save(); render(); });
  await page.click('#views [data-v="list"]');
  const same = await page.evaluate(() => { const r = document.querySelector("#rows .row[data-r]"), id = r.dataset.r;
    r.querySelector(".who").click(); const r2 = document.querySelector(`#rows .row[data-r="${id}"]`); return r === r2 && r2.classList.contains("open"); });
  if (!same) fail("select no redraw", "opening a row redrew the list");
  // every event of the demo log obeys the law at the moment it is appended
  const demoBad = await page.evaluate(() => { const log = demo(), bad = [];
    log.forEach((ev, k) => { const p = Engine.added(ev); if (p && !Engine.law(EM, Engine.fold(log, k), p).ok) bad.push(`${ev.type} ${p.name} at ${p.tables.join("+")}`); });
    return bad; });
  demoBad.forEach(m => fail(`demo ${m}`, `demo event breaks the law: ${m}`));
  const maxO = await page.evaluate(() => Engine.maxOccupancy(EM, live(), [V.date]));
  if (maxO > 1) fail("max O", `max of O = ${maxO}`);
  errs.forEach(e => fail("error", e));
  await page.evaluate(() => { LOG = []; save(); });
  record("res-session", "booking 3 at table 500 (2 + 1), stepper past c + e asks for a bigger table, move, two undos, history replay, row opens without redraw, every demo event obeys the law", f);
  await ctx.close();
}

/* ---- 4. app.html: the plan shows the bookings running at the chosen time, the header counts the guests
   present per section, at the bar and in total, and a table on the plan opens its reservation ---- */
{
  const f = []; let slots = 0;
  for (const wh of WIDTHS) {
    const { ctx, page, errs } = await open(wh, APP_PAGE), at = `@${wh[0]}`;
    await page.waitForFunction(() => window.APP, null, { timeout: APP_READY_MS });
    const S = await page.evaluate(() => APP.res.RES.model.S);
    for (let s = 0; s < S; s += APP_SLOT_STEP) {
      const r = await page.evaluate(s => { APP.res.RES.setTime(s); const st = APP.state(), R = APP.res.RES, L = R.live();
        const pr = R.engine.present(R.model, L, st.date, s);
        const shown = [...document.querySelectorAll("#now .sec")].map(b => [b.dataset.sec, +b.querySelector("b").textContent]);
        const busyDrawn = [...APP.floor.document.querySelectorAll("#plan .t.busy")].map(g => g.dataset.id).sort();
        const want = [...L.values()].filter(p => p.date === st.date && s >= p.start && s < p.start + p.len).flatMap(p => p.tables)
          .filter(id => APP.floor.FLOOR.drawn.some(x => x.id === id)).sort();
        const used = [...APP.floor.document.querySelectorAll("#plan .chair.used")].length;
        const usedWant = want.reduce((a, id) => a + Math.min(pr.perTable[R.model.index[id]], APP.floor.FLOOR.drawn.find(x => x.id === id).chairs.length), 0);
        return { shown, per: pr.perSection.map(x => [x.id, x.guests]), total: pr.total, busyDrawn, want, used, usedWant };
      }, s);
      slots++;
      const byId = Object.fromEntries(r.shown);
      r.per.forEach(([id, g]) => { if (byId[id] !== g) f.push({ key: `app ${at} ${s} ${id}`, msg: `app ${at} slot ${s}: ${id} shows ${byId[id]}, engine ${g}` }); });
      if (byId["*"] !== r.total) f.push({ key: `app ${at} ${s} total`, msg: `app ${at} slot ${s}: total shows ${byId["*"]}, engine ${r.total}` });
      if (r.per.reduce((a, x) => a + x[1], 0) !== r.total) f.push({ key: `app ${at} ${s} sum`, msg: `app ${at} slot ${s}: sections do not add up to the total` });
      if (r.busyDrawn.join() !== r.want.join()) f.push({ key: `app ${at} ${s} busy`, msg: `app ${at} slot ${s}: plan marks ${r.busyDrawn} busy, bookings run at ${r.want}` });
      if (r.used !== r.usedWant) f.push({ key: `app ${at} ${s} chairs`, msg: `app ${at} slot ${s}: ${r.used} chairs marked used, ${r.usedWant} expected` });
    }
    /* a busy table on the plan opens its reservation; a section box filters both panes */
    const click = await page.evaluate(() => { APP.res.RES.setTime(34); const id = Object.keys(APP.state().busy).find(id => APP.floor.FLOOR.drawn.some(x => x.id === id));
      if (!id) return "no busy table at 19:30";
      APP.floor.document.querySelector(`#plan .t[data-id="${id}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      if (!APP.state().selected.includes(id)) return `clicking ${id} on the plan did not open its reservation`;
      const sec = APP.state().perSection.find(x => x.id === APP.floor.FLOOR.drawn.find(x => x.id === id).section.id).id;
      document.querySelector(`#now [data-sec="${sec}"]`).click();
      if (APP.state().section !== sec) return `section box ${sec} did not filter the list`;
      if (APP.floor.document.querySelector(`#nav [data-s="${sec}"]`).getAttribute("aria-pressed") !== "true") return `section box ${sec} did not move the plan`;
      document.querySelector('#now [data-sec="*"]').click(); return APP.state().section === null ? "" : "In total did not clear the section"; });
    if (click) f.push({ key: `app ${at} click`, msg: `app ${at}: ${click}` });
    const o = await overflow(page); if (o) f.push({ key: `app ${at} overflow`, msg: `app ${at}: page ${o} px wide` });
    errs.forEach(e => f.push({ key: `app ${at} error`, msg: `app ${at}: ${e}` }));
    await ctx.close();
  }
  record("app-join", `app.html at ${WIDTHS.length} widths, ${slots} times: plan marks exactly the running bookings and their chairs, header per section, bar and total equal sums over O, plan and list follow each other`, f);
}

await browser.close();

let bad = 0;
for (const r of results) { const st = r.failures.length ? "FAIL " : "PASS "; if (r.failures.length) bad++;
  console.log(`${st} ${r.check}: ${r.summary}`); r.failures.forEach(x => console.log(`      ${x.msg}`)); }
console.log(bad ? `\n${bad} of ${results.length} reservation checks FAIL` : `\nall ${results.length} reservation checks pass`);
process.exitCode = bad ? 1 : 0;
