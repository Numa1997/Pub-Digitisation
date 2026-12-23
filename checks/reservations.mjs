// Drives reservations.html like a person: every view at every check width, the options, the guest stepper,
// a new booking, a move on the map, undo and history. Reports console errors, sideways overflow, and whether
// the totals on the page add up and equal the engine's sums over O.
// Also: guest names never run as script, two open pages never lose each other's bookings, a stored log that
// breaks the law is shown with a warning, and after midnight the evening keeps its date until closing.
// Usage: node checks/reservations.mjs [venue.json]   (make check runs it for the pub and for docs/example)
// It builds the venue's pages itself: the pub's into dist/, another venue's into dist/check/<venue id>/.
import { join, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { returning } from "./visitor.mjs";
import { ROOT, DEFAULT_VENUE, loadVenue } from "../tools/venue.mjs";
import { buildPages } from "../tools/build.mjs";

/* ---- tunable constants ---- */
const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];
const VIEWS = ["list", "floor", "timeline", "board", "tables", "week", "history"];
const SETTLE_MS = 120;                 // after a click; motion is switched off for the run
const OVERFLOW_TOLERANCE_PX = 1;
const HOSTILE_NAME = '<img src=x onerror="window.__pwned=1">';   // a guest name that would run as script if put in as HTML
const MIDNIGHT_PAST = 30;              // minutes after midnight for the working-day check

const venuePath = resolve(process.argv[2] ?? DEFAULT_VENUE), { venue, errors } = loadVenue(venuePath);
if (errors.length) { console.log(`FAIL  venue: ${errors.join("; ")}`); process.exit(1); }
const DIST = venuePath === resolve(DEFAULT_VENUE) ? join(ROOT, "dist") : join(ROOT, "dist", "check", venue.id);
mkdirSync(DIST, { recursive: true });
for (const [name, html] of Object.entries(buildPages(venue))) writeFileSync(join(DIST, name), html);
const PAGE = "file://" + join(DIST, "reservations.html");
const APP_PAGE = "file://" + join(DIST, "app.html");
const APP_SLOT_STEP = 2;               // app.html is checked at every second slot

const results = [];
const record = (check, summary, failures) => results.push({ check, summary, failures });
const browser = returning(await chromium.launch());

async function open([w, h], url = PAGE, ctxIn = null) {
  const ctx = ctxIn ?? await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce" });
  const page = await ctx.newPage(), errs = [];
  page.on("pageerror", e => errs.push(e.message));
  page.on("console", m => { if (m.type() === "error") errs.push(m.text()); });
  if (!ctxIn) await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
  await page.goto(url); await page.waitForTimeout(SETTLE_MS);
  return { ctx, page, errs };
}
const overflow = page => page.evaluate(t => { const d = document.documentElement; return d.scrollWidth - d.clientWidth > t ? d.scrollWidth : 0; }, OVERFLOW_TOLERANCE_PX);

/* ---- 1. every view, every width, every option: no errors, no sideways overflow ---- */
{
  const f = []; let steps = 0;
  for (const wh of WIDTHS) {
    const { ctx, page, errs } = await open(wh), at = `@${wh[0]}`;
    /* a phone shows the views as a list to choose from and folds the options under "Options": use them as a person would */
    const phone = await page.isVisible("#viewSel");
    const view = v => phone ? page.selectOption("#viewSel", v) : page.click(`#views [data-v="${v}"]`);
    if (phone) await page.click("#optBtn");
    for (const v of VIEWS) {
      await view(v); await page.waitForTimeout(SETTLE_MS); steps++;
      const o = await overflow(page); if (o) f.push({ key: `${v} ${at} overflow`, msg: `${v} ${at}: page ${o} px wide` });
    }
    await view("tables");
    for (const k of ["chairs", "extra", "counts"]) { await page.click(`#show [data-show="${k}"]`); await page.click(`#show [data-show="${k}"]`); steps += 2; }
    const secs = await page.$$eval("#secSel option", os => os.map(o => o.value));
    for (const s of secs) { await page.selectOption("#secSel", s); await page.waitForTimeout(SETTLE_MS); steps++;
      const o = await overflow(page); if (o) f.push({ key: `section ${s} ${at} overflow`, msg: `section ${s} ${at}: page ${o} px wide` }); }
    await page.selectOption("#secSel", "");
    await page.evaluate(() => RES.setTime(Math.floor(S / 2)));   // a time with a slot before and after it, whatever the clock says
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
      /* the map's "x of y bookable tables free": y counts only drawn tables with a seat count, x those of them free now */
      const known = T.filter(t => EM.known[EM.index[t.id]]).map(t => t.id), busy = new Set([...L.values()].filter(p => p.date === V.date && p.start <= s && s < p.start + p.len).flatMap(p => p.tables));
      const m = document.getElementById("mapHead").textContent.match(/(\d+) of (\d+) bookable tables free/), wantFree = known.filter(id => !busy.has(id)).length;
      if (!m || +m[2] !== known.length || +m[1] !== wantFree) bad.push(`slot ${s}: map says "${m ? m[0] : "no count"}", expected ${wantFree} of ${known.length}`);
    }
    const cap = Engine.capacity(EM).venue, { foot } = read();
    if (+foot[2] !== cap.chairs || +foot[4] !== cap.maxGuests) bad.push(`venue row ${foot.join("|")} differs from the engine ${cap.chairs}/${cap.maxGuests}`);
    return { bad, slots };
  });
  out.bad.forEach(m => f.push({ key: m, msg: m })); errs.forEach(e => f.push({ key: "error", msg: e }));
  record("res-totals", `totals panel at all ${out.slots} slots: sections add up to the venue in every column; guests present = sum of n over the bookings running then; the map's free count is over bookable drawn tables`, f);
  await ctx.close();
}

/* ---- 3. a session: new booking with extra chairs, stepper limits, move on the map, undo, history ----
   The table is the first drawn table with extra chairs whose c + e + 1 guests fit some other table. */
const SESSION = await (async () => { const { ctx, page } = await open(WIDTHS[3]);
  const x = await page.evaluate(() => { const big = id => EM.maxGuests[EM.index[id]];
    const t = T.map(t => t.id).find(id => EM.known[EM.index[id]] && EM.e[EM.index[id]] > 0 && big(id) === EM.c[EM.index[id]] + EM.e[EM.index[id]] && EM.c[EM.index[id]] >= 2 &&
      Engine.suggest(EM, new Map(), { date: today(), start: 0, len: 2, n: big(id) + 1 }).some(f => f.ids.every(i => idx[i] !== undefined)));
    return t ? { id: t, c: EM.c[EM.index[t]], e: EM.e[EM.index[t]] } : null; });
  await ctx.close(); return x; })();
{
  const { ctx, page, errs } = await open(WIDTHS[3]), f = [];
  const fail = (key, msg) => f.push({ key, msg });
  if (!SESSION) fail("no table", "the venue has no drawn table with extra chairs to test with");
  else {
  const X = SESSION.id, n0 = SESSION.c + SESSION.e;
  await page.evaluate(() => { LOG = []; save(); V.s0 = 0; render(); });
  // a new booking for c + e at table X: the law accepts it, with extra chairs
  await page.click("#newBtn"); await page.fill("#nName", "Test party");
  for (let k = 2; k < n0; k++) await page.click('.draft [data-a="n+"]');
  const sug = await page.$$eval(".draft .sugs .btn", bs => bs.map(b => b.dataset.ids));
  if (!sug.length) fail("no suggestion", `no table suggested for ${n0} guests`);
  await page.evaluate(() => { const b = document.querySelector('.draft [data-a="table"]'); b.click(); });
  await page.locator(`#plan .t[data-id="${X}"]`).dispatchEvent("click");
  const chip = await page.textContent(".draft .tchip");
  if (!chip.includes(X)) fail(`pick ${X}`, `tapping table ${X} for ${n0} guests gave "${chip}"`);
  await page.click('.draft [data-a="save"]');
  let live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n, rid: p.rid })));
  if (!(live.length === 1 && live[0].t === X && live[0].n === n0)) fail(`save ${X} for ${n0}`, `after saving: ${JSON.stringify(live)}`);
  // stepper: one more is past c + e, so the row waits for a bigger table instead of saving
  await page.click('#views [data-v="list"]');
  await page.click(`#rows [data-r="${live[0].rid}"] .main [data-a="n+"]`);
  const pending = await page.$(`#rows [data-r="${live[0].rid}"].pending .warn`);
  if (!pending) fail("stepper limit", `${n0 + 1} guests at ${X} did not ask for a bigger table`);
  const swap = await page.$(`#rows [data-r="${live[0].rid}"] [data-a="swap"]`);
  if (swap) { await swap.click(); live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n })));
    if (live[0].n !== n0 + 1 || live[0].t === X) fail("swap", `after moving: ${JSON.stringify(live)}`); }
  else fail("swap", `no table offered for ${n0 + 1}`);
  // undo twice brings back X for c + e, then nothing
  await page.click("#undoBtn"); live = await page.evaluate(() => [...live().values()].map(p => ({ t: p.tables.join("+"), n: p.n })));
  if (!(live[0].t === X && live[0].n === n0)) fail("undo move", `after undo: ${JSON.stringify(live)}`);
  await page.click("#undoBtn"); const left = await page.evaluate(() => live().size);
  if (left !== 0) fail("undo book", `after the second undo ${left} bookings remain`);
  // history: four events, replay to the first shows one booking
  await page.click('#views [data-v="history"]');
  const evs = await page.$$eval("#rows .ev", e => e.length);
  if (evs !== 4) fail("history", `history shows ${evs} events, expected 4`);
  await page.click('#rows .ev[data-k="1"]'); const at1 = await page.evaluate(() => live().size);
  if (at1 !== 1) fail("replay", `replay to change 1 shows ${at1} bookings`);
  await page.click("#bannerB");
  }
  // selecting a row changes classes only: the row element stays the same node
  await page.evaluate(() => { LOG = demo(); save(); render(); });
  await page.click('#views [data-v="list"]');
  const same = await page.evaluate(() => { const r = document.querySelector("#rows .row[data-r]"); if (!r) return "no rows"; const id = r.dataset.r;
    r.querySelector(".who").click(); const r2 = document.querySelector(`#rows .row[data-r="${id}"]`); return r === r2 && r2.classList.contains("open") ? "" : "redrawn"; });
  if (same) fail("select no redraw", `opening a row: ${same}`);
  // the demo log: every event obeys the law when it is appended, every table exists and is drawn, every time is in hours
  const demoBad = await page.evaluate(() => { const log = demo(), bad = [];
    if (log.filter(ev => ev.type === "book").length < 3) bad.push(`only ${log.length} demo events`);
    log.forEach((ev, k) => { const p = Engine.added(ev); if (!p) return;
      if (!Engine.law(EM, Engine.fold(log, k), p).ok) bad.push(`${ev.type} ${p.name} at ${p.tables.join("+")} breaks the law`);
      if (p.tables.some(id => idx[id] === undefined)) bad.push(`${p.name} at ${p.tables.join("+")}, not drawn on the plan`); });
    return bad; });
  demoBad.forEach(m => fail(`demo ${m}`, `demo: ${m}`));
  const maxO = await page.evaluate(() => Engine.maxOccupancy(EM, live(), [V.date]));
  if (maxO > 1) fail("max O", `max of O = ${maxO}`);
  // the Chairs, Extra chairs and Seat counts buttons act on the plan in every view
  const opts = await page.evaluate(() => { const out = [], ch = document.querySelector("#plan .chair:not(.ex)"), cnt = document.querySelector("#plan .cnt:not(.who)");
    for (const [k, el] of [["chairs", ch], ["counts", cnt]]) { if (!el) continue; const b = document.querySelector(`#show [data-show="${k}"]`);
      b.click(); const off = getComputedStyle(el).opacity; b.click(); const on = getComputedStyle(el).opacity;
      if (!(off === "0" && on === "1")) out.push(`${k}: plan opacity ${off} when off, ${on} when on`); }
    return out; });
  opts.forEach(m => fail(`plan option ${m}`, `option on the plan: ${m}`));
  errs.forEach(e => fail("error", e));
  await page.evaluate(() => { LOG = []; save(); });
  record("res-session", `${SESSION ? `booking ${SESSION.c + SESSION.e} at table ${SESSION.id} (${SESSION.c} + ${SESSION.e}), stepper past c + e asks for a bigger table, move, two undos, history replay; ` : ""}row opens without redraw; demo bookings are on drawn tables and obey the law; Chairs and Seat counts act on the plan`, f);
  await ctx.close();
}

/* ---- 5. safety: a hostile guest name, two open pages, a stored log that breaks the law, after midnight ---- */
{
  const f = [], fail = (key, msg) => f.push({ key, msg }), X = SESSION?.id;
  /* a. a guest name is text, never HTML: book a hostile name, then draft a booking that clashes with it, so the
     draft's message names the guest; the name must show as text and its script must not run */
  {
    const { ctx, page, errs } = await open(WIDTHS[3]);
    await page.evaluate(({ X, name }) => { LOG = []; save(); commit({ name, n: 2, date: V.date, tables: [X], start: 0, len: 4 }); V.s0 = 4; render(); }, { X, name: HOSTILE_NAME });
    await page.locator(`#plan .t[data-id="${X}"]`).dispatchEvent("click");                    // free at slot 4: a draft at X starts
    await page.locator('.draft [data-a="at"][data-v="0"]').first().click();                    // back to slot 0: clashes with the hostile booking
    await page.waitForTimeout(SETTLE_MS);
    const r = await page.evaluate(() => ({ msg: document.querySelector(".draft .msg")?.textContent ?? "", imgs: document.querySelectorAll("img").length, pwned: !!window.__pwned }));
    if (!r.msg.includes("<img")) fail("name shown", `the clash message does not show the guest's name as text: "${r.msg}"`);
    if (r.pwned || r.imgs) fail("name as script", `a guest name was put in as HTML (${r.imgs} img elements; script ran: ${r.pwned})`);
    errs.forEach(e => fail("error", e));
    await page.evaluate(() => { LOG = []; save(); }); await ctx.close();
  }
  /* b. two pages on the same browser storage: each sees the other's bookings, neither can double-book, nothing is lost */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
    const A = (await open(WIDTHS[3], PAGE, ctx)).page; await A.evaluate(() => { LOG = []; save(); render(); });
    const B = (await open(WIDTHS[3], PAGE, ctx)).page;
    const a = await A.evaluate(X => !!commit({ name: "Alpha", n: 2, date: V.date, tables: [X], start: 0, len: 4 }), X);
    const b = await B.evaluate(X => !!commit({ name: "Bravo", n: 2, date: V.date, tables: [X], start: 0, len: 4 }), X);
    const b2 = await B.evaluate(X => !!commit({ name: "Charlie", n: 2, date: V.date, tables: [X], start: 6, len: 4 }), X);
    await A.waitForTimeout(SETTLE_MS);
    const stored = await A.evaluate(() => [...Engine.fold(load()).values()].map(p => p.name).sort().join());
    const aSees = await A.evaluate(() => [...live().values()].map(p => p.name).sort().join());
    if (!a) fail("tabs A", "the first page could not book a free table");
    if (b) fail("tabs double", "the second page booked a table the first page had just booked");
    if (!b2) fail("tabs B", "the second page could not book the same table later");
    if (stored !== "Alpha,Charlie") fail("tabs lost", `stored bookings after both pages: ${stored}, expected Alpha,Charlie`);
    if (aSees !== "Alpha,Charlie") fail("tabs sync", `the first page shows ${aSees} without a reload, expected Alpha,Charlie`);
    await A.evaluate(() => { LOG = []; save(); }); await ctx.close();
  }
  /* c. a stored log that breaks the law: loaded, listed, and named in a warning */
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
    const { page } = await open(WIDTHS[3], PAGE, ctx);
    await page.evaluate(X => { const p = (rid, name, n, start) => ({ rid, name, n, date: today(), tables: [X], start, len: 2 });
      const at = new Date().toISOString();
      localStorage.setItem(Store.key(LOG_KEY), JSON.stringify([{ type: "book", p: p("s1", "Too many", 40, 0), at }, { type: "book", p: p("s2", "Overlap one", 2, 2), at },
        { type: "book", p: p("s3", "Overlap two", 2, 3), at }, { type: "book", p: p("s4", "Fine party", 2, 6), at }])); }, X);
    await page.reload(); await page.waitForTimeout(SETTLE_MS);
    const r = await page.evaluate(() => ({ warn: document.getElementById("lawWarn")?.classList.contains("on") ?? false,
      items: [...document.querySelectorAll("#lawWarn li")].map(li => li.textContent), live: live().size }));
    if (!r.warn) fail("stale warn", "a stored log with a party of 40 and an overlap loaded without a warning");
    if (r.items.length !== 3 || !r.items.some(t => t.includes("Too many")) || r.items.some(t => t.includes("Fine party")))
      fail("stale list", `the warning lists ${JSON.stringify(r.items)}; expected the party of 40 and both overlapping parties`);
    if (r.live !== 4) fail("stale kept", `${r.live} of 4 stored bookings are kept`);
    await page.evaluate(() => { localStorage.clear(); }); await ctx.close();
  }
  /* d. after midnight: the evening keeps its date while the venue is open; Now stays on that evening */
  {
    const late = await (async () => { const { ctx, page } = await open(WIDTHS[3]);
      const x = await page.evaluate(() => ({ S: EM.S, open: EM.open, span: EM.S * EM.slotMinutes })); await ctx.close(); return x; })();
    const pastMidnight = late.open + late.span > 1440;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", timezoneId: "UTC" });
    await ctx.route("**/*", r => /^(file|data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort());
    /* evening date E; the clock is set to E + 1 at 00:30 (open past midnight) or to 30 minutes after closing */
    const E = "2026-06-12", minutes = pastMidnight ? MIDNIGHT_PAST : Math.min(1439, late.open + late.span + MIDNIGHT_PAST);
    const clockDate = pastMidnight ? "2026-06-13" : E, hh = String(Math.floor(minutes / 60)).padStart(2, "0"), mm = String(minutes % 60).padStart(2, "0");
    await ctx.clock.setFixedTime(new Date(`${clockDate}T${hh}:${mm}:00Z`));
    const { page } = await open(WIDTHS[3], PAGE, ctx);
    await page.evaluate(({ X, E, S }) => { LOG = []; save(); commit({ name: "Late party", n: 2, date: E, tables: [X], start: S - 4, len: 4 }); location.reload(); }, { X, E, S: late.S }).catch(() => {});
    await page.waitForTimeout(SETTLE_MS * 3);
    const r = await page.evaluate(() => { const p = [...live().values()][0]; document.getElementById("nowBtn").click();
      return { date: V.date, today: today(), status: p ? statusOf(p) : "missing", slot: nowSlot(), afterNow: V.date }; });
    if (pastMidnight) {
      if (r.today !== E) fail("midnight day", `at 00:${mm} the working day is ${r.today}, expected the evening ${E}`);
      if (r.status !== "due") fail("midnight status", `at 00:${mm} the party of 23:00-closing shows as ${r.status}, expected due (nobody has marked it arrived)`);
      if (r.afterNow !== E) fail("midnight now", `Now at 00:${mm} jumps to ${r.afterNow}, expected ${E}`);
    } else if (r.status !== "done") fail("closed status", `after closing the evening's last party shows as ${r.status}, expected done`);
    await page.evaluate(() => { LOG = []; save(); }); await ctx.close();
  }
  record("res-safety", `a guest name with HTML stays text; two pages on one browser see each other's bookings and cannot double-book or lose one; a stored log that breaks the law is kept and named in a warning; ${"after midnight the evening keeps its date while open"}`, f);
}

/* ---- 4. app.html: one page, the bookings with the plan built in. The plan shows the bookings running at the chosen
   time, the strip over it counts the guests present per section and in total, a table on the plan opens its booking,
   and a section box chooses the section for the plan and the list together ---- */
{
  const f = []; let slots = 0;
  for (const wh of WIDTHS) {
    const { ctx, page, errs } = await open(wh, APP_PAGE), at = `@${wh[0]}`;
    if (await page.evaluate(() => document.querySelectorAll("iframe").length)) f.push({ key: `app ${at} frames`, msg: `app ${at}: the page is made of frames, not one page` });
    const S = await page.evaluate(() => RES.model.S);
    for (let s = 0; s < S; s += APP_SLOT_STEP) {
      const r = await page.evaluate(s => { RES.setTime(s); const st = RES.state(), L = RES.live();
        const pr = RES.engine.present(RES.model, L, st.date, s);
        const shown = [...document.querySelectorAll("#here [data-hs]")].map(b => [b.dataset.hs, +b.querySelector("b").textContent]);
        const drawn = new Set([...document.querySelectorAll("#plan .t")].map(g => g.dataset.id));
        const busyDrawn = [...document.querySelectorAll("#plan .t.busy")].map(g => g.dataset.id).sort();
        const want = [...L.values()].filter(p => p.date === st.date && s >= p.start && s < p.start + p.len).flatMap(p => p.tables).filter(id => drawn.has(id)).sort();
        const used = document.querySelectorAll("#plan .chair.used").length;
        const usedWant = want.reduce((a, id) => a + Math.min(pr.perTable[RES.model.index[id]], document.querySelectorAll(`#plan .t[data-id="${id}"] .chair`).length), 0);
        return { shown, per: pr.perSection.map(x => x.guests), total: pr.total, busyDrawn, want, used, usedWant };
      }, s);
      slots++;
      const byK = Object.fromEntries(r.shown);
      r.per.forEach((g, k) => { if (byK[k] !== g) f.push({ key: `app ${at} ${s} ${k}`, msg: `app ${at} slot ${s}: section ${k} shows ${byK[k]}, engine ${g}` }); });
      if (byK[""] !== r.total) f.push({ key: `app ${at} ${s} total`, msg: `app ${at} slot ${s}: All shows ${byK[""]}, engine ${r.total}` });
      if (r.per.reduce((a, x) => a + x, 0) !== r.total) f.push({ key: `app ${at} ${s} sum`, msg: `app ${at} slot ${s}: sections do not add up to the total` });
      if (r.busyDrawn.join() !== r.want.join()) f.push({ key: `app ${at} ${s} busy`, msg: `app ${at} slot ${s}: plan marks ${r.busyDrawn} busy, bookings run at ${r.want}` });
      if (r.used !== r.usedWant) f.push({ key: `app ${at} ${s} chairs`, msg: `app ${at} slot ${s}: ${r.used} chairs marked used, ${r.usedWant} expected` });
    }
    /* a busy table on the plan opens its booking; a section box chooses the section; All clears it */
    const click = await page.evaluate(S => { RES.setSection(null, false);
      const drawn = new Set([...document.querySelectorAll("#plan .t")].map(g => g.dataset.id));
      const busyAt = s => { RES.setTime(s); return Object.keys(RES.state().busy).find(id => drawn.has(id)); };
      let id = null; for (let s = 0; s < S && !id; s++) id = busyAt(s);
      if (!id) return "no booking on a drawn table at any time of the day";
      document.querySelector(`#plan .t[data-id="${id}"]`).dispatchEvent(new MouseEvent("click", { bubbles: true }));
      if (!RES.state().selected.includes(id)) return `clicking ${id} on the plan did not open its booking`;
      const k = RES.model.sectionOf[RES.model.index[id]], sec = RES.state().perSection[k].id;
      document.querySelector(`#here [data-hs="${k}"]`).click();
      if (RES.state().section !== sec) return `section box ${sec} did not choose the section`;
      if (document.querySelector(`#here [data-hs="${k}"]`).getAttribute("aria-pressed") !== "true") return `section box ${sec} is not marked chosen`;
      document.querySelector('#here [data-hs=""]').click(); return RES.state().section === null ? "" : "All did not clear the section"; }, S);
    if (click) f.push({ key: `app ${at} click`, msg: `app ${at}: ${click}` });
    const o = await overflow(page); if (o) f.push({ key: `app ${at} overflow`, msg: `app ${at}: page ${o} px wide` });
    errs.forEach(e => f.push({ key: `app ${at} error`, msg: `app ${at}: ${e}` }));
    await ctx.close();
  }
  record("app-join", `app.html at ${WIDTHS.length} widths, ${slots} times: one page, no frames; plan marks exactly the running bookings and their chairs; the boxes per section and All equal sums over O; a table opens its booking and a box chooses the section`, f);
}

/* ---- 5. steadiness and wording: the page keeps its width when a scrollbar is needed, one of a thing is never written in the
   plural, and the new booking survives what a person does beside it ---- */
{
  const f = [], bars = await chromium.launch({ ignoreDefaultArgs: ["--hide-scrollbars"] });   // real scrollbars, which take width
  const ctx = await bars.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" }), page = await ctx.newPage();
  await page.goto(PAGE + "?tour=off"); await page.waitForTimeout(SETTLE_MS);
  const one = () => { LOG = []; save(); commit({ name: "Single", n: 1, date: V.date, tables: [RES.model.ids.find(id => RES.model.maxGuests[RES.model.index[id]] > 0)], start: 0, len: 2 }); };
  /* a list longer than the plan beside it, in a window just tall enough to hold it: opening a booking then needs a scrollbar */
  await page.evaluate(() => { LOG = []; save(); const ids = RES.model.ids.filter(id => RES.model.maxGuests[RES.model.index[id]] > 0);
    for (let k = 0; k < 9; k++) commit({ name: `Party ${k}`, n: 1, date: V.date, tables: [ids[k % ids.length]], start: 2 * Math.floor(k / ids.length), len: 2 }); render(); });
  const height = await page.evaluate(() => Math.ceil(document.querySelector(".pane.list").getBoundingClientRect().bottom + scrollY) + 16);
  await page.setViewportSize({ width: 1440, height }); await page.waitForTimeout(SETTLE_MS);
  /* what a person sees of the width: the bar's own width, the header's right end, and where the content's edges stand */
  const wide = () => page.evaluate(() => { const x = (q, side) => Math.round(document.querySelector(q).getBoundingClientRect()[side]);
    return { bar: innerWidth - document.documentElement.clientWidth, gap: document.documentElement.clientWidth - x(".head", "right"),
      edges: [x("#dPrev", "left"), x("#newBtn", "right"), x("main", "left"), x(".pane.map", "right")].join(), long: document.documentElement.scrollHeight > innerHeight }; });
  const shut = await wide(); await page.click("#rows .row .who"); await page.waitForTimeout(SETTLE_MS * 3); const open_ = await wide();
  if (shut.long || !open_.long) f.push("the page was not short with the booking closed and long with it open, so nothing was tested");
  if (shut.bar) f.push(`a page that fits the window shows a scrollbar track ${shut.bar} px wide`);
  if (!open_.bar) f.push("a page longer than the window shows no scrollbar");
  if (shut.edges !== open_.edges) f.push(`the content moves when the scrollbar comes: edges ${shut.edges} become ${open_.edges}`);
  if (shut.gap || open_.gap) f.push(`the header stops ${shut.gap} and ${open_.gap} px before the window's edge`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(`(${one})(); render()`);
  for (const v of VIEWS) {
    await page.click(`#views [data-v="${v}"]`); await page.waitForTimeout(SETTLE_MS);
    const m = (await page.evaluate(() => document.body.innerText)).match(/(?<![\d:.])\b1 (bookings|guests|tables|seats|chairs)\b/);
    if (m) f.push(`${v}: the page says "${m[0]}"`);
  }
  await page.click('#views [data-v="list"]');
  await page.evaluate(() => { LOG = []; save(); render(); });
  await page.click("#newBtn");
  if (await page.locator('#focus .draft [data-a="walkin"]').count()) {   // a walk-in exists only on the working day, which the page opens on
    await page.fill("#nName", "Kept name"); await page.click('#focus [data-a="n"][data-v="3"]');
    await page.locator("#plan .t.fit").first().dispatchEvent("click"); await page.waitForTimeout(SETTLE_MS);
    const kept = await page.evaluate(() => [document.getElementById("nName")?.value, document.querySelector('#focus [data-a="n"][aria-pressed="true"]')?.textContent]);
    if (kept[0] !== "Kept name" || kept[1] !== "3") f.push(`after a tap on the plan the form holds ${JSON.stringify(kept)}`);
    await page.evaluate(() => { LOG = []; save(); commit({ name: "Other", n: 2, date: V.date, tables: [RES.model.ids.find(id => RES.model.maxGuests[RES.model.index[id]] > 1)], start: 0, len: 2 }); render(); });
    await page.click("#rows .row .who"); await page.click("#newBtn");
    if (await page.inputValue("#nName").catch(() => "") !== "Kept name") f.push("an unfinished booking was lost when another one was opened");
    await page.fill("#nName", ""); await page.click('#focus [data-a="walkin"]'); await page.waitForTimeout(SETTLE_MS);
    if (await page.evaluate(() => live().size) !== 2) f.push("Seat now as walk-in did not book without a name");
  }
  await bars.close();
  record("res-steady", "a scrollbar is there only when needed, the content does not move when it comes, and the header reaches the edge; no view writes one booking, guest, table or seat in the plural; a plan tap and opening another booking keep the unfinished one; a walk-in needs no name", f.map(msg => ({ msg })));
}

/* ---- an evening at the door: guests who leave, a full house, a table booked later, a search for another day ---- */
{
  const f = [], { page, ctx, errs } = await open([1100, 800]);
  const M = await page.evaluate(() => ({ S: window.RES.model.S, open: window.RES.model.open, slot: window.RES.model.slotMinutes }));
  const SPH = Math.round(60 / M.slot), now = Math.floor(M.S * 0.4), at = new Date("2026-03-04T00:00:00");
  at.setMinutes(M.open + now * M.slot + 1);
  await page.clock.setFixedTime(at);
  const fresh = async () => { await page.evaluate(() => { localStorage.clear(); }); await page.goto(PAGE); await page.evaluate(() => { LOG = []; save(); render(); window.RES.setTime(nowSlot()); }); };
  /* book the first table that takes n at start, by the page's own commit */
  const book = (name, n, start, len, day = 0) => page.evaluate(([name, n, start, len, day]) => { const date = addDays(today(), day), x = fits(live(), date, start, len, n, null)[0];
    const p = x && commit({ name, n, date, tables: x.ids, start, len }); render(); return p; }, [name, n, start, len, day]);

  await fresh();
  const gone = await book("Ada", 2, now - 2, 2 * SPH);
  const row = `#rows [data-r="${gone.rid}"]`, stateOf = () => page.textContent(`${row} .st`);
  if (!/Late/.test(await stateOf())) f.push(`a party ${2 * M.slot} min past its time and not marked reads "${await stateOf()}"`);
  await page.click(`${row} [data-a="came"]`);
  if (await stateOf() !== "Seated now") f.push("“Arrived” does not seat the party");
  await page.click(`#rows [data-r="${gone.rid}"] [data-a="left"]`);
  const after = await page.evaluate(([rid]) => ({ len: live().get(rid).len, taken: Engine.occupancy(EM, live(), today()).filter((x, k) => k % EM.S === nowSlot() && x).length }), [gone.rid]);
  if (after.len !== 2 || after.taken !== 0) f.push(`“Guests left” gave length ${after.len} and ${after.taken} taken tables`);

  await fresh();
  const later = await book("Bo", 2, now + SPH, 2 * SPH);
  await page.evaluate(([id]) => window.RES.tap(id), [later.tables[0]]);
  const cut = await page.textContent(".draft .msg");
  await page.click('.draft [data-a="walkin"]');
  const walk = await page.evaluate(() => [...live().values()].find(p => p.name === "Walk-in"));
  if (!walk || walk.len !== SPH) f.push(`a walk-in at a table booked in an hour got ${walk ? walk.len + " slots" : "nothing"} (the form said: ${cut})`);

  await fresh();
  await page.evaluate(([now, len]) => { for (const id of EM.ids) commit({ name: "Full", n: 1, date: today(), tables: [id], start: now, len }); render(); }, [now, SPH]);
  await page.click("#newBtn");
  const next = page.locator('.draft .offer', { hasText: "Next free" });
  if (!await next.count()) f.push("a full house offers no next free time");
  else { await next.click(); if (!await page.locator(".draft .sugs [data-a=to]").count()) f.push("the next free time offered has no table"); }

  await fresh();
  const soon = await book("Cy", 3, now + 1, 2 * SPH), far = await book("Zed", 2, now, 2 * SPH, 1);
  const bar = await page.locator(".paceg button:not([disabled]) b").allTextContents();
  if (bar.join() !== "3") f.push(`arrivals strip shows "${bar.join()}" for one party of 3`);
  await page.focus(`#rows [data-r="${soon.rid}"] .time`); await page.keyboard.press("Enter");
  if (!await page.locator(`#rows [data-r="${soon.rid}"].open`).count()) f.push("Enter on a row does not open it");
  await page.fill("#q", "Zed"); await page.click(`#rows button.line[data-r="${far.rid}"]`);
  if (await page.evaluate(([d]) => window.RES.state().date !== d, [far.date])) f.push("a search result on another day does not go there");
  /* no-show, a note with HTML in it, and a log written before these fields existed */
  await fresh();
  const miss = await book("Dee", 2, now - 2, 2 * SPH);
  await page.click(`#rows [data-r="${miss.rid}"] [data-a="noshow"]`);
  const gonewhy = await page.evaluate(() => [LOG[LOG.length - 1].why, noShows(today()).length, live().size]);
  if (gonewhy.join() !== "noshow,1,0") f.push(`“No-show” left ${gonewhy}`);
  await page.click("#undoBtn");
  if (await page.evaluate(() => [live().size, noShows(today()).length].join()) !== "1,0") f.push("undo does not take a no-show back");
  if (!await page.locator(`#rows [data-r="${miss.rid}"].open`).count()) await page.click(`#rows [data-r="${miss.rid}"] .time`);
  await page.fill("#rNote", HOSTILE_NAME); await page.press("#rNote", "Tab");
  const noted = await page.evaluate(([rid]) => [live().get(rid).note, !!window.__pwned, document.querySelectorAll("#rows img").length], [miss.rid]);
  if (noted[0] !== HOSTILE_NAME || noted[1] || noted[2]) f.push(`a note with HTML in it is not kept as text: ${noted}`);
  await page.fill("#rNote", ""); await page.press("#rNote", "Tab");
  if (await page.evaluate(([rid]) => "note" in live().get(rid), [miss.rid])) f.push("an emptied note stays on the booking");
  await page.evaluate(([now, len]) => { const p = { rid: "old1", name: "Old", n: 1, date: today(), tables: fits(live(), today(), now, len, 1, null)[0].ids, start: now, len };
    localStorage.clear(); Store.set(LOG_KEY, [{ type: "book", p, at: new Date().toISOString() }]); }, [now, SPH]);
  await page.goto(PAGE);
  if (await page.evaluate(() => [live().size, BROKEN.length].join()) !== "1,0") f.push("a log without the new fields does not load unchanged");
  f.push(...errs); await ctx.close();
  record("res-evening", "guests leaving free their table; a table booked later takes a shorter walk-in; a full house names the next free time; arrivals per slot; search finds other days; rows open by keyboard; arrived, late, no-show with undo; notes stay text; old logs load", f.map(msg => ({ msg })));
}

await browser.close();

let bad = 0;
for (const r of results) { const st = r.failures.length ? "FAIL " : "PASS "; if (r.failures.length) bad++;
  console.log(`${st} ${r.check}: ${r.summary}`); r.failures.forEach(x => console.log(`      ${x.msg}`)); }
console.log(bad ? `\n${bad} of ${results.length} reservation checks FAIL` : `\nall ${results.length} reservation checks pass`);
process.exitCode = bad ? 1 : 0;
