// Shops from a CSV (one dealer's retailer list). Same rules as adding a shop by hand: each row goes
// through RetailerInput. Matched by phone: a new phone adds a shop, a known phone updates it.
// Nothing is saved if any row has an error. Runs inside withTenantTx, so it only sees this dealer.
import { parseCsv } from "@fmcg/catalogue";
import type { Tx } from "@fmcg/db";
import { diffRetailer, findRetailerByPhone, insertRetailer, newShopIssues, panFromGstin, RetailerInput, updateRetailer } from "./retailers";

/** Columns in the order of the template. The first heading listed is the template's. */
export const RETAILER_CSV_SPEC = [
  { key: "shop_name", heads: ["Shop Name", "shop", "shop_name", "name"], required: true, help: "The shop's name as your staff know it.", example: "Sri Murugan Stores" },
  { key: "phone", heads: ["Phone", "mobile", "whatsapp", "whatsapp number", "phone number"], required: true, help: "The shop's mobile (10 digits, or with country code). One phone per dealer; the same phone can be a shop at other dealers too.", example: "98765 43210" },
  { key: "contact_name", heads: ["Contact Name", "owner", "contact", "contact_name"], required: false, help: "The owner or the person you talk to. Needed for a new shop.", example: "Murugan" },
  { key: "area", heads: ["Area", "beat", "route", "location"], required: false, help: "Area or beat, to sort and find shops.", example: "Anna Nagar" },
  { key: "alt_phone", heads: ["Second Phone", "alternate phone", "alt phone", "phone 2", "landline", "alt_phone"], required: false, help: "Another number for the shop (calls only; orders come from Phone).", example: "98765 43211" },
  { key: "address_line", heads: ["Address", "shop address", "street", "address_line"], required: false, help: "Door number, street and landmark. Needed for a new shop.", example: "12, North Street, near bus stand" },
  { key: "city", heads: ["City", "town", "city / town"], required: false, help: "City or town. Needed for a new shop.", example: "Chennai" },
  { key: "pincode", heads: ["PIN Code", "pin", "pincode", "postcode"], required: false, help: "6-digit PIN code. Needed for a new shop.", example: "600040" },
  { key: "gstin", heads: ["GSTIN", "gst", "gst number", "gst no"], required: false, help: "The shop's GSTIN. Needed for a new shop.", example: "33ABCDE1234F1Z5" },
  { key: "pan", heads: ["PAN", "pan number", "pan no"], required: false, help: "The shop's PAN. Filled from the GSTIN when left empty.", example: "ABCDE1234F" },
  { key: "notes", heads: ["Notes", "note"], required: false, help: "Anything staff should know.", example: "Pays weekly" },
  { key: "active", heads: ["Active", "status"], required: false, help: "yes or no. A shop that is not active cannot order. Empty = yes for a new shop, unchanged for an existing one.", example: "yes" },
] as const;

type Key = (typeof RETAILER_CSV_SPEC)[number]["key"];

export interface RetailerImportResult {
  applied: boolean;
  counts: { create: number; update: number; unchanged: number; skipped: number };
  items: Array<{ phone: string; name: string; action: "create" | "update" | "unchanged"; changes: Record<string, { from: unknown; to: unknown }> }>;
  errors: Array<{ line: number; message: string }>;
}

const norm = (h: string) => h.trim().toLowerCase().replace(/[\s_]+/g, " ");

export function retailerTemplateCsv(): string {
  const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head = RETAILER_CSV_SPEC.map((c) => c.heads[0]).join(",");
  // Columns: Shop Name, Phone, Contact Name, Area, Second Phone, Address, City, PIN Code, GSTIN, PAN, Notes, Active.
  const ex1 = ["EXAMPLE Sri Murugan Stores", "98765 43210", "Murugan", "Anna Nagar", "98765 43211", "12, North Street, near bus stand", "Chennai", "600040", "33ABCDE1234F1Z5", "ABCDE1234F", "Pays weekly", "yes"];
  const ex2 = ["EXAMPLE Lakshmi Traders", "+91 91234 56789", "Lakshmi", "T Nagar", "", "4, Usman Road", "Chennai", "600017", "33PQRST5678K1Z2", "", "", ""];
  return [head, ex1.map(q).join(","), ex2.map(q).join(",")].join("\r\n") + "\r\n";
}

export async function importRetailers(
  tx: Tx,
  tenantId: string,
  csv: string,
  opts: { dryRun: boolean; userId: string | null },
): Promise<RetailerImportResult> {
  const res: RetailerImportResult = { applied: false, counts: { create: 0, update: 0, unchanged: 0, skipped: 0 }, items: [], errors: [] };
  const rows = parseCsv(csv).filter((r) => r.some((c) => c.trim()));
  if (!rows.length) {
    res.errors.push({ line: 1, message: "The file is empty." });
    return res;
  }
  // Header row: which column is which (any of the listed headings, any case).
  const col = new Map<Key, number>();
  rows[0]!.forEach((h, i) => {
    const spec = RETAILER_CSV_SPEC.find((c) => c.heads.some((x) => norm(x) === norm(h)));
    if (spec && !col.has(spec.key)) col.set(spec.key, i);
  });
  const missing = RETAILER_CSV_SPEC.filter((c) => c.required && !col.has(c.key)).map((c) => c.heads[0]);
  if (missing.length) {
    res.errors.push({ line: 1, message: `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. Download the template for the right headings.` });
    return res;
  }
  if (rows.length - 1 > 5000) {
    res.errors.push({ line: 1, message: "More than 5,000 shops in one file. Split it into smaller files." });
    return res;
  }

  const seen = new Map<string, number>();
  const plan: Array<{ line: number; input: RetailerInput; existingId: string | null; activeGiven: boolean }> = [];
  for (let i = 1; i < rows.length; i++) {
    const line = i + 1;
    const cell = (k: Key) => (col.has(k) ? (rows[i]![col.get(k)!] ?? "").trim() : "");
    if (/^example\b/i.test(cell("shop_name"))) {
      res.counts.skipped++;
      continue;
    }
    const activeText = cell("active").toLowerCase();
    if (activeText && !["yes", "no", "y", "n", "true", "false", "1", "0", "active", "inactive"].includes(activeText)) {
      res.errors.push({ line, message: `Active must be yes or no (found "${cell("active")}").` });
      continue;
    }
    const parsed = RetailerInput.safeParse({
      shop_name: cell("shop_name"),
      phone: cell("phone"),
      contact_name: cell("contact_name"),
      area: cell("area"),
      notes: cell("notes"),
      alt_phone: cell("alt_phone"),
      address_line: cell("address_line"),
      city: cell("city"),
      pincode: cell("pincode"),
      gstin: cell("gstin"),
      pan: cell("pan"),
      active: activeText ? ["yes", "y", "true", "1", "active"].includes(activeText) : true,
    });
    if (!parsed.success) {
      res.errors.push({ line, message: parsed.error.issues.map((x) => x.message).join(" ") });
      continue;
    }
    const p = parsed.data.phone;
    if (seen.has(p)) {
      res.errors.push({ line, message: `This phone is also on line ${seen.get(p)}. One row per shop.` });
      continue;
    }
    seen.set(p, line);
    const existing = await findRetailerByPhone(tx, p);
    let input = parsed.data;
    // Columns left out of the file, or an empty Active cell, keep what is already saved.
    if (existing) {
      input = {
        ...input,
        contact_name: col.has("contact_name") ? input.contact_name : existing.contact_name,
        area: col.has("area") ? input.area : existing.area,
        notes: col.has("notes") ? input.notes : existing.notes,
        alt_phone: col.has("alt_phone") ? input.alt_phone : existing.alt_phone,
        address_line: col.has("address_line") ? input.address_line : existing.address_line,
        pincode: col.has("pincode") ? input.pincode : existing.pincode,
        gstin: col.has("gstin") ? input.gstin : existing.gstin,
        city: col.has("city") ? input.city : existing.city,
        pan: col.has("pan") ? input.pan : existing.pan,
        active: activeText ? input.active : existing.active,
      };
      const pan = panFromGstin(input);
      if (pan.issue) {
        res.errors.push({ line, message: pan.issue.message });
        continue;
      }
      input = pan.value;
      const changes = diffRetailer(existing, input);
      const action = Object.keys(changes).length ? "update" : "unchanged";
      res.counts[action]++;
      res.items.push({ phone: p, name: input.shop_name, action, changes });
    } else {
      // A new shop needs its full details (owner, address, city, PIN, GSTIN, PAN).
      input = panFromGstin(input).value;
      const issues = newShopIssues(input);
      if (issues.length) {
        res.errors.push({ line, message: `New shop: ${issues.map((x) => x.message).join(" ")}` });
        continue;
      }
      res.counts.create++;
      res.items.push({ phone: p, name: input.shop_name, action: "create", changes: {} });
    }
    plan.push({ line, input, existingId: existing?.id ?? null, activeGiven: !!activeText });
  }

  if (opts.dryRun || res.errors.length) return res;
  for (const row of plan) {
    if (!row.existingId) {
      await insertRetailer(tx, tenantId, row.input, opts.userId);
      await tx.query(`UPDATE unknown_senders SET dismissed_at = now() WHERE phone_e164 = $1 AND dismissed_at IS NULL`, [row.input.phone]);
    } else if (res.items.find((x) => x.phone === row.input.phone)?.action === "update") {
      await updateRetailer(tx, row.existingId, row.input);
    }
  }
  res.applied = true;
  return res;
}
