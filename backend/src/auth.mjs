/* Who is asking, and what may they do here. Cloudflare Access signs the person in and adds a signed token to every
   request; this file checks the signature and then looks the address up among the members of the venue. */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { Refusal } from "./http.mjs";

/* What each role may do. A role that is not listed for an action cannot do it. */
const MAY = {
  "read":   ["host", "manager", "owner"],
  "change": ["host", "manager", "owner"],
  "guests": ["manager", "owner"],        // see a guest's record, hand out a guest link, erase a name
  "staff":  ["owner"],                   // add, change and remove members
};

/* ---- tunable constants ---- */
const KEY_REFETCH = 60000;               // ms: an unknown key id makes the keys be fetched again at most this often
const CLOCK_TOLERANCE = 30;              // seconds of difference between Cloudflare's clock and ours

const keySets = new Map();               // Access's public keys per team, fetched once and renewed by the library
const keysOf = team => { if (!keySets.has(team)) keySets.set(team, createRemoteJWKSet(new URL(team + "/cdn-cgi/access/certs"), { cooldownDuration: KEY_REFETCH })); return keySets.get(team); };

/* the address of the signed-in person, or a refusal; an unfinished configuration refuses everybody */
async function signedIn(request, env) {
  if (!env.TEAM_DOMAIN || !env.POLICY_AUD) throw new Refusal(503, "not-configured");
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw new Refusal(401, "sign-in");
  let claims;
  try { claims = (await jwtVerify(token, keysOf(env.TEAM_DOMAIN), { issuer: env.TEAM_DOMAIN, audience: env.POLICY_AUD, algorithms: ["RS256"], requiredClaims: ["exp"], clockTolerance: CLOCK_TOLERANCE })).payload; }
  catch (e) { console.warn(JSON.stringify({ event: "token-refused", reason: e.code ?? e.name })); throw new Refusal(401, "sign-in"); }
  if (typeof claims.email !== "string" || !claims.email) throw new Refusal(401, "sign-in");
  return claims.email.toLowerCase();
}
/* The member behind an address, read from the database on every request, so that a removal works at once.
   Somebody who is not a member gets the same answer as for a venue that does not exist. */
async function member(env, venue, email, action) {
  const m = await env.DB.prepare("SELECT id, role FROM members WHERE venue = ? AND email = ?").bind(venue, email).first();
  if (!m) throw new Refusal(404, "not-found");
  if (!MAY[action].includes(m.role)) throw new Refusal(403, "role", { role: m.role });
  return { id: m.id, role: m.role };
}

export { signedIn, member, MAY };
