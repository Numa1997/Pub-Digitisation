// Screenshots of every page at every check width, for a person to look at: node checks/shots.mjs [out-dir]
// Run the build first (make build). Writes <page>-<width>.png.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { returning } from "./visitor.mjs";
import { ROOT } from "../tools/venue.mjs";

const WIDTHS = [[390, 844], [844, 390], [1100, 800], [1440, 900]];
const PAGES = ["index.html", "floor.html", "reservations.html", "app.html"];
const SETTLE_MS = 1200, SCALE = 2;   // device pixel ratio of the pictures
const out = process.argv[2] ?? join(ROOT, "shots");
mkdirSync(out, { recursive: true });
const browser = returning(await chromium.launch());
for (const name of PAGES) for (const [width, height] of WIDTHS) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: SCALE });
  await page.goto("file://" + join(ROOT, "dist", name)); await page.waitForTimeout(SETTLE_MS);
  await page.screenshot({ path: join(out, `${name.replace(".html", "")}-${width}.png`) });
  await page.close();
}
await browser.close();
console.log(`${PAGES.length * WIDTHS.length} screenshots in ${out}`);
