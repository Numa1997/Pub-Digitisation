/* The whole book of one venue as one file, for the owner to download and keep. It holds names, notes and staff
   addresses, so it is personal data: keep it where only the owner can read it. restore.mjs turns it into SQL. */

/* every table that makes up a venue's book; "errors" is only diagnostics and is left out */
const TABLES = ["events", "claims", "bookings", "guests", "guest_links", "members", "admin_log"];

async function backup(env, venue) {
  const rows = await env.DB.batch(TABLES.map(t => env.DB.prepare(`SELECT * FROM ${t} WHERE venue = ?`).bind(venue)));   // one transaction
  return { venue, made: new Date().toISOString(), tables: Object.fromEntries(TABLES.map((t, i) => [t, rows[i].results])) };
}

export { backup, TABLES };
