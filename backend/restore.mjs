// Turns a downloaded backup into SQL for an empty database.
// Usage: node backend/restore.mjs pub-backup.json > restore.sql, then `wrangler d1 execute DB --file restore.sql`.
import { readFileSync } from "node:fs";
import { TABLES } from "./src/backup.mjs";

const literal = v => v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).replaceAll("'", "''")}'`;
function restoreSql(file) {
  return TABLES.flatMap(t => (file.tables[t] ?? []).map(row => {
    const keys = Object.keys(row);
    if (!keys.every(k => /^[a-z]+$/.test(k))) throw new Error(`unexpected column in ${t}`);
    return `INSERT INTO ${t} (${keys.join(", ")}) VALUES (${keys.map(k => literal(row[k])).join(", ")});`;
  })).join("\n");
}
if (import.meta.url === `file://${process.argv[1]}`) console.log(restoreSql(JSON.parse(readFileSync(process.argv[2], "utf8"))));

export { restoreSql };
