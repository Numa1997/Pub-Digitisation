/* The pages in a real browser against the real Worker: the guest's page, and the bookings page of the project running
   on the storage adapter instead of the browser's own storage, on two screens at once. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { ROOT } from "../../tools/venue.mjs";
import { buildPages } from "../../tools/build.mjs";
import * as Engine from "../../src/engine/engine.mjs";
import { VENUES } from "./venues.mjs";
import { startBackend } from "./harness.mjs";

/* ---- tunable constants ---- */
const SIZES = [[390, 844], [844, 390], [1100, 800], [1440, 900]];
const PATIENCE = 10000;                  // ms for a change to reach the other screen
const TOMORROW = Engine.shiftDate(new Date().toISOString().slice(0, 10), 1);
const TABLE = "520", RID = "r1";

const site = mkdtempSync(join(tmpdir(), "floor-plan-site-"));
let b, browser; const errors = [];
const watch = page => { page.on("console", m => { if (m.type() === "error") errors.push(m.text()); }); page.on("pageerror", e => errors.push(String(e))); return page; };

before(async () => {
  cpSync(join(ROOT, "backend/public"), site, { recursive: true });
  writeFileSync(join(site, "app.html"), buildPages(VENUES[0])["app.html"]);
  [b, browser] = await Promise.all([startBackend({ site, members: [["pub", "manager", "manager"], ["pub", "host", "host"]] }), chromium.launch()]);
});
after(async () => { await browser?.close(); await b?.stop(); rmSync(site, { recursive: true, force: true }); });

test("the bookings page on the adapter: a booking and its undo travel between two screens", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "cf-access-jwt-assertion": await b.token("host") } });
  const adapter = readFileSync(join(ROOT, "backend/adapter/store.mjs"), "utf8").replace(/^export \{.*$/m, "window.remoteStore = remoteStore;");
  const screen = async () => {
    const page = watch(await context.newPage());
    await page.goto(b.base + "/app.html?tour=off"); await page.addScriptTag({ content: `{${adapter}}` });
    await page.evaluate(async () => { Object.assign(Store, await remoteStore({ venue: VENUE.id, local: { ...Store }, poll: 1000 })); LOG = Store.get(LOG_KEY); checkLaw(); render(); });
    return page;
  };
  const [x, y] = await Promise.all([screen(), screen()]), length = n => page => page.waitForFunction(n => LOG.length === n, n, { timeout: PATIENCE });
  await x.evaluate(([date, table]) => { commit({ name: "Quillfeather", n: 2, date, tables: [table], start: 20, len: 8 }); }, [TOMORROW, TABLE]);
  await length(1)(y); assert.equal(await y.evaluate(() => [...live().values()][0].name), "Quillfeather");
  await y.evaluate(() => { undoLast(); });
  await length(2)(x); assert.equal(await x.evaluate(() => live().size), 0);
  assert.equal(await x.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith("log.v1") && localStorage[k].includes("Quillfeather")).length), 0);
  await context.close();
});
test("the guest's page: readable at every width, deletes the name after a second question", async () => {
  await b.call("host", "POST", "/api/venues/pub/events", { op: "a", prev: 0, type: "book", p: { rid: RID, name: "Murphy", n: 2, date: TOMORROW, tables: ["500"], start: 20, len: 8 } });
  const { token } = (await b.call("manager", "POST", `/api/venues/pub/guests/${RID}/link`, {})).body, page = watch(await browser.newPage());
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.goto("about:blank"); await page.goto(`${b.base}/guest.html#${token}`); await page.waitForSelector("#all:not([hidden])");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
  }
  assert.match(await page.textContent("#personal"), /Murphy/);
  await page.click("#ask"); await page.click("#sure"); await page.waitForFunction(() => /is deleted.*is cancelled/.test(document.getElementById("state").textContent));
  assert.deepEqual(errors, []);
});
