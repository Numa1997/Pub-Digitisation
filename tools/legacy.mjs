// Temporary bridge. The reservation page taken over from the source files still reads the old shape LAYOUT
// (floor-layout.json); legacyLayout makes it from venue.json, so the venue file is the only source of the
// data. The import check also uses it to compare the venue file with the source plan. The floor page no
// longer uses this file.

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
