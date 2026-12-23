/* The members of a venue: who may sign in, and with which role. Only an owner reaches these functions. */
import { Refusal } from "./http.mjs";
import { adminEntry } from "./guests.mjs";

const list = async (env, venue) => (await env.DB.prepare("SELECT id, email, role FROM members WHERE venue = ? ORDER BY role, id").bind(venue).all()).results;

async function add(env, venue, email, role, who) {
  const id = "m" + crypto.randomUUID().slice(0, 8);
  try { await env.DB.batch([env.DB.prepare("INSERT INTO members (venue, id, email, role) VALUES (?, ?, ?, ?)").bind(venue, id, email, role), adminEntry(env, venue, "member-add", id, who, role)]); }
  catch (e) { if (/UNIQUE constraint failed/.test(e.message)) throw new Refusal(409, "member-exists"); throw e; }
  return { id, email, role };
}
/* Change a role (role given) or remove a member (role null). The condition in the statement keeps the last owner in
   place even when two owners act at the same moment. */
async function change(env, venue, id, role, who) {
  const safe = "venue = ?1 AND id = ?2 AND (role <> 'owner' OR ?3 = 'owner' OR (SELECT COUNT(*) FROM members WHERE venue = ?1 AND role = 'owner') > 1)";
  const [{ meta }] = await env.DB.batch([
    env.DB.prepare(role ? `UPDATE members SET role = ?3 WHERE ${safe}` : `DELETE FROM members WHERE ${safe}`).bind(venue, id, role),
    /* logged in the same transaction, and only if the statement before it changed a row */
    env.DB.prepare(`INSERT INTO admin_log (venue, seq, at, action, subject, role, actor, detail) SELECT ?1, n.seq, ?2, ?3, ?4, ?5, ?6, ?7
      FROM (SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM admin_log WHERE venue = ?1) n WHERE changes() > 0`)
      .bind(venue, new Date().toISOString(), role ? "member-role" : "member-remove", id, who.role, who.id, role),
  ]);
  if (!meta.changes) throw (await list(env, venue)).some(m => m.id === id) ? new Refusal(409, "last-owner") : new Refusal(404, "not-found");
  return { id, role };
}

export { list, add, change };
