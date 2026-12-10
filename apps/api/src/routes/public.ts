// Public website API (no sign-in): the contact details to show, and the "join" form. A sign-up is
// stored as a lead that only platform admins see (App admin → Sign-ups). Spam guards: a hidden
// field people never fill; a form sent faster than a person can type (the page reports how long it
// was open); at most 5 sign-ups per IP address an hour and 20 a day; at most 100 an hour from
// everyone together (a flood from many addresses); and a phone number that already has an open
// sign-up is not stored again. Dropped sign-ups get the same "thank you" so bots learn nothing.
import type { FastifyPluginAsync } from "fastify";
import { z } from "zod";
import { withTx, writeAudit } from "@fmcg/db";
import { ApiError, badRequest } from "../lib/errors";
import { parse } from "../lib/validate";
import { optionalGstin, optionalPan, optionalPhone, optionalPincode, panFromGstin } from "@fmcg/orders";
import { phone } from "./dealer-profile";

const HOUR = 60 * 60 * 1000;
/** A counter per key that resets after `windowMs`. */
function limiter(max: number, windowMs: number) {
  const m = new Map<string, { n: number; until: number }>();
  return (key: string): boolean => {
    const now = Date.now();
    if (m.size > 10_000) for (const [k, v] of m) if (v.until < now) m.delete(k);
    const v = m.get(key);
    if (!v || v.until < now) {
      m.set(key, { n: 1, until: now + windowMs });
      return true;
    }
    return ++v.n <= max;
  };
}
const perIpHour = limiter(5, HOUR);
const perIpDay = limiter(20, 24 * HOUR);
const everyone = limiter(100, HOUR);
/** Faster than this from opening the form to sending it is a script, not a person. */
const MIN_FILL_MS = 3000;

const opt = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);

const Lead = z.object({
  kind: z.enum(["dealer", "shop"]),
  name: z.string().trim().min(2, "Enter your name.").max(100),
  business: z.string().trim().min(2, "Enter the business or shop name.").max(160),
  phone,
  email: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((v) => v || null)
    .pipe(z.union([z.string().email("Enter a valid email address."), z.null()])),
  city: z.string().trim().min(2, "Enter your city or town.").max(80),
  message: opt(1000),
  alt_phone: optionalPhone,
  address_line: z.string().trim().min(5, "Enter the address.").max(300),
  pincode: optionalPincode.refine((v) => v !== null, "Enter the 6-digit PIN code."),
  gstin: optionalGstin,
  pan: optionalPan,
  /** Hidden in the form; bots fill it. */
  website: z.string().optional(),
  /** How long the form was open before sending (set by the website). */
  elapsed_ms: z.number().int().nonnegative().optional(),
});

export const publicRoutes: FastifyPluginAsync<{ contactEmail: string; contactPhone: string }> = async (app, { contactEmail, contactPhone }) => {
  app.get("/v1/public/info", async () => ({ name: "OrderHippo", email: contactEmail || null, phone: contactPhone || null }));

  app.post("/v1/public/leads", { bodyLimit: 8 * 1024 }, async (req, reply) => {
    // A filled hidden field: answer as if it worked, store nothing.
    if ((req.body as { website?: unknown } | null)?.website) return reply.status(201).send({ ok: true });
    const parsed = parse(Lead, req.body);
    // A dealer gives the GSTIN; PAN is taken from it when left empty and must match it when given.
    if (parsed.kind === "dealer" && !parsed.gstin) throw badRequest("Request is not valid.", { fields: [{ path: "gstin", message: "Enter your GSTIN." }] });
    const pan = panFromGstin(parsed);
    if (pan.issue) throw badRequest("Request is not valid.", { fields: [pan.issue] });
    const body = pan.value;
    if (body.elapsed_ms !== undefined && body.elapsed_ms < MIN_FILL_MS) return reply.status(201).send({ ok: true });
    if (!perIpHour(req.ip) || !perIpDay(req.ip)) throw new ApiError(429, "TOO_MANY", "Too many sign-ups from this connection. Please try again in an hour.");
    if (!everyone("all")) throw new ApiError(429, "TOO_MANY", "We are getting a lot of sign-ups right now. Please try again in an hour.");
    const stored = await withTx(async (tx) => {
      // The same phone already has an open sign-up of this kind: keep the first, store nothing new.
      const open = await tx.query(
        `SELECT 1 FROM leads WHERE phone = $1 AND kind = $2 AND status IN ('new', 'contacted') AND created_at > now() - interval '30 days'`,
        [body.phone, body.kind],
      );
      if (open.rowCount) return false;
      const id = (
        await tx.query<{ id: string }>(
          `INSERT INTO leads (kind, name, business, phone, email, city, message, ip, alt_phone, address_line, pincode, gstin, pan)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
          [body.kind, body.name, body.business, body.phone, body.email, body.city, body.message, req.ip, body.alt_phone, body.address_line, body.pincode, body.gstin, body.pan],
        )
      ).rows[0]!.id;
      await writeAudit(tx, { tenant_id: null, actor_type: "system", actor_id: null, action: "lead.created", entity_type: "lead", entity_id: id, details: { kind: body.kind } });
      return true;
    });
    if (!stored) req.log.info({ kind: body.kind }, "duplicate sign-up not stored");
    return reply.status(201).send({ ok: true });
  });
};
