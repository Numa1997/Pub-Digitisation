// The only way a version goes online. Workers Builds runs this for the branch "online": it deploys the commit only
// if that commit is part of main and main's checks on it are green.  Usage (there): node backend/release.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

/* ---- tunable constants ---- */
const REPOSITORY = "Numa1997/Pub-Digitisation";
const REQUIRED_CHECK = "build";          // the job of .github/workflows/pages.yml that runs `make check` on main

/* the reason a commit may not be released, or null */
async function refusal(commit, fetcher = fetch) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? "")) return "no commit given";
  const ask = async path => {
    const r = await fetcher(`https://api.github.com/repos/${REPOSITORY}/${path}`, { headers: { accept: "application/vnd.github+json", "user-agent": "floor-plan-release" } });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    return r.json();
  };
  const { status } = await ask(`compare/main...${commit}`);
  if (status !== "identical" && status !== "behind") return "the commit is not on main";
  const { check_runs: runs } = await ask(`commits/${commit}/check-runs?per_page=100`);
  if (!runs.some(r => r.name === REQUIRED_CHECK && r.conclusion === "success")) return `no green "${REQUIRED_CHECK}" check`;
  if (runs.some(r => r.status === "completed" && !["success", "skipped", "neutral"].includes(r.conclusion))) return "a check is red";
  return null;
}
/* backend/wrangler.jsonc plus what must not be in a public repository: the database id, and whether the address is on */
function deployConfig(text, { D1_DATABASE_ID, WORKERS_DEV }) {
  if (!D1_DATABASE_ID) throw new Error("the build variable D1_DATABASE_ID is not set");
  const config = JSON.parse(text.replace(/(^|[^:])\/\/.*$/gm, "$1"));
  config.d1_databases[0].database_id = D1_DATABASE_ID;
  config.workers_dev = WORKERS_DEV === "on";
  return config;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const commit = process.env.WORKERS_CI_COMMIT_SHA, why = await refusal(commit);
  if (why) { console.error(`not released: ${why}`); process.exit(1); }
  const file = "backend/wrangler.release.json";
  writeFileSync(file, JSON.stringify(deployConfig(readFileSync("backend/wrangler.jsonc", "utf8"), process.env)));
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--remote", "--config", file], { stdio: "inherit" });
  execFileSync("npx", ["wrangler", "deploy", "--config", file, "--var", `COMMIT:${commit}`], { stdio: "inherit" });
}

export { refusal, deployConfig };
