// Loads a shop list CSV into one dealer's retailers (same rules as the dashboard upload).
//   pnpm retailers:import --file data/demo/sakthi/shops.csv --tenant "Sakthi Agencies" [--dry-run]
// Matched by phone inside that dealer only: the same phone at another dealer is a separate shop record.
import { parseArgs } from "node:util";
import { readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "@fmcg/config";
import { closePool, withTenantTx, withTx, writeAudit } from "@fmcg/db";
import { importRetailers } from "@fmcg/orders";
import { resolveTenant } from "./tenant";

const { values } = parseArgs({
  options: { file: { type: "string" }, tenant: { type: "string" }, "dry-run": { type: "boolean", default: false } },
});
if (!values.file) {
  console.error('Usage: pnpm retailers:import --file shops.csv [--tenant "Dealer name"] [--dry-run]');
  process.exit(1);
}

try {
  const csv = readFileSync(path.resolve(repoRoot, values.file), "utf8");
  const tenant = await withTx((tx) => resolveTenant(tx, values.tenant));
  const res = await withTenantTx(tenant.id, async (tx) => {
    const r = await importRetailers(tx, tenant.id, csv, { dryRun: values["dry-run"]!, userId: null });
    if (r.applied) {
      await writeAudit(tx, { tenant_id: tenant.id, actor_type: "system", actor_id: null, action: "retailers.imported", entity_type: "retailer", entity_id: null, details: { counts: r.counts, source: values.file } });
    }
    return r;
  });
  for (const e of res.errors) console.error(`line ${e.line}: ${e.message}`);
  const c = res.counts;
  console.log(`${tenant.name}: ${c.create} new, ${c.update} changed, ${c.unchanged} unchanged, ${c.skipped} example rows skipped`);
  console.log(res.errors.length ? "Nothing saved: fix the errors above." : !res.applied ? "Dry run: nothing saved." : c.create + c.update ? "Saved." : "Nothing to change.");
  if (res.errors.length) process.exitCode = 1;
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await closePool();
}
