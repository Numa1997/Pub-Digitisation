/* The configuration as delivered: closed until somebody fills it in, and nothing that deploys. */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "../../tools/venue.mjs";
import { startBackend, readConfig } from "./harness.mjs";

describe("configuration", () => {
  test("as delivered, nobody gets in and the public form is shut", async () => {
    const c = readConfig();
    assert.deepEqual([c.vars.TEAM_DOMAIN, c.vars.POLICY_AUD, c.vars.PUBLIC_BOOKING, c.workers_dev, c.account_id], ["", "", "off", false, undefined]);
    const shut = await startBackend({ vars: { TEAM_DOMAIN: "", POLICY_AUD: "", PUBLIC_BOOKING: "off" } });
    try {
      assert.equal((await shut.call("owner", "GET", "/api/venues/pub/log")).status, 401);
      assert.equal((await shut.call(null, "POST", "/api/public/venues/pub/book", { op: "x", robotCheck: shut.PASS })).status, 404);
    } finally { await shut.stop(); }
  });
  test("no workflow deploys anything to Cloudflare", () => {
    const dir = join(ROOT, ".github/workflows");
    readdirSync(dir).forEach(f => assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /wrangler|CLOUDFLARE|\bcf\s+deploy/i, f));
  });
});
