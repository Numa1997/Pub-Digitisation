// One-off importer: floor-layout.json + seat-counts.txt -> venue.json.
// Usage: node tools/make-venue.mjs [layout.json] [seat-counts.txt] [out.json]
// It made venues/pub/venue.json. From now on that file is edited directly (answers to the open
// questions go there); this tool stays so the origin of every value can be traced and tested.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, readJSON, pretty } from "./venue.mjs";

/* "500s: 500 2+1, 510 4+1." -> {section: "500s", seats: [["500",2,1],["510",4,1]]};  "endChair wall: 450, 470." */
export function parseSeatCounts(text) {
  const sections = [], endChairWall = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim(); if (!line || line.startsWith("#")) continue;
    const m = line.match(/^([^:]+):\s*(.*?)\.?$/); if (!m) throw new Error(`cannot read line: ${line}`);
    const items = m[2].split(",").map(s => s.trim()).filter(Boolean);
    if (m[1] === "endChair wall") { endChairWall.push(...items); continue; }
    sections.push({ section: m[1], seats: items.map(it => {
      const q = it.match(/^(\S+)\s+(\d+)(?:\+(\d+))?$/); if (!q) throw new Error(`cannot read seat entry: ${it}`);
      return [q[1], +q[2], q[3] ? +q[3] : 0]; }) });
  }
  return { sections, endChairWall };
}

const OPEN_QUESTIONS = [
  { id: "wall-sides", question: "Tables against a wall: bench or chairs on the wall side?", affects: ["220", "230", "240", "280", "290", "360", "370", "600", "610", "620", "630", "640", "650", "660", "670", "680", "690", "510", "530", "540"] },
  { id: "table-210", question: "Table 210 (6 seats): which arrangement?", affects: ["210"] },
  { id: "pushed-together", question: "Are 540, 550 and 240 several tables pushed together?", affects: ["540", "550", "240"] },
  { id: "bar-tables", question: "What are 180 and 190 by the bar, and how many seats do they have?", affects: ["180", "190"] },
  { id: "outside-seats", question: "How many seats does each outside table have, and are the 20 inferred outside numbers right?" },
  { id: "small-rounds", question: "Are 520, 410, 260 and 670 small round two-seaters?", affects: ["520", "410", "260", "670"] },
  { id: "table-215", question: "Where does table 215 stand?", affects: ["215"] },
  { id: "retention", question: "How long are past bookings kept: deleted at the end of the visit, at the end of the day, or kept without names for counts?" },
  { id: "combinations", question: "Which tables may be pushed together for one party, and how many guests does each such combination take at least and at most? Until answered, venue.json lists the pairs the old code allowed (same drawn room, neither drawn as a stool, centres at most 62 units apart).", affects: [] },
  { id: "sections", question: "Are the sections the hundreds (500s, 400s, 200s, 300s, 600s, Bar, Outside) rather than the drawn rooms, and do 270-290, 360-370 and 400 belong to their hundreds?", affects: ["270", "280", "290", "360", "370", "400"] },
];

/* The combinations the old reservation code allowed by a fixed rule (core.js: same drawing zone, neither drawn
   as a stool, centres at most 62 units apart). Written out as data, flagged as unconfirmed, so the engine
   needs no distance rule and the user can edit the list. Tables without seat counts are left out. */
const OLD_PAIR_MAX_DISTANCE = 62;
function oldRuleCombinations(tables) {
  const ok = tables.filter(t => t.pos && t.kind !== "stool" && t.chairs !== null);
  return ok.flatMap((a, i) => ok.slice(i + 1).filter(b => a.zone === b.zone &&
    Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) <= OLD_PAIR_MAX_DISTANCE).map(b => ({ tables: [a.id, b.id] })));
}
/* Drawn furniture sizes, as fitted by hand in the source floor page (seat-app.html: TL, TW, RD, SMALL, CH, BENCH). */
const FURNITURE = { table: { long: 30, short: 20 }, round: { d: 22 }, stool: { d: 15 },
  chair: { w: 9, d: 7.5, gap: 1.8, pitch: 12.5 }, bench: { d: 6.5, gap: 1.2 }, wallSide: "bench" };

export function makeVenue(layout, seatText) {
  const { sections: seatSections, endChairWall } = parseSeatCounts(seatText);
  const seat = new Map(seatSections.flatMap(s => s.seats.map(([id, c, e]) => [id, [c, e]])));
  const placed = new Set(layout.tables.map(t => t.id));
  const table = t => {
    const s = seat.get(t.id), singleStool = t.kind === "stool" && t.zone === "bar";
    const [chairs, extraChairs] = s ?? (singleStool ? [1, 0] : [null, null]);
    const flags = [...(chairs === null ? ["seatsUnknown"] : []), ...(t.numberInferred ? ["numberInferred"] : []),
      ...(t.kind === "stool" && chairs > 1 ? ["shapeUnconfirmed"] : [])];
    return { id: t.id, kind: t.kind, zone: t.zone, pos: { x: t.cx, y: t.cy, ...(t.rot !== undefined ? { rot: t.rot } : {}) },
      chairs, extraChairs, ...(endChairWall.includes(t.id) ? { endChair: "wall" } : {}), marked: t.marked, ...(flags.length ? { flags } : {}) };
  };
  // tables that have seat counts but are not drawn yet (215): kind "table" is the importer's default, flagged
  const unplaced = [...seat.keys()].filter(id => !placed.has(id)).map(id => ({ id, kind: "table", zone: null, pos: null,
    chairs: seat.get(id)[0], extraChairs: seat.get(id)[1], marked: false, flags: ["notOnPlan", "shapeUnconfirmed"] }));
  const tables = [...layout.tables.map(table), ...unplaced];
  const zoneIds = z => layout.tables.filter(t => t.zone === z).map(t => t.id);
  const sections = [...seatSections.map(s => ({ id: s.section, name: s.section, tables: s.seats.map(x => x[0]) })),
    { id: "bar", name: "Bar", bar: true, tables: zoneIds("bar") }, { id: "outside", name: "Outside", tables: zoneIds("outside") }];
  const m = layout.meta, d = {};
  for (const k of ["zones", "rooms", "outsideArea", "walls", "piers", "doors", "steps", "edges", "bar", "grid"]) if (k in layout) d[k] = layout[k];
  return {
    $schema: "../../schema/venue.schema.json", schemaVersion: 1, id: "pub", name: "Pub",
    hours: { open: "11:00", close: "01:00", slotMinutes: 15 },
    units: { length: "1 unit = 1 pixel of the photographed sketch", metresPerUnit: null, frame: m.frame },
    drawing: { viewBoxExpanded: m.viewBoxExpanded, viewBoxCollapsed: m.viewBoxCollapsed, sizes: m.sizes, furniture: FURNITURE, notes: m.notes, ...d },
    sections, tables, combinations: oldRuleCombinations(tables),
    unconfirmed: [
      { path: "/name", note: "Placeholder; the pub's name was not given." },
      { path: "/hours", note: "11:00 to 01:00 in 15-minute slots, from the project instructions and core.js:7; not confirmed by the user." },
      { path: "/sections", note: "Hundreds grouping as written in the seat-count list of the project instructions; Bar and Outside are the drawn zones. See open question 'sections'." },
      { path: "/units/metresPerUnit", note: "The sketch is not to scale." },
      { path: "/combinations", note: "Pairs the old code allowed by a distance rule, not given by the user. See open question 'combinations'." },
      { path: "/drawing/furniture/wallSide", note: "Benches on wall sides, as drawn by the source floor page. See open question 'wall-sides'." },
    ],
    openQuestions: OPEN_QUESTIONS,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [lp = join(ROOT, "source/floor-layout.json"), sp = join(ROOT, "source/seat-counts.txt"), out = join(ROOT, "venues/pub/venue.json")] = process.argv.slice(2);
  const v = makeVenue(readJSON(lp), readFileSync(sp, "utf8"));
  writeFileSync(out, pretty(v) + "\n");
  console.log(`wrote ${out}: ${v.tables.length} tables, ${v.sections.length} sections`);
}
