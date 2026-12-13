// Reading, checking and summing a venue file. Used by the build and by the checks.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DEFAULT_VENUE = join(ROOT, "venues/pub/venue.json");
export const SCHEMA_PATH = join(ROOT, "schema/venue.schema.json");

export const readJSON = p => JSON.parse(readFileSync(p, "utf8"));

/* Schema check: returns a list of messages, empty when the file is valid. */
export function schemaErrors(venue) {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const ok = ajv.validate(readJSON(SCHEMA_PATH), venue);
  return ok ? [] : ajv.errors.map(e => `${e.instancePath || "/"} ${e.message}${e.params?.allowedValues ? " " + JSON.stringify(e.params.allowedValues) : ""}`);
}

/* Rules a JSON Schema cannot express: ids unique, every table in exactly one section, at most one bar section, zones exist. */
export function ruleErrors(venue) {
  const out = [], ids = venue.tables.map(t => t.id);
  const count = (list, x) => list.filter(y => y === x).length;
  ids.filter((id, i) => ids.indexOf(id) !== i).forEach(id => out.push(`table ${id} appears twice`));
  const inSections = venue.sections.flatMap(s => s.tables);
  inSections.filter(id => !ids.includes(id)).forEach(id => out.push(`section lists table ${id}, which does not exist`));
  ids.forEach(id => { const k = count(inSections, id); if (k !== 1) out.push(`table ${id} is in ${k} sections, must be in exactly 1`); });
  const bars = venue.sections.filter(s => s.bar).map(s => s.id); if (bars.length > 1) out.push(`sections ${bars.join(", ")} are all marked bar; at most one may be`);
  const zones = new Set(venue.drawing.zones.map(z => z.id));
  venue.tables.filter(t => t.zone !== null && !zones.has(t.zone)).forEach(t => out.push(`table ${t.id}: zone ${t.zone} is not in drawing.zones`));
  venue.tables.filter(t => (t.pos === null) !== (t.zone === null)).forEach(t => out.push(`table ${t.id}: pos and zone must both be set or both be null`));
  const combos = venue.combinations ?? [], key = x => [...x.tables].sort().join("+");
  combos.forEach(x => x.tables.filter(id => !ids.includes(id)).forEach(id => out.push(`combination ${x.tables.join("+")} names table ${id}, which does not exist`)));
  combos.map(key).filter((k, i, a) => a.indexOf(k) !== i).forEach(k => out.push(`combination ${k} is listed twice`));
  combos.filter(x => x.minGuests && x.maxGuests && x.minGuests > x.maxGuests).forEach(x => out.push(`combination ${x.tables.join("+")}: minGuests > maxGuests`));
  venue.tables.filter(t => t.minGuests && t.maxGuests && t.minGuests > t.maxGuests).forEach(t => out.push(`table ${t.id}: minGuests > maxGuests`));
  return out;
}

export function loadVenue(path = DEFAULT_VENUE) {
  const venue = readJSON(path), errors = [...schemaErrors(venue)];
  if (!errors.length) errors.push(...ruleErrors(venue));
  return { venue, errors };
}

/* Totals. c and e are the capacity and extra-chair vectors; unknown counts are left out and counted apart. */
const sumBy = (list, f) => list.reduce((a, x) => a + f(x), 0);
export function totals(venue, ids = venue.tables.map(t => t.id)) {
  const set = new Set(ids), list = venue.tables.filter(t => set.has(t.id));
  const known = list.filter(t => t.chairs !== null);
  const chairs = sumBy(known, t => t.chairs), extra = sumBy(known, t => t.extraChairs ?? 0);
  return { tables: list.length, known: known.length, unknown: list.length - known.length, chairs, extra, maxGuests: chairs + extra };
}
export const sectionTotals = venue => venue.sections.map(s => ({ id: s.id, name: s.name, ...totals(venue, s.tables) }));

/* JSON with short arrays and objects kept on one line, so a table or a wall reads as one line. */
export function pretty(v, ind = "", width = 160) {
  const flat = JSON.stringify(v);
  if (flat.length + ind.length <= width || v === null || typeof v !== "object") return flat;
  const next = ind + "  ";
  if (Array.isArray(v)) return "[\n" + v.map(x => next + pretty(x, next, width)).join(",\n") + "\n" + ind + "]";
  return "{\n" + Object.entries(v).map(([k, x]) => next + JSON.stringify(k) + ": " + pretty(x, next, width)).join(",\n") + "\n" + ind + "}";
}
