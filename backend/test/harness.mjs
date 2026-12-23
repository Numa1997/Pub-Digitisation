/* Runs the real Worker on this computer for the tests: Cloudflare's own local runtime with a local database, and two
   small stand-ins on 127.0.0.1 for what would be outside: the sign-in's public keys and the robot check.
   Nothing here needs or uses a Cloudflare account. */
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { ROOT } from "../../tools/venue.mjs";

/* ---- tunable constants ---- */
const START_TIMEOUT = 90000;             // ms for the local runtime to come up on a slow machine
const AUDIENCE = "test-audience";
const WRANGLER = join(ROOT, "node_modules/wrangler/bin/wrangler.js");
const PASS = "human", ENV = { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1", NO_COLOR: "1", FORCE_COLOR: "0" };
/* a run without account data of any kind, even if the computer has some */
["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "CF_API_TOKEN", "CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"].forEach(k => delete ENV[k]);

/* backend/wrangler.jsonc without its comments (no string in it contains "//" except after a colon) */
const readConfig = () => JSON.parse(readFileSync(join(ROOT, "backend/wrangler.jsonc"), "utf8").replace(/(^|[^:])\/\/.*$/gm, "$1"));
const listen = server => new Promise(done => server.listen(0, "127.0.0.1", () => done(server.address().port)));
async function freePort() { const s = createServer(), port = await listen(s); await new Promise(r => s.close(r)); return port; }

async function startBackend({ vars = {}, members = [], site = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "floor-plan-backend-")), keys = await generateKeyPair("RS256"), stranger = await generateKeyPair("RS256");
  const jwk = { ...await exportJWK(keys.publicKey), kid: "test", alg: "RS256", use: "sig" };
  let keyFetches = 0;
  const outside = createServer((req, res) => {
    if (req.url !== "/turnstile") keyFetches++;
    let text = ""; req.on("data", d => { text += d; });
    req.on("end", () => { res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(req.url === "/turnstile" ? { success: JSON.parse(text).response === PASS } : { keys: [jwk] })); });
  });
  const team = `http://127.0.0.1:${await listen(outside)}`, port = await freePort(), base = `http://localhost:${port}`;

  const config = readConfig(), at = p => join(ROOT, "backend", p), assets = site ?? join(dir, "site");
  mkdirSync(assets, { recursive: true });
  Object.assign(config, { main: at("src/index.mjs"), alias: { "../venues.mjs": at("test/venues.mjs") }, assets: { ...config.assets, directory: assets },
    vars: { ...config.vars, TEAM_DOMAIN: team, POLICY_AUD: AUDIENCE, TURNSTILE_VERIFY_URL: team + "/turnstile", TURNSTILE_SECRET: "test-secret", PUBLIC_BOOKING: "on",
      DOORBELL_JURISDICTION: "", ...vars } });
  /* DOORBELL_JURISDICTION is empty because the local runtime does not implement jurisdictions */
  config.d1_databases[0].migrations_dir = at("migrations");
  const file = join(dir, "wrangler.json"), state = join(dir, "state");
  writeFileSync(file, JSON.stringify(config));

  const wrangler = (...args) => promisify(execFile)(process.execPath, [WRANGLER, ...args, "--config", file], { cwd: dir, env: ENV, maxBuffer: 1 << 26 });
  /* statements straight to the database file; answers one list of rows per statement */
  const sql = async command => JSON.parse((await wrangler("d1", "execute", "DB", "--local", "--persist-to", state, "--json", "--command", command)).stdout).map(r => r.results);
  /* a file of statements, as a restore runs it */
  const load = async text => { const f = join(dir, "load.sql"); writeFileSync(f, text); await wrangler("d1", "execute", "DB", "--local", "--persist-to", state, "--file", f, "--yes"); };
  await wrangler("d1", "migrations", "apply", "DB", "--local", "--persist-to", state);
  if (members.length) await sql("INSERT INTO members (venue, id, email, role) VALUES " + members.map(([venue, id, role]) => `('${venue}', '${id}', '${id}@example.com', '${role}')`).join(", "));

  let output = "";
  const child = spawn(process.execPath, [WRANGLER, "dev", "--config", file, "--port", String(port), "--persist-to", state, "--local", "--test-scheduled", "--show-interactive-dev-session=false"], { cwd: dir, env: ENV });
  child.stdout.on("data", d => { output += d; }); child.stderr.on("data", d => { output += d; });
  const until = Date.now() + START_TIMEOUT;
  for (;;) {
    if (child.exitCode !== null || Date.now() > until) { child.kill(); throw new Error("the local runtime did not start:\n" + output); }
    try { if ([401, 503].includes((await fetch(base + "/api/me")).status)) break; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 200));
  }

  const token = (id, { key = keys.privateKey, audience = AUDIENCE, issuer = team, expires = "1h", kid = "test" } = {}) => new SignJWT({ email: `${id}@example.com` })
    .setProtectedHeader({ alg: "RS256", kid }).setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expires).sign(key);
  /* a request as member "id" (null: not signed in); answers {status, body, headers} */
  async function call(id, method, path, body, headers = {}) {
    const r = await fetch(base + path, { method, headers: { ...(id ? { "cf-access-jwt-assertion": await token(id) } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text(); let parsed = text; try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    return { status: r.status, body: parsed, headers: r.headers };
  }
  async function stop() {
    if (child.exitCode === null) { const gone = new Promise(r => child.once("exit", r)); child.kill("SIGTERM"); const t = setTimeout(() => child.kill("SIGKILL"), 5000); await gone; clearTimeout(t); }
    outside.closeAllConnections(); await new Promise(r => outside.close(r)); rmSync(dir, { recursive: true, force: true });
  }
  return { base, call, token, stranger: stranger.privateKey, sql, load, stop, log: () => output, keyFetches: () => keyFetches, PASS };
}

export { startBackend, readConfig };
