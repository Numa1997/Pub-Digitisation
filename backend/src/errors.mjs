/* The notebook of refused and failed requests (table "errors"): a short reference number, the time, the route and
   the reason. The same number is shown to the sender, so that a report can be matched to a line. */

/* ---- tunable constants ---- */
const PER_MINUTE = 20;                   // lines written per minute at most
const KEPT_DAYS = 30;
const PATHS = [/^\/api\/(me|version)$/, /^\/api\/public\/(guest|venues\/[\w-]{1,40}\/book)$/,
  /^\/api\/venues\/[\w-]{1,40}\/(log|live|events|staff|backup|guests)(\/|$)/];

const newRef = () => crypto.randomUUID().slice(0, 8);
/* the route without anything a sender could choose: ids become ":id", unknown paths are only called "other" */
function routeOf(request) {
  const path = new URL(request.url).pathname;
  const known = PATHS.some(p => p.test(path)) ? path.replace(/\/(guests|staff)\/[^/]+/, "/$1/:id") : "other";
  return `${request.method.slice(0, 8)} ${known}`;
}
async function note(env, request, ref, status, reason) {
  const now = Date.now();
  try {
    await env.DB.prepare(`INSERT INTO errors (ref, at, route, status, reason) SELECT ?1, ?2, ?3, ?4, ?5
      WHERE (SELECT COUNT(*) FROM errors WHERE at > ?6) < ?7`)
      .bind(ref, new Date(now).toISOString(), routeOf(request), status, reason.slice(0, 200), new Date(now - 60000).toISOString(), PER_MINUTE).run();
  } catch (e) { console.error(JSON.stringify({ event: "note-failed", ref, reason: e.message })); }
}
const forget = env => env.DB.prepare("DELETE FROM errors WHERE at < ?").bind(new Date(Date.now() - KEPT_DAYS * 864e5).toISOString()).run();

export { newRef, routeOf, note, forget };
