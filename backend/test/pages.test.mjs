/* The pages in a real browser against the real Worker: the guest's page, and the bookings page of the project running
   on the storage adapter instead of the browser's own storage, on two screens at once. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { ROOT } from "../../tools/venue.mjs";
import { buildPages, inlineModule } from "../../tools/build.mjs";
import { connect } from "../connect.mjs";
import * as Engine from "../../src/engine/engine.mjs";
import { VENUES } from "./venues.mjs";
import { startBackend } from "./harness.mjs";

/* ---- tunable constants ---- */
const SIZES = [[390, 844], [844, 390], [1100, 800], [1440, 900]];
const PATIENCE = 10000;                  // ms for a change to reach the other screen
const TOMORROW = Engine.shiftDate(new Date().toISOString().slice(0, 10), 1);
const LATER = Engine.shiftDate(TOMORROW, 30);
const TABLE = "520", RID = "r1";

const site = mkdtempSync(join(tmpdir(), "floor-plan-site-"));
let b, browser; const errors = [];
const watch = page => { page.on("console", m => { if (m.type() === "error" && !m.text().includes("409")) errors.push(m.text()); }); page.on("pageerror", e => errors.push(String(e))); return page; };

before(async () => {
  cpSync(join(ROOT, "backend/public"), site, { recursive: true });
  writeFileSync(join(site, "app.html"), connect(buildPages(VENUES[0])["app.html"], inlineModule("backend/adapter/store.mjs", "Adapter")));
  [b, browser] = await Promise.all([startBackend({ site, members: [["pub", "manager", "manager"], ["pub", "host", "host"]] }), chromium.launch()]);
});
after(async () => { await browser?.close(); await b?.stop(); rmSync(site, { recursive: true, force: true }); });

test("the bookings page on the server store: demo once, a booking, its undo and a refusal on two screens", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "cf-access-jwt-assertion": await b.token("host") } });
  const screen = async () => {
    const page = watch(await context.newPage());
    const reply = await page.goto(b.base + "/app.html?tour=off"); assert.match(reply.headers()["content-security-policy"] ?? "", /default-src 'none'/);
    await page.waitForSelector("#cover", { state: "hidden" });
    await page.waitForFunction(() => Store.waiting() === 0, null, { timeout: PATIENCE });
    assert.equal(await page.textContent(".testmark"), "Test system");
    return page;
  };
  const x = await screen(), y = await screen(), n = await x.evaluate(() => LOG.length);
  assert.ok(n > 0, "the empty server got the demo bookings");
  const length = k => page => page.waitForFunction(k => LOG.length === k && Store.waiting() === 0, k, { timeout: PATIENCE });
  await length(n)(y);
  await x.evaluate(([date, table]) => { commit({ name: "Quillfeather", n: 2, date, tables: [table], start: 20, len: 8 }); }, [LATER, TABLE]);
  await length(n + 1)(y); assert.ok(await y.evaluate(() => [...live().values()].some(p => p.name === "Quillfeather")));
  await y.evaluate(() => { undoLast(); });
  await length(n + 2)(x); assert.equal(await x.evaluate(() => [...live().values()].filter(p => p.name === "Quillfeather").length), 0);
  /* someone else takes the table a moment before this screen books it: the page takes it back and says why */
  await y.evaluate(async ([date, table]) => {
    await fetch("/api/venues/pub/events", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ op: "rival", prev: 0, type: "book", p: { rid: "rival", name: "Rival", n: 2, date, tables: [table], start: 20, len: 8 } }) });
    commit({ name: "Tooslow", n: 2, date, tables: [table], start: 20, len: 8 });
  }, [LATER, TABLE]);
  await length(n + 3)(y);
  assert.deepEqual(await y.evaluate(() => [...live().values()].map(p => p.name).filter(name => ["Rival", "Tooslow"].includes(name))), ["Rival"]);
  await y.waitForFunction(() => document.body.textContent.includes("Not saved:"), null, { timeout: PATIENCE });
  assert.equal(await x.evaluate(() => Object.keys(localStorage).filter(k => k.endsWith("log.v1")).length), 0);
  await context.close();
});
test("the guest's page: readable at every width, deletes the name after a second question", async () => {
  await b.call("host", "POST", "/api/venues/pub/events", { op: "a", prev: 0, type: "book", p: { rid: RID, name: "Murphy", n: 2, date: LATER, tables: ["500"], start: 20, len: 8 } });
  const { token } = (await b.call("manager", "POST", `/api/venues/pub/guests/${RID}/link`, {})).body;
  const page = watch(await browser.newPage({ extraHTTPHeaders: { "cf-access-jwt-assertion": await b.token("host") } }));
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.goto("about:blank"); await page.goto(`${b.base}/guest.html#${token}`); await page.waitForSelector("#all:not([hidden])");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `overflow at ${width}`);
  }
  assert.match(await page.textContent("#personal"), /Murphy/);
  await page.click("#ask"); await page.click("#sure"); await page.waitForFunction(() => /is deleted.*is cancelled/.test(document.getElementById("state").textContent));
  assert.deepEqual(errors, []);
});
