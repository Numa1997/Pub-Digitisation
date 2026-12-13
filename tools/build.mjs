// Build: sources + one venue.json -> dist/floor.html, dist/reservations.html, dist/app.html, dist/index.html.
// Every page is one self-contained file: CSS, JS, data and fonts inline, so it opens offline.
// Usage: node tools/build.mjs [venue.json] [out-dir]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, DEFAULT_VENUE, loadVenue } from "./venue.mjs";
import { legacyLayout, legacySeats, legacyEndToWall } from "./legacy.mjs";

const src = p => readFileSync(join(ROOT, "src", p), "utf8");
/* JSON that is safe inside a <script> element */
const js = v => JSON.stringify(v).replace(/<\//g, "<\\/");   // U+2028 and U+2029 are legal in JS strings since ES2019
/* replace every placeholder; a function as replacement keeps "$" in the data literal */
const fill = (text, map) => Object.entries(map).reduce((t, [k, v]) => {
  if (!t.includes(k)) throw new Error(`placeholder ${k} missing`); return t.split(k).join(v); }, text);

/* The two typefaces of the design, embedded as base64 WOFF2 (latin subset, SIL Open Font License). */
const FONT_FACES = [
  { family: "Instrument Serif", weight: 400, file: "instrument-serif-latin-400-normal.woff2" },
  { family: "IBM Plex Sans", weight: 400, file: "ibm-plex-sans-latin-400-normal.woff2" },
  { family: "IBM Plex Sans", weight: 500, file: "ibm-plex-sans-latin-500-normal.woff2" },
  { family: "IBM Plex Sans", weight: 600, file: "ibm-plex-sans-latin-600-normal.woff2" },
];
export function fontsStyle() {
  const face = f => `@font-face{font-family:"${f.family}";font-style:normal;font-weight:${f.weight};font-display:swap;` +
    `src:url(data:font/woff2;base64,${readFileSync(join(ROOT, "src/shared/fonts", f.file)).toString("base64")}) format("woff2")}`;
  return `<style>/* fonts: SIL Open Font License, see src/shared/fonts */\n${FONT_FACES.map(face).join("\n")}\n</style>`;
}

/* An engine module as a script: its exports become the members of one constant, e.g. `const Engine = {...}`.
   The module has no imports, so stripping its single export list is all it takes. */
export function inlineModule(path, name) {
  const text = readFileSync(join(ROOT, path), "utf8"), list = /^export \{([^}]*)\};?\s*$/m;
  if (!list.test(text) || /^\s*(import|export (?!\{))/m.test(text)) throw new Error(`${path}: expected no imports and one export list`);
  return `const ${name} = (() => {\n${text.replace(list, "return {$1};")}\n})();`;
}
/* The part of venue.json the reservation engine reads: no drawing. */
export const engineVenue = v => ({ id: v.id, hours: v.hours, sections: v.sections, combinations: v.combinations ?? [],
  tables: v.tables.map(({ id, chairs, extraChairs, minGuests, maxGuests }) => ({ id, chairs, extraChairs, minGuests, maxGuests })) });

export function buildPages(venue) {
  const fonts = fontsStyle(), layout = js(legacyLayout(venue)), seats = js(legacySeats(venue));
  const floor = fill(src("floor/floor.html"), { "<!--FONTS-->": fonts, "__LAYOUT__": layout, "__SEATS__": seats, "__END_TO_WALL__": js(legacyEndToWall(venue)) });
  const core = fill(src("reservations/core.js"), { "__LAYOUT__": layout, "__VENUE__": js(engineVenue(venue)), "__ENGINE__": inlineModule("src/engine/engine.mjs", "Engine") });
  const reservations = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reservations</title>
${fonts}
</head>
<body>
<script>
${core}
</script>
${src("reservations/app.html")}
</body>
</html>
`;
  const title = `${venue.name}: floor and reservations`.replace(/[<&]/g, c => ({ "<": "&lt;", "&": "&amp;" })[c]);
  const app = fill(src("app/shell.html"), { "<!--FONTS-->": fonts, "__TITLE__": title, "__PAGES__": js({ floor, res: reservations }) });
  const index = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{font:400 17px/1.5 system-ui,sans-serif;margin:2rem;color:#2a1f16;background:#efe8dc}a{color:#1f5a3d}</style></head>
<body><h1>${title}</h1><ul>
<li><a href="app.html">app.html</a>: floor plan and reservations together</li>
<li><a href="floor.html">floor.html</a>: the floor plan alone</li>
<li><a href="reservations.html">reservations.html</a>: the reservation app alone</li>
</ul></body></html>
`;
  return { "floor.html": floor, "reservations.html": reservations, "app.html": app, "index.html": index };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [venuePath = DEFAULT_VENUE, out = join(ROOT, "dist")] = process.argv.slice(2);
  const { venue, errors } = loadVenue(resolve(venuePath));
  if (errors.length) { console.error(`venue file ${venuePath} is not valid:\n  ` + errors.join("\n  ")); process.exit(1); }
  mkdirSync(out, { recursive: true });
  const pages = buildPages(venue);
  for (const [name, html] of Object.entries(pages)) writeFileSync(join(out, name), html);
  console.log(`built ${Object.entries(pages).map(([n, h]) => `${n} ${Math.round(h.length / 1024)} KB`).join(", ")} -> ${out}`);
}
