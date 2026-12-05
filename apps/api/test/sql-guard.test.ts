// SQL injection guard. Every query must pass values as parameters ($1, $2 ...), never paste them
// into the SQL text. This test reads all app and package source and fails on any SQL string that
// builds itself with ${...}, except the reviewed pieces below (fixed SQL fragments written in code,
// never user input). Adding a new one means reviewing it and adding it here on purpose.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");

/** "file: expression" pairs that were reviewed: each inserts SQL written in the code, not data. */
const REVIEWED = new Set([
  "apps/api/src/cli/tenant.ts: name ? \"WHERE name = $1\" : \"\"",
  "apps/wa-test/src/tenant.ts: name ? \"WHERE name = $1\" : \"\"",
  "apps/api/src/routes/retailer-app.ts: CHAT_ITEMS",
  "apps/api/src/routes/admin.ts: profileSelect(\"t\")", // fixed list of dealer-detail column names
  "apps/api/src/routes/admin.ts: u.sets.join(\", \")", // "column = $n" pairs from that fixed list; values go in as parameters
  "packages/catalogue/src/products.ts: PRICE_LIST",
  "packages/catalogue/src/products.ts: PURCHASE_LIST",
  "packages/catalogue/src/products.ts: SELECT_PRODUCT",
  "packages/catalogue/src/products.ts: opts.activeOnly ? \"WHERE s.active\" : \"\"",
  "packages/channel/src/inbound.ts: col", // one of three fixed column names
  "packages/orders/src/retailers.ts: SELECT",
  "packages/orders/src/store.ts: SUMMARY",
  "packages/orders/src/store.ts: where.length ? \"WHERE \" + where.join(\" AND \") : \"\"", // conditions with $n placeholders only
  "apps/api/src/lib/ai-guard.ts: DAY", // a fixed SQL expression for today's date in India
  "apps/api/src/lib/ai-guard.ts: col", // "calls" or "refused", chosen in code
  "apps/api/src/routes/admin.ts: day", // the same fixed date expression
  "packages/orders/src/store.ts: SUMMARY.replace(\"SELECT o.id,\", \"SELECT v.id AS version_id, v.summary_hash, o.id,\")",
]);

function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    if (["node_modules", "dist", "test"].includes(f)) continue;
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

describe("SQL injection guard", () => {
  it("no SQL string pastes in a value: every value goes in as a $n parameter", () => {
    const found: string[] = [];
    for (const file of [...sources(path.join(ROOT, "apps")), ...sources(path.join(ROOT, "packages"))]) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/`([^`]*)`/gs)) {
        const t = m[1]!;
        if (!/\b(SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*\b(FROM|INTO|SET|WHERE)\b|\bWHERE\b/.test(t)) continue;
        for (const e of t.matchAll(/\$\{([^}]*)\}/g)) {
          const key = `${path.relative(ROOT, file).replace(/\\/g, "/")}: ${e[1]!.trim()}`;
          if (!REVIEWED.has(key)) found.push(key);
        }
      }
    }
    expect(found, "SQL built with ${...}: pass the value as a $n parameter instead, or review it and add it to REVIEWED").toEqual([]);
  });
});
