// Checks the documentation against the code: node checks/docs.mjs   (make check runs it)
//  docs-dictionary: docs/guide.md has a section per code file; every function the file defines has an
//    entry there, and every entry names something the file defines. A renamed, added or removed function
//    fails this check until the guide says the same.
//  docs-example: docs/example/venue.json, the worked example of docs/new-venue.md, passes the schema and
//    the section rules; every JSON block in docs/new-venue.md parses.
// One line per check, as in checks/run.mjs. Exit code 1 on any failure.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, loadVenue } from "../tools/venue.mjs";

/* ---- tunable constants ---- */
const GUIDE = "docs/guide.md";
const HOWTO = "docs/new-venue.md";
const EXAMPLE = "docs/example/venue.json";
/* the code the guide walks through; each needs its own section */
const CODE_FILES = ["tools/venue.mjs", "src/engine/engine.mjs", "src/floor/engine.mjs", "src/floor/draw.mjs", "src/floor/floor.html", "src/reservations/core.js",
  "src/reservations/app.html", "src/home/home.html", "tools/build.mjs", "tools/legacy.mjs", "tools/make-venue.mjs",
  "checks/run.mjs", "checks/geometry.mjs", "checks/reservations.mjs", "checks/tutorial.mjs", "checks/home.mjs", "checks/visitor.mjs", "checks/shots.mjs", "checks/docs.mjs",
  "backend/connect.mjs", "backend/adapter/store.mjs", "backend/restore.mjs", "backend/release.mjs", ...["index", "auth", "bookings", "guests", "public", "staff", "validate", "http", "doorbell", "errors", "backup"].map(f => `backend/src/${f}.mjs`)];
/* A function in the code: a function statement, or an arrow function assigned to a name that has no dot before it
   (so `el.onclick = () =>` is not a function of the file). */
const DEFINITION = /(?<![.\w$])(?:function\s+([A-Za-z_$][\w$]*)\s*\(|([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>)/g;
const FILE_HEADING = /^### `([^`]+)`\s*$/;          // a file's section in the guide's dictionary
const ENTRY = /\*\*`([A-Za-z_$][\w$.]*)`\*\*/g;    // an entry key: **`name`**

const read = p => readFileSync(join(ROOT, p), "utf8");
const esc = s => s.replace(/[$.]/g, "\\$&");
const results = [];
const record = (check, summary, failures) => results.push({ check, summary, failures });

/* ---- the dictionary ---- */
{
  const f = [], sections = new Map();
  let cur = null;
  for (const line of read(GUIDE).split("\n")) {
    const h = line.match(FILE_HEADING);
    if (h) { cur = h[1]; sections.set(cur, new Set()); continue; }
    if (/^##? /.test(line)) cur = null;                 // a higher heading ends the dictionary part
    if (cur) for (const m of line.matchAll(ENTRY)) sections.get(cur).add(m[1]);
  }
  let entries = 0, defined = 0;
  for (const [file, keys] of sections) {
    if (!existsSync(join(ROOT, file))) { f.push(`${file}: no such file`); continue; }
    const text = read(file), names = new Set([...text.matchAll(DEFINITION)].map(m => m[1] ?? m[2]));
    defined += names.size; entries += keys.size;
    names.forEach(n => { if (!keys.has(n)) f.push(`${file}: function ${n} has no entry in ${GUIDE}`); });
    keys.forEach(k => {
      const last = k.split(".").pop();                  // Store.get: the method get inside Store
      const decl = new RegExp(`(?:function\\s+|(?:const|let|var)\\s+|[\\s,{(.]|^)${esc(last)}\\s*(?:\\(|[:=])`, "m");
      if (!names.has(k) && !decl.test(text)) f.push(`${file}: the guide's entry ${k} names nothing defined in this file`);
    });
  }
  CODE_FILES.filter(p => !sections.has(p)).forEach(p => f.push(`${p}: no section in ${GUIDE}`));
  record("docs-dictionary", `${GUIDE}: ${entries} entries for ${sections.size} files against ${defined} functions defined in them: each function needs an entry, each entry must name something defined in its file`, f);
}

/* ---- the example venue of the how-to ---- */
{
  const f = [];
  const { venue, errors } = loadVenue(join(ROOT, EXAMPLE));
  errors.forEach(e => f.push(`${EXAMPLE}: ${e}`));
  const blocks = [...read(HOWTO).matchAll(/```json\n([\s\S]*?)```/g)].map(m => m[1]);
  blocks.forEach((b, i) => { try { JSON.parse(b); } catch (e) { f.push(`${HOWTO}: JSON block ${i + 1} does not parse: ${e.message}`); } });
  record("docs-example", `${EXAMPLE} against the schema and the section rules (${venue.tables.length} tables, ${venue.sections.length} sections); ${blocks.length} JSON blocks in ${HOWTO} must parse`, f);
}

let bad = 0;
for (const r of results) {
  console.log(`${r.failures.length ? "FAIL " : "PASS "} ${r.check}: ${r.summary}`);
  r.failures.forEach(m => console.log(`      ${m}`));
  if (r.failures.length) bad++;
}
console.log(bad ? `\n${bad} of ${results.length} docs checks FAIL` : `\nall ${results.length} docs checks pass`);
process.exitCode = bad ? 1 : 0;
