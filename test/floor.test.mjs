// Unit tests of the floor engine: node --test test/   (or: make test)
import { test } from "node:test";
import assert from "node:assert/strict";
import * as F from "../src/floor/engine.mjs";
import { DEFAULT_VENUE, readJSON, totals, sectionTotals } from "../tools/venue.mjs";

/* ---- tunable constants ---- */
const CHAIR_R = 4.2;     // the overlap check's chair footprint, plan units

const pub = readJSON(DEFAULT_VENUE), L = F.layout(pub);
const count = (x, ex) => x.chairs.filter(c => c.ex === ex).length;
/* a small invented venue: one room 200 x 100 units, the same furniture as the pub */
const room = (tables, extra = {}) => ({
  id: "toy", name: "Toy", sections: [{ id: "a", name: "A", tables: tables.map(t => t.id) }],
  drawing: { furniture: pub.drawing.furniture, walls: [{ t: 8, pts: [[0, 0], [200, 0], [200, 100], [0, 100], [0, 0]] }], ...extra },
  tables: tables.map(t => ({ kind: "table", extraChairs: 0, ...t })),
});
const one = (t, extra) => F.layout(room([{ id: "1", ...t }], extra)).tables[0];

test("every placed pub table draws exactly c chairs and e extra chairs", () => {
  L.tables.filter(x => x.placed && x.n !== null && !x.stool).forEach(x => {
    assert.equal(count(x, false), x.n, `${x.id} chairs`); assert.equal(count(x, true), x.e, `${x.id} extra`); });
});

test("the pub layout settles and no two chairs of different tables overlap", () => {
  assert.ok(L.settled);
  const all = L.tables.flatMap(x => x.chairs.map(c => ({ ...c, id: x.id })));
  all.forEach((a, i) => all.slice(i + 1).forEach(b => { if (a.id !== b.id) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 2 * CHAIR_R, `${a.id} and ${b.id}`); }));
});

test("the engine's totals equal the venue tools' totals, per section and in all", () => {
  const strip = ({ notOnPlan, ...t }) => t;
  assert.deepEqual(strip(F.totals(pub)), totals(pub));
  assert.deepEqual(F.sectionTotals(pub).map(strip), sectionTotals(pub));
  assert.deepEqual(F.totals(pub).notOnPlan, ["215"]);
});

test("a table in the open takes its chairs on the long sides", () => {
  const x = one({ chairs: 4, pos: { x: 100, y: 50, rot: 0 } });
  assert.equal(x.chairs.length, 4); assert.ok(x.chairs.every(c => Math.abs(c.y - 50) > 10 && !c.bench));
});

test("a long side against a wall is a bench, or chairs when the venue says so", () => {
  const nearWall = { chairs: 4, pos: { x: 100, y: 20, rot: 0 } };   // top wall face at y = 4
  assert.equal(one(nearWall).chairs.filter(c => c.bench).length, 2);
  assert.equal(one({ ...nearWall, wallSide: "chairs" }).chairs.filter(c => c.bench).length, 0);
});

test("a bench never crosses the wall face", () => {
  const x = one({ chairs: 4, pos: { x: 100, y: 19, rot: 0 } }), wall = F.layout(room([{ id: "1", chairs: 4, pos: { x: 100, y: 19, rot: 0 } }])).wall;
  x.chairs.filter(c => c.bench).forEach(c => assert.ok(wall(c.x, c.y) >= c.d / 2 - 1e-9));
});

test("five seats put the odd chair on an end; endChair 'wall' picks the end nearer the wall", () => {
  const open = one({ chairs: 5, pos: { x: 40, y: 50, rot: 0 } }), wall = one({ chairs: 5, pos: { x: 40, y: 50, rot: 0 }, endChair: "wall" });
  const endX = x => x.chairs.find(c => Math.abs(c.y - 50) < 1).x;
  assert.ok(endX(open) > 40, "default: the roomier end, away from the left wall");
  assert.ok(endX(wall) < 40, "wall: the end facing the left wall");
});

test("extra chairs take the free short ends first", () => {
  const x = one({ chairs: 4, extraChairs: 2, pos: { x: 100, y: 50, rot: 0 } });
  assert.equal(x.chairs.filter(c => c.ex && Math.abs(c.y - 50) < 1).length, 2);
});

test("a long table grows away from a wall and never through it", () => {
  const x = one({ chairs: 10, pos: { x: 30, y: 50, rot: 0 } });
  assert.ok(x.body.cx > 30, "centre moved away from the left wall");
  assert.ok(x.body.cx - x.body.hw >= 4, "left end inside the room");
});

test("a table with less room than its chairs need is drawn to fit and its chairs move closer", () => {
  const x = one({ chairs: 12, pos: { x: 100, y: 50, rot: 0 } }, { piers: [[50, 40, 6, 20], [144, 40, 6, 20]] });
  assert.ok(x.body.cx - x.body.hw >= 56 && x.body.cx + x.body.hw <= 144, "between the piers");
  assert.equal(count(x, false), 12);
});

test("parts sets the minimum length and the seams", () => {
  const x = one({ chairs: 4, parts: 3, pos: { x: 100, y: 50, rot: 0 } });
  assert.equal(x.parts, 3); assert.equal(x.length, 3 * pub.drawing.furniture.table.long);
});

test("round tables spread chairs evenly; an extra chair keeps its distance where it can", () => {
  const x = one({ kind: "round", chairs: 3, extraChairs: 1, pos: { x: 100, y: 50 } });
  const ang = x.chairs.map(c => Math.atan2(c.y - 50, c.x - 100));
  const gap = (a, b) => Math.abs(((a - b) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
  ang.slice(0, 3).forEach((a, i) => assert.ok(Math.abs(gap(a, ang[(i + 1) % 3]) - 2 * Math.PI / 3) < 1e-9));
  ang.slice(0, 3).forEach(a => assert.ok(gap(a, ang[3]) >= F.K.extraMinAngle * Math.PI / 180 - 1e-9));
  const y = one({ kind: "round", chairs: 4, extraChairs: 1, pos: { x: 100, y: 50 } }), b = y.chairs.map(c => Math.atan2(c.y - 50, c.x - 100));
  b.slice(0, 4).forEach(a => assert.ok(gap(a, b[4]) >= Math.PI / 4 - 1e-9, "no room for 50 degrees: midway between two chairs"));
  const z = one({ kind: "round", chairs: 4, extraChairs: 2, pos: { x: 100, y: 50 } }), c = z.chairs.slice(4);
  assert.ok(Math.hypot(c[0].x - c[1].x, c[0].y - c[1].y) > 1, "two extra chairs never share a spot");
});
