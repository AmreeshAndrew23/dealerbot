// A dealer's business details, recorded by the App admin (user request, 27 Nov 2026). The name and
// the owner's login email stay where they were (tenants.name, the owner invite); these are the rest.
import { z } from "zod";
import { normalisePhone, optionalGstin, optionalPan, optionalPhone, optionalPincode } from "@fmcg/orders";

const text = (max: number) =>
  z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v == null || !v.trim() ? null : v.trim().replace(/\s+/g, " ")))
    .pipe(z.union([z.string().max(max, `Keep it under ${max} characters.`), z.null()]));

export const phone = z
  .string()
  .transform((v, ctx) => {
    const p = normalisePhone(v);
    if (!p) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid mobile number (10 digits, or with country code)." });
    return p ?? "";
  });

/** Every field the admin can set; absent = unchanged on edit. */
export const ProfileFields = {
  legal_name: text(160),
  pan: optionalPan,
  alt_phone: optionalPhone,
  gstin: optionalGstin,
  contact_name: text(100),
  contact_phone: optionalPhone,
  contact_email: z
    .union([z.string(), z.null()])
    .optional()
    .transform((v) => (v == null || !v.trim() ? null : v.trim()))
    .pipe(z.union([z.string().email("Enter a valid email address.").max(200), z.null()])),
  address_line: text(300),
  city: text(80),
  district: text(80),
  state: text(80),
  pincode: optionalPincode,
  brands: text(300),
  areas_served: text(300),
  shop_count: z
    .union([z.number().int().min(0).max(100_000), z.null()])
    .optional()
    .transform((v) => v ?? null),
  billing_software: text(80),
  admin_notes: text(2000),
};

export const PROFILE_COLUMNS = Object.keys(ProfileFields) as Array<keyof typeof ProfileFields>;
export type Profile = { [K in keyof typeof ProfileFields]: z.infer<(typeof ProfileFields)[K]> };

/** "t.legal_name, t.gstin, ..." for SELECTs. */
export const profileSelect = (alias: string) => PROFILE_COLUMNS.map((c) => `${alias}.${c}`).join(", ");

/** UPDATE tenants SET for the fields present in body. Returns the changed fields for the audit log. */
export function profileUpdate(body: Partial<Profile>, startAt: number): { sets: string[]; values: unknown[]; fields: string[] } {
  const sets: string[] = [];
  const values: unknown[] = [];
  const fields: string[] = [];
  for (const c of PROFILE_COLUMNS) {
    if (!(c in body) || body[c] === undefined) continue;
    values.push(body[c]);
    sets.push(`${c} = $${startAt + values.length - 1}`);
    fields.push(c);
  }
  return { sets, values, fields };
}
