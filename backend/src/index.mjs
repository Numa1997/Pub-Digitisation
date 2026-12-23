/* The Worker: Cloudflare runs this file for every request to /api/ and once a day. It finds out who is asking,
   whether they may, and hands the request to the file that does the work. Anything not listed here is refused. */
import * as Engine from "../../src/engine/engine.mjs";
import { VENUES } from "../venues.mjs";
import { Refusal, json, refuse, checkOrigin, readJson, limit } from "./http.mjs";
import { signedIn, member, MAY } from "./auth.mjs";
import * as valid from "./validate.mjs";
import { readLog, append } from "./bookings.mjs";
import { record, makeLink, guestOf, erase, eraseOld } from "./guests.mjs";
import * as staff from "./staff.mjs";
import { bookPublic } from "./public.mjs";
import { Doorbell, doorbell, ring } from "./doorbell.mjs";

const SERVED = new Map(VENUES.map(v => [v.id, { venue: v, M: Engine.model(v) }]));

/* Staff routes: method, path after /api/venues/<venue>, the right it needs (auth.mjs, MAY), and the work.
   A route cannot be added without naming a right. x = {request, env, ctx, M, venue, who, part, url}. */
const STAFF_ROUTES = [
  ["GET", /^\/log$/, "read", async x => json(await readLog(x.env, x.venue.id, valid.whole(Number(x.url.searchParams.get("after") ?? 0), "after")))],
  ["GET", /^\/live$/, "read", x => {
    checkOrigin(x.request, true);
    if (x.request.headers.get("upgrade")?.toLowerCase() !== "websocket") throw new Refusal(426, "websocket-only");
    return doorbell(x.env, x.venue.id).fetch(x.request);
  }],
  ["POST", /^\/events$/, "change", async x => {
    const done = await append(x.env, x.M, x.venue.id, valid.change(await readJson(x.request)), x.who);
    x.ctx.waitUntil(ring(x.env, x.venue.id));
    return json(done, done.repeated ? 200 : 201);
  }],
  ["GET", /^\/guests\/([\w-]{1,64})$/, "guests", async x => json(await record(x.env, x.M, x.venue, x.part))],
  ["DELETE", /^\/guests\/([\w-]{1,64})$/, "guests", async x => {
    checkOrigin(x.request);
    const done = await erase(x.env, x.M, x.venue.id, x.part, x.who);
    x.ctx.waitUntil(ring(x.env, x.venue.id));
    return json(done);
  }],
  ["POST", /^\/guests\/([\w-]{1,64})\/link$/, "guests", async x => { await readJson(x.request); return json({ token: await makeLink(x.env, x.venue.id, x.part, x.who) }, 201); }],
  ["GET", /^\/staff$/, "staff", async x => json({ members: await staff.list(x.env, x.venue.id) })],
  ["POST", /^\/staff$/, "staff", async x => { const b = await readJson(x.request); return json(await staff.add(x.env, x.venue.id, valid.email(b.email), valid.role(b.role), x.who), 201); }],
  ["PUT", /^\/staff\/([\w-]{1,64})$/, "staff", async x => json(await staff.change(x.env, x.venue.id, x.part, valid.role((await readJson(x.request)).role), x.who))],
  ["DELETE", /^\/staff\/([\w-]{1,64})$/, "staff", async x => { checkOrigin(x.request); return json(await staff.change(x.env, x.venue.id, x.part, null, x.who)); }],
];

/* requests that need no sign-in: a guest's private link, and the booking form while it is switched on */
async function publicRoute(request, env, ctx, url) {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown", key = request.method + " " + url.pathname;
  await limit(env.PUBLIC_LIMIT, address);
  if (key === "GET /api/public/guest" || key === "DELETE /api/public/guest") {
    checkOrigin(request);
    const g = await guestOf(env, request), { venue, M } = SERVED.get(g.venue) ?? {};
    if (!venue) throw new Refusal(404, "not-found");
    if (request.method === "GET") return json(await record(env, M, venue, g.rid));
    const done = await erase(env, M, g.venue, g.rid, { id: "guest", role: "guest" });
    ctx.waitUntil(ring(env, g.venue));
    return json(done);
  }
  const at = SERVED.get(/^POST \/api\/public\/venues\/([\w-]+)\/book$/.exec(key)?.[1]);
  if (!at) throw new Refusal(404, "not-found");
  const done = await bookPublic(env, at.M, at.venue.id, await readJson(request), address);
  ctx.waitUntil(ring(env, at.venue.id));
  return json(done, 201);
}
async function route(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/public/")) return publicRoute(request, env, ctx, url);
  const email = await signedIn(request, env);
  await limit(env.STAFF_LIMIT, email);
  if (request.method === "GET" && url.pathname === "/api/me") {
    const { results } = await env.DB.prepare("SELECT venue, id, role FROM members WHERE email = ?").bind(email).all();
    return json({ venues: results.filter(m => SERVED.has(m.venue)).map(m => ({ ...m, name: SERVED.get(m.venue).venue.name, may: Object.keys(MAY).filter(a => MAY[a].includes(m.role)) })) });
  }
  const [, id, rest] = /^\/api\/venues\/([\w-]+)(\/.*)$/.exec(url.pathname) ?? [];
  const at = SERVED.get(id), hit = at && STAFF_ROUTES.find(([method, path]) => method === request.method && path.test(rest));
  if (!hit) throw new Refusal(404, "not-found");
  const [, path, right, work] = hit;
  return work({ request, env, ctx, url, ...at, who: await member(env, id, email, right), part: path.exec(rest)[1] });
}

export { Doorbell };
export default {
  async fetch(request, env, ctx) {
    try { return await route(request, env, ctx); }
    catch (e) {
      if (e instanceof Refusal) return refuse(e);
      const ref = crypto.randomUUID();           // the sender sees only this number; the cause stays in our own logs
      console.error(JSON.stringify({ event: "failed", ref, method: request.method, reason: e.message }));
      return refuse(new Refusal(500, "failed", { ref }));
    }
  },
  async scheduled(controller, env) {
    for (const { venue, M } of SERVED.values()) {
      const erased = await eraseOld(env, venue.id, M);
      console.log(JSON.stringify({ event: "names-erased", venue: venue.id, erased }));
      if (erased) await ring(env, venue.id);
    }
  },
};
