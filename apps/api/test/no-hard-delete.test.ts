// No hard deletes (user rule, 28 Nov 2026): app code marks rows (revoked_at, dismissed_at,
// deleted_at, status) and never removes them. This test reads all app and package source and fails
// on any DELETE or TRUNCATE in a SQL string. The database also refuses DELETE to the app's role
// (migration 017; checked in admin.int.test.ts).
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../..");

function sources(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    if (["node_modules", "dist", "test"].includes(f)) continue;
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.tsx?$/.test(p)) out.push(p);
  }
  return out;
}

describe("no hard deletes", () => {
  it("no SQL in the app deletes rows", () => {
    const found: string[] = [];
    for (const file of [...sources(path.join(ROOT, "apps")), ...sources(path.join(ROOT, "packages"))]) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/`([^`]*)`|"([^"\n]*)"|'([^'\n]*)'/g)) {
        const t = m[1] ?? m[2] ?? m[3] ?? "";
        if (/\bDELETE\s+FROM\b|\bTRUNCATE\b/i.test(t)) found.push(`${path.relative(ROOT, file).replace(/\\/g, "/")}: ${t.trim().slice(0, 80)}`);
      }
    }
    expect(found, "Mark the row instead (revoked_at / deleted_at / status): hard deletes are not allowed").toEqual([]);
  });

});
