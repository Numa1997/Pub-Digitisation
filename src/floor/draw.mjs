// Draws a venue's floor into an SVG element: rooms, walls, piers, doors, the bar, room labels, then every placed
// table with its chairs, number and seat count, as the floor engine laid them out. Used by floor.html and by the
// reservation page, so both show the same plan. Every part of the drawing in venue.json except rooms and walls
// is optional, and a missing part is simply not drawn. Pure DOM: no data of any venue lives here.

/* ---- tunable constants (plan units, or dimensionless where said) ---- */
const DRAW = {
  outsideRx: 12,       // corner radius of the outside area
  barRx: 8,            // corner radius of the bar
  tableRx: 4,          // corner radius of a rectangular table
  wallMin: 1.4,        // thinnest wall line
  wallScale: 0.42,     // drawn wall line per unit of wall thickness in the file
  chairRx: 2.4,        // largest corner radius of a seat
  backInset: 1.4,      // chair back line starts this far inside the seat's corners
};
/* sizes of the text on a table, shared by every page that draws the plan */
const SIZES = {
  number: 0.65,        // table number height, in table widths
  stoolNumber: 0.65,   // number height on a bar stool or small round table, in stool diameters: the largest that keeps
                       // the widest three-digit number inside the circle (its ink is 1.22 x 0.74 of the height in
                       // Instrument Serif, so 0.93 d / hypot(1.22, 0.74) = 0.65 d)
  count: 0.25,         // seat count height under the number, in table widths
  countGap: 0.28,      // distance from the table centre to the seat count line, in table widths
};
const NS = "http://www.w3.org/2000/svg";
const el = (n, a, p) => { const e = document.createElementNS(NS, n); for (const k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; };
const pointList = a => a.map(p => p.join(",")).join(" ");

/* the pattern that shades extra chairs; added once per SVG */
function hatch(svg) {
  if (svg.querySelector("#hatch")) return;
  const defs = el("defs", {}, svg), pat = el("pattern", { id: "hatch", width: 3, height: 3, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" }, defs);
  el("rect", { width: 3, height: 3, fill: "#e6f0e9" }, pat);
  el("line", { x1: 0, y1: 0, x2: 0, y2: 3, stroke: "#1f5a3d", "stroke-width": 1.1, opacity: .55 }, pat);
}

/* rooms, walls, piers, doors, bar and room labels. Returns the group for zoom targets (drawn under the walls). */
function architecture(svg, D) {
  const g = n => el("g", { class: n }, svg);
  if (D.outsideArea) { const [x, y, width, height] = D.outsideArea; el("rect", { x, y, width, height, rx: DRAW.outsideRx, class: "outside" }, g("o")); }
  const rooms = g("rooms"); (D.rooms ?? []).forEach(r => el("polygon", { points: pointList(r.points), class: r.service ? "service" : "room" }, rooms));
  const hits = g("hits");
  const walls = g("walls"); (D.walls ?? []).forEach(w => el("polyline", { points: pointList(w.pts), "stroke-width": Math.max(DRAW.wallMin, w.t * DRAW.wallScale), class: "wall" }, walls));
  (D.piers ?? []).forEach(([x, y, width, height]) => el("rect", { x, y, width, height, class: "pier" }, walls));
  const doors = g("doors"); (D.doors ?? []).forEach(d => d.leaves.forEach(f => { const [hx, hy] = f.hinge, [lx, ly] = f.latch, [px, py] = f.open, r = Math.hypot(px - hx, py - hy);
    const sw = ((lx - hx) * (py - hy) - (ly - hy) * (px - hx)) > 0 ? 1 : 0; el("path", { d: `M${lx},${ly} A${r},${r} 0 0 ${sw} ${px},${py}`, class: "door" }, doors); }));
  if (D.bar) { const B = D.bar, bar = g("bar"); el("rect", { x: B.x, y: B.y, width: B.w, height: B.h, rx: DRAW.barRx }, bar); el("text", { x: B.x + B.w / 2, y: B.y + B.h / 2 }, bar).textContent = "BAR"; }
  const lab = g("labels"); (D.rooms ?? []).forEach(r => { if (r.name && r.label) el("text", { x: r.label[0], y: r.label[1], class: "rlabel" }, lab).textContent = r.name; });
  return hits;
}

/* one chair: a seat, and a back line unless it is a bench cushion */
function chair(c, p) {
  const gg = el("g", { class: "chair" + (c.ex ? " ex" : "") + (c.bench ? " bench" : ""),
    transform: `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) rotate(${(c.a * 180 / Math.PI - 90).toFixed(1)})` }, p);
  el("rect", { x: -c.w / 2, y: -c.d / 2, width: c.w, height: c.d, rx: Math.min(DRAW.chairRx, c.d / 3), class: "seat" }, gg);
  if (!c.bench) el("line", { x1: -c.w / 2 + DRAW.backInset, y1: -c.d / 2, x2: c.w / 2 - DRAW.backInset, y2: -c.d / 2, class: "back" }, gg);
  return gg;
}

/* the whole plan. lay = FloorEngine.layout(venue); V = sizes of numbers and counts (SIZES).
   Returns {drawn, byId, hits, tables}: drawn lists the placed tables, each with its group g, its number and count
   text elements, and its chair groups in drawing order (regular chairs and extra chairs as laid out). */
function draw(svg, venue, lay, V) {
  hatch(svg);
  const F = venue.drawing.furniture, W = F.table.short, hits = architecture(svg, venue.drawing), tg = el("g", { class: "tables" }, svg);
  svg.style.setProperty("--shift", `${(V.countGap * W / 2).toFixed(2)}px`);
  const drawn = lay.tables.filter(x => x.placed).map(x => {
    const b = x.body, gg = el("g", { class: "t" + (x.stool ? " stool" : "") + (x.n === null ? " unknown" : ""), tabindex: 0, "data-id": x.id,
      role: "button", "aria-label": `Table ${x.id}` }, tg);
    const chairs = x.chairs.map(c => chair(c, gg));
    if (b.r !== undefined) el("circle", { cx: b.cx, cy: b.cy, r: b.r, class: "top" }, gg);
    else {
      el("rect", { x: b.cx - b.hw, y: b.cy - b.hh, width: 2 * b.hw, height: 2 * b.hh, rx: DRAW.tableRx, class: "top" }, gg);
      const along = b.hw > b.hh;                                   // seams between tables pushed together
      for (let k = 1; k < (x.parts ?? 1); k++) { const u = -x.length / 2 + k * x.length / x.parts;
        el("line", along ? { x1: b.cx + u, y1: b.cy - b.hh, x2: b.cx + u, y2: b.cy + b.hh, class: "seam" }
                         : { x1: b.cx - b.hw, y1: b.cy + u, x2: b.cx + b.hw, y2: b.cy + u, class: "seam" }, gg); }
    }
    const small = x.stool || x.kind === "stool", hasCnt = x.n !== null && !x.stool;
    const size = small ? V.stoolNumber * F.stool.d : V.number * W;
    const num = el("text", { x: b.cx, y: b.cy - (hasCnt && !small ? V.countGap * W / 2 : 0), class: "num" + (hasCnt && !small ? " withcnt" : ""), "font-size": size.toFixed(2) }, gg);
    num.textContent = x.id;
    const cnt = hasCnt && !small ? el("text", { x: b.cx, y: b.cy + V.countGap * W, class: "cnt", "font-size": (V.count * W).toFixed(2) }, gg) : null;
    if (cnt) cnt.textContent = x.e ? `${x.n} + ${x.e}` : `${x.n}`;
    return { ...x, g: gg, num, cnt, chairEls: chairs };
  });
  return { drawn, byId: Object.fromEntries(drawn.map(x => [x.id, x])), hits, tables: tg };
}

export { DRAW, SIZES, draw };
