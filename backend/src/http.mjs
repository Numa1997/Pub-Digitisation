/* Answers and request checks shared by every route. */

/* ---- tunable constants ---- */
const MAX_BODY_BYTES = 8192;             // the largest event is well under 1 kB
const SECURITY_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

/* a refusal that may be shown to the sender: status, a short code, and data that explains it */
class Refusal extends Error {
  constructor(status, code, data = {}, headers = {}) { super(code); Object.assign(this, { status, code, data, headers }); }
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { ...SECURITY_HEADERS, ...headers } });
const refuse = r => json({ error: r.code, ...r.data }, r.status, r.headers);

/* A change must come from our own pages. A browser always names the page's origin on a change, and another site
   cannot send this content type without asking first, which is never granted. */
function checkOrigin(request, required = false) {
  const origin = request.headers.get("origin");
  if (origin === null ? required : origin !== new URL(request.url).origin) throw new Refusal(403, "wrong-origin");
}
/* the body as an object, read no further than the size limit */
async function readJson(request) {
  checkOrigin(request);
  if (!/^application\/json\b/i.test(request.headers.get("content-type") ?? "")) throw new Refusal(415, "json-only");
  const chunks = []; let size = 0;
  for await (const part of request.body ?? []) {
    size += part.byteLength;
    if (size > MAX_BODY_BYTES) throw new Refusal(413, "too-large");
    chunks.push(part);
  }
  let body; try { body = JSON.parse(await new Blob(chunks).text()); } catch { throw new Refusal(400, "bad-json"); }
  if (body === null || typeof body !== "object" || Array.isArray(body)) throw new Refusal(400, "bad-json");
  return body;
}
/* one count against a rate limit; the counters are approximate and kept per Cloudflare location */
async function limit(binding, key) {
  const { success } = await binding.limit({ key });
  if (!success) throw new Refusal(429, "too-many-requests", {}, { "retry-after": "60" });
}

export { Refusal, json, refuse, checkOrigin, readJson, limit, SECURITY_HEADERS };
