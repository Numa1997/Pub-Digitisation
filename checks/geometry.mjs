// Plane geometry for the checks, written apart from the floor engine so that a mistake in the engine's own
// geometry cannot pass both: rotated rectangles, circles and wall segments, with the separating-axis test.
// A rectangle is {cx, cy, hw, hh, th} (half sizes along its own axes, turned by th radians); a circle {cx, cy, r}.

/* the corners of a rectangle */
function corners(R) {
  const c = Math.cos(R.th ?? 0), s = Math.sin(R.th ?? 0);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [R.cx + a * R.hw * c - b * R.hh * s, R.cy + a * R.hw * s + b * R.hh * c]);
}
/* how deep two convex polygons overlap: > 0 overlap, <= 0 apart (minus the gap along the best axis) */
function overlapDepth(P, Q) {
  let depth = Infinity;
  for (const poly of [P, Q]) for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length], len = Math.hypot(bx - ax, by - ay);
    if (len === 0) continue;
    const nx = -(by - ay) / len, ny = (bx - ax) / len, proj = pts => pts.map(([x, y]) => x * nx + y * ny);
    const p = proj(P), q = proj(Q), o = Math.min(Math.max(...p), Math.max(...q)) - Math.max(Math.min(...p), Math.min(...q));
    depth = Math.min(depth, o);
  }
  return depth;
}
/* distance from a point to a rectangle (0 inside) */
function pointRect(x, y, R) {
  const c = Math.cos(R.th ?? 0), s = Math.sin(R.th ?? 0), dx = x - R.cx, dy = y - R.cy;
  const u = Math.abs(dx * c + dy * s) - R.hw, v = Math.abs(-dx * s + dy * c) - R.hh;
  return Math.hypot(Math.max(u, 0), Math.max(v, 0));
}
/* distance from a point to a segment */
function pointSeg(x, y, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
/* distance from a rectangle to a segment (0 when they cross) */
function rectSeg(R, a, b) {
  if (overlapDepth(corners(R), [a, b]) > 0) return 0;
  return Math.min(...corners(R).map(([x, y]) => pointSeg(x, y, a, b)), pointRect(a[0], a[1], R), pointRect(b[0], b[1], R));
}
/* how deep two shapes (rectangles or circles) overlap; > 0 means they overlap */
function shapesOverlap(A, B) {
  const circ = x => x.r !== undefined;
  if (circ(A) && circ(B)) return A.r + B.r - Math.hypot(A.cx - B.cx, A.cy - B.cy);
  if (circ(A)) return A.r - pointRect(A.cx, A.cy, B);
  if (circ(B)) return shapesOverlap(B, A);
  return overlapDepth(corners(A), corners(B));
}
/* distance from a shape to a segment */
const shapeSeg = (A, a, b) => A.r !== undefined ? pointSeg(A.cx, A.cy, a, b) - A.r : rectSeg(A, a, b);

export { corners, overlapDepth, pointRect, pointSeg, rectSeg, shapesOverlap, shapeSeg };
