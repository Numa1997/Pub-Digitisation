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
    assert.deepEqual([c.vars.TEAM_DOMAIN, c.vars.POLICY_AUD, c.vars.PUBLIC_BOOKING, c.workers_dev, c.preview_urls, c.account_id, c.assets.run_worker_first], [undefined, undefined, "off", false, false, undefined, true]);
    const shut = await startBackend({ vars: { TEAM_DOMAIN: "", POLICY_AUD: "", PUBLIC_BOOKING: "off" } });
    try {
      assert.equal((await shut.call("owner", "GET", "/api/venues/pub/log")).status, 503);
      assert.equal((await shut.call("owner", "GET", "/app.html")).status, 503);
      assert.equal((await shut.call(null, "POST", "/api/public/venues/pub/book", { op: "x", robotCheck: shut.PASS })).status, 503);
    } finally { await shut.stop(); }
  });
  test("no workflow deploys anything to Cloudflare", () => {
    const dir = join(ROOT, ".github/workflows");
    readdirSync(dir).forEach(f => assert.doesNotMatch(readFileSync(join(dir, f), "utf8"), /wrangler|CLOUDFLARE|\bcf\s+deploy/i, f));
  });
});
