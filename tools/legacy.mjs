// Temporary bridge. The floor page and the reservation engine taken over from the source files still read
// the old shapes LAYOUT (floor-layout.json) and SEATS ({table: [chairs, extra]}). These functions make
// both from venue.json, so the venue file is the only source of the data. The floor-engine and
// reservation-engine work replaces the old code and then deletes this file.

/* venue.json -> the LAYOUT object of floor-layout.json (placed tables only). */
export function legacyLayout(venue) {
  const d = venue.drawing;
  const meta = { name: "Floor plan", frame: venue.units.frame, viewBoxExpanded: d.viewBoxExpanded, viewBoxCollapsed: d.viewBoxCollapsed, sizes: d.sizes, notes: d.notes ?? [] };
  const pick = ["zones", "rooms", "outsideArea", "walls", "piers", "doors", "steps", "edges", "bar", "grid"];
  const tables = venue.tables.filter(t => t.pos !== null).map(t => ({
    id: t.id, zone: t.zone, kind: t.kind, cx: t.pos.x, cy: t.pos.y,
    ...(t.pos.rot !== undefined ? { rot: t.pos.rot } : {}),
    marked: t.marked ?? false,
    ...(t.flags?.includes("numberInferred") ? { numberInferred: true } : {}),
  }));
  return { meta, ...Object.fromEntries(pick.filter(k => k in d).map(k => [k, d[k]])), tables };
}

/* venue.json -> SEATS. The old code treats a stool without an entry as one seat and labels it a bar
   stool, so single-seat stools stay out of SEATS to keep its behaviour unchanged. */
export function legacySeats(venue) {
  const singleStool = t => t.kind === "stool" && t.chairs === 1 && (t.extraChairs ?? 0) === 0;
  return Object.fromEntries(venue.tables.filter(t => t.chairs !== null && !singleStool(t)).map(t => [t.id, [t.chairs, t.extraChairs ?? 0]]));
}

export const legacyEndToWall = venue => venue.tables.filter(t => t.endChair === "wall").map(t => t.id);
