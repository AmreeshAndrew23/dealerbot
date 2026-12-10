// Platform admin API (/v1/admin): the people who run this service add dealers (tenants), invite
// each dealer's first owner, rename dealers and suspend or reactivate them. Admin sessions only
// (cookie fmcg_admin); queries run in system mode because an admin sees every dealer.
// The admin never sets a dealer password: the owner opens a one-time invite link in the staff
// dashboard (/accept-invite) and chooses their own.
import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPool, withTx, writeAudit, type Tx } from "@fmcg/db";
import { verifyPassword } from "../auth/password";
import type { AiLimits } from "../lib/ai-guard";
import { ADMIN_COOKIE, createAdminSession, destroyAdminSession, loadAdmin, requireAdmin, type AdminSession } from "../auth/admin-sessions";
import { newTotpSecret, otpauthUri, verifyTotp } from "../auth/totp";
import { newToken, sha256 } from "../auth/sessions";
import { ApiError, badRequest, notFound } from "../lib/errors";
import { panFromGstin } from "@fmcg/orders";
import { parse } from "../lib/validate";
import { PROFILE_COLUMNS, ProfileFields, profileSelect, profileUpdate, phone, type Profile } from "./dealer-profile";

const INVITE_TTL_DAYS = 7;
const DUMMY_HASH = "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA";
/** Wrong authenticator codes allowed per sign-in before the password must be entered again. */
const MAX_CODE_ATTEMPTS = 5;
const TOTP_ISSUER = "OrderHippo admin";

/** What the admin app shows next: the authenticator code, setting up the authenticator, or the app. */
const nextStep = (s: Pick<AdminSession, "stage" | "totpEnabled">) => (s.stage === "full" ? "done" : s.totpEnabled ? "code" : "enrol");
const adminOut = (s: AdminSession) => ({ admin: { id: s.adminId, email: s.email, display_name: s.displayName }, step: nextStep(s) });

// 8 failures per email+IP per 15 minutes, as for staff sign-in.
const failures = new Map<string, { n: number; until: number }>();
const WINDOW = 15 * 60 * 1000;

const Id = z.object({ id: z.string().uuid() });
const Name = z.string().trim().min(2, "Dealer name is too short.").max(100);
const Email = z.string().trim().email("Enter a valid email address.").max(200);

const audit = (tx: Tx, adminId: string, tenantId: string, action: string, entityType: string, entityId: string, details: Record<string, unknown> = {}) =>
  writeAudit(tx, { tenant_id: tenantId, actor_type: "platform_admin", actor_id: adminId, action, entity_type: entityType, entity_id: entityId, details });

/** A one-time OWNER invite for the dealer; any older unused invite for that email is replaced. */
async function inviteOwner(tx: Tx, adminId: string, tenantId: string, email: string) {
  const owner = await tx.query(
    `SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1 AND lower(u.email) = lower($2) AND m.active AND m.role = 'OWNER'`,
    [tenantId, email],
  );
  if (owner.rowCount) throw new ApiError(409, "ALREADY_MEMBER", "This person is already an owner of this dealer.");
  await tx.query(`UPDATE invitations SET revoked_at = now() WHERE tenant_id = $1 AND lower(email) = lower($2) AND accepted_at IS NULL AND revoked_at IS NULL`, [tenantId, email]);
  const token = newToken();
  const inv = (
    await tx.query<{ id: string; expires_at: Date }>(
      `INSERT INTO invitations (tenant_id, email, role, token_hash, created_by_admin, expires_at)
       VALUES ($1,$2,'OWNER',$3,$4, now() + make_interval(days => $5)) RETURNING id, expires_at`,
      [tenantId, email, sha256(token), adminId, INVITE_TTL_DAYS],
    )
  ).rows[0]!;
  await audit(tx, adminId, tenantId, "invitation.created", "invitation", inv.id, { email, role: "OWNER", by_platform_admin: true });
  // The token is shown once (to the admin, who sends the link); only its hash is stored.
  return { id: inv.id, email, role: "OWNER" as const, expires_at: inv.expires_at, accept_path: `/accept-invite?token=${token}` };
}

async function dealerDetail(id: string) {
  const pool = getPool();
  const t = (
    await pool.query(
      `SELECT id, name, status, suspended_at, suspended_reason, created_at, updated_at, ${profileSelect("t")},
              (SELECT count(*)::int FROM retailers r WHERE r.tenant_id = t.id AND r.active) AS retailers,
              (SELECT count(*)::int FROM skus s WHERE s.tenant_id = t.id AND s.active) AS products,
              (SELECT count(*)::int FROM orders o WHERE o.tenant_id = t.id) AS orders,
              (SELECT count(*)::int FROM retailers r WHERE r.tenant_id = t.id AND r.active AND r.app_code_hash IS NOT NULL) AS app_shops,
              (SELECT max(o.confirmed_at) FROM orders o WHERE o.tenant_id = t.id) AS last_order_at
         FROM tenants t WHERE id = $1`,
      [id],
    )
  ).rows[0];
  if (!t) throw notFound("Dealer");
  // Orders per week for the last 8 weeks (India weeks starting Monday), oldest first, empty weeks as 0.
  const weeks = await pool.query<{ week: string; orders: number }>(
    `WITH w AS (
       SELECT generate_series(date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata')::date) - interval '7 weeks',
                              date_trunc('week', (now() AT TIME ZONE 'Asia/Kolkata')::date), interval '1 week')::date AS week)
     SELECT w.week::text AS week,
            (SELECT count(*)::int FROM orders o
              WHERE o.tenant_id = $1 AND o.confirmed_at IS NOT NULL
                AND (o.confirmed_at AT TIME ZONE 'Asia/Kolkata')::date >= w.week
                AND (o.confirmed_at AT TIME ZONE 'Asia/Kolkata')::date < w.week + 7) AS orders
       FROM w ORDER BY w.week`,
    [id],
  );
  const staff = await pool.query(
    `SELECT u.id, u.email, u.display_name, m.role, m.active,
            (SELECT max(last_seen_at) FROM sessions se WHERE se.user_id = u.id AND se.tenant_id = m.tenant_id) AS last_seen_at
       FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.tenant_id = $1
      ORDER BY m.active DESC, (m.role = 'OWNER') DESC, u.display_name`,
    [id],
  );
  const invites = await pool.query(
    `SELECT id, email, role, expires_at, created_at FROM invitations
      WHERE tenant_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC`,
    [id],
  );
  return { ...t, weekly_orders: weeks.rows, staff: staff.rows, invitations: invites.rows };
}

export const adminRoutes: FastifyPluginAsync<{ secureCookie: boolean; aiLimits?: Record<"chat" | "voice", AiLimits> }> = async (app, { secureCookie, aiLimits }) => {
  const throttleKey = (req: FastifyRequest, email: string) => `${email.toLowerCase()}|${req.ip}`;

  app.post("/v1/admin/login", async (req, reply) => {
    const body = parse(z.object({ email: z.string().trim().email(), password: z.string().min(1) }), req.body);
    const key = throttleKey(req, body.email);
    const f = failures.get(key);
    if (f && f.until > Date.now() && f.n >= 8) throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Try again in 15 minutes.");
    const a = (
      await getPool().query<{ id: string; email: string; display_name: string; password_hash: string }>(
        `SELECT id, email, display_name, password_hash FROM platform_admins WHERE lower(email) = lower($1) AND active`,
        [body.email],
      )
    ).rows[0];
    // Always compare a hash so timing does not reveal whether the email exists.
    const ok = await verifyPassword(body.password, a?.password_hash ?? DUMMY_HASH);
    if (!a || !ok) {
      if (!f || f.until < Date.now()) failures.set(key, { n: 1, until: Date.now() + WINDOW });
      else f.n++;
      throw new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    }
    failures.delete(key);
    // Password only: the session is limited to the authenticator step until a correct code.
    await createAdminSession(a.id, "password", req, reply, secureCookie);
    const totp = (await getPool().query<{ on: boolean }>(`SELECT totp_secret IS NOT NULL AS on FROM platform_admins WHERE id = $1`, [a.id])).rows[0]!.on;
    return { admin: { id: a.id, email: a.email, display_name: a.display_name }, step: totp ? "code" : "enrol" };
  });

  /** First sign-in: a new authenticator secret to scan (shown until the first correct code). */
  app.post("/v1/admin/2fa/setup", async (req) => {
    const s = await loadAdmin(req);
    if (s.stage !== "password" || s.totpEnabled) throw new ApiError(409, "ALREADY_SET_UP", "Two-step sign-in is already set up.");
    const secret = newTotpSecret();
    await getPool().query(`UPDATE platform_admins SET totp_pending_secret = $2, updated_at = now() WHERE id = $1`, [s.adminId, secret]);
    return { secret, otpauth_uri: otpauthUri(secret, s.email, TOTP_ISSUER) };
  });

  /** The authenticator code: completes sign-in (and, the first time, confirms the set-up). */
  app.post("/v1/admin/2fa/verify", async (req, reply) => {
    const s = await loadAdmin(req);
    if (s.stage !== "password") return adminOut(s);
    const { code } = parse(z.object({ code: z.string().trim().min(6).max(10) }), req.body);
    const ok = await withTx(async (tx) => {
      const a = (
        await tx.query<{ totp_secret: string | null; totp_pending_secret: string | null; totp_last_step: string | null }>(
          `SELECT totp_secret, totp_pending_secret, totp_last_step FROM platform_admins WHERE id = $1 FOR UPDATE`,
          [s.adminId],
        )
      ).rows[0]!;
      const secret = a.totp_secret ?? a.totp_pending_secret;
      if (!secret) throw new ApiError(409, "SETUP_REQUIRED", "Set up your authenticator app first.");
      // Across sign-ins too: 10 wrong codes in 15 minutes stops code checks for this admin for a while.
      const recent = (
        await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM audit_events WHERE action = 'admin.2fa_failed' AND actor_id = $1 AND created_at > now() - interval '15 minutes'`,
          [s.adminId],
        )
      ).rows[0]!.n;
      if (recent >= 10) throw new ApiError(429, "RATE_LIMITED", "Too many wrong codes. Try again in 15 minutes.");
      const step = verifyTotp(secret, code, a.totp_last_step === null ? null : Number(a.totp_last_step));
      if (step === null) {
        const n = (
          await tx.query<{ code_attempts: number }>(`UPDATE platform_admin_sessions SET code_attempts = code_attempts + 1 WHERE token_hash = $1 RETURNING code_attempts`, [s.tokenHash])
        ).rows[0]!.code_attempts;
        if (n >= MAX_CODE_ATTEMPTS) await tx.query(`UPDATE platform_admin_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [s.tokenHash]);
        await writeAudit(tx, { tenant_id: null, actor_type: "platform_admin", actor_id: s.adminId, action: "admin.2fa_failed", entity_type: "platform_admin", entity_id: s.adminId, details: { attempt: n } });
        return n >= MAX_CODE_ATTEMPTS ? "locked" : "wrong";
      }
      const enrolling = !a.totp_secret;
      await tx.query(
        `UPDATE platform_admins SET totp_secret = $2, totp_pending_secret = NULL, totp_last_step = $3,
                totp_enabled_at = COALESCE(totp_enabled_at, now()), updated_at = now() WHERE id = $1`,
        [s.adminId, secret, step],
      );
      await tx.query(`UPDATE platform_admin_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [s.tokenHash]);
      await writeAudit(tx, { tenant_id: null, actor_type: "platform_admin", actor_id: s.adminId, action: enrolling ? "admin.2fa_enabled" : "admin.login", entity_type: "platform_admin", entity_id: s.adminId });
      return "ok";
    });
    if (ok === "locked") {
      reply.clearCookie(ADMIN_COOKIE, { path: "/" });
      throw new ApiError(401, "TOO_MANY_CODES", "Too many wrong codes. Sign in again with your password.");
    }
    if (ok === "wrong") throw new ApiError(400, "WRONG_CODE", "That code is not right. Check the time on your phone and use the newest code.");
    // A fresh token for the full session: the password-stage token is never upgraded in place.
    await createAdminSession(s.adminId, "full", req, reply, secureCookie);
    return { ...adminOut({ ...s, stage: "full" }) };
  });

  app.post("/v1/admin/logout", async (req, reply) => {
    const token = req.cookies?.[ADMIN_COOKIE];
    if (token) await destroyAdminSession(sha256(token));
    reply.clearCookie(ADMIN_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/v1/admin/me", async (req) => adminOut(await loadAdmin(req)));

  app.get("/v1/admin/dealers", async (req) => {
    await requireAdmin(req);
    const r = await getPool().query(
      `SELECT t.id, t.name, t.status, t.suspended_at, t.created_at, t.city, t.contact_name, t.contact_phone,
              (t.contact_name IS NULL OR t.contact_phone IS NULL OR t.address_line IS NULL OR t.city IS NULL
                OR t.pincode IS NULL OR t.gstin IS NULL OR t.pan IS NULL) AS details_missing,
              (SELECT count(*)::int FROM memberships m WHERE m.tenant_id = t.id AND m.active) AS staff,
              (SELECT count(*)::int FROM retailers r WHERE r.tenant_id = t.id AND r.active) AS retailers,
              (SELECT count(*)::int FROM retailers r WHERE r.tenant_id = t.id AND r.active AND r.app_code_hash IS NOT NULL) AS app_shops,
              (SELECT count(*)::int FROM orders o WHERE o.tenant_id = t.id AND o.confirmed_at > now() - interval '7 days') AS orders_week,
              (SELECT max(o.confirmed_at) FROM orders o WHERE o.tenant_id = t.id) AS last_order_at,
              (SELECT coalesce(json_agg(u.email ORDER BY u.email), '[]'::json)
                 FROM memberships m JOIN users u ON u.id = m.user_id
                WHERE m.tenant_id = t.id AND m.active AND m.role = 'OWNER') AS owners,
              (SELECT i.email FROM invitations i
                WHERE i.tenant_id = t.id AND i.role = 'OWNER' AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()
                ORDER BY i.created_at DESC LIMIT 1) AS pending_owner
         FROM tenants t ORDER BY lower(t.name)`,
    );
    return { dealers: r.rows };
  });

  app.get("/v1/admin/dealers/:id", async (req) => {
    await requireAdmin(req);
    return dealerDetail(parse(Id, req.params).id);
  });

  /** A new dealer and a one-time invite link for its first owner. */
  app.post("/v1/admin/dealers", async (req, reply) => {
    const s = await requireAdmin(req);
    const body = parse(
      z.object({
        name: Name,
        owner_email: Email,
        ...ProfileFields,
        // Needed to reach the dealer and to know where they are: asked for on every new dealer.
        contact_name: z.string().trim().min(2, "Enter the owner's or contact person's name.").max(100),
        contact_phone: phone,
        city: z.string().trim().min(2, "Enter the city or town.").max(80),
        address_line: z.string().trim().min(5, "Enter the business address.").max(300),
        pincode: ProfileFields.pincode.refine((v) => v !== null, "Enter the 6-digit PIN code."),
        gstin: ProfileFields.gstin.refine((v) => v !== null, "Enter the dealer's GSTIN."),
        lead_id: z.string().uuid().optional(),
      }),
      req.body,
    );
    const out = await withTx(async (tx) => {
      // One lock for all dealer creation, so two admins cannot add the same name at once.
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext('platform.create_dealer'))`);
      const dup = await tx.query(`SELECT 1 FROM tenants WHERE lower(name) = lower($1)`, [body.name]);
      if (dup.rowCount) throw new ApiError(409, "DEALER_EXISTS", "A dealer with this name already exists.");
      const t = (await tx.query<{ id: string; name: string }>(`INSERT INTO tenants (name) VALUES ($1) RETURNING id, name`, [body.name])).rows[0]!;
      const profile: Partial<Profile> = {};
      for (const c of PROFILE_COLUMNS) (profile as Record<string, unknown>)[c] = body[c];
      // PAN: taken from the GSTIN when left empty; one that disagrees with it is refused.
      const pan = panFromGstin({ gstin: profile.gstin ?? null, pan: profile.pan ?? null });
      if (pan.issue) throw badRequest("Request is not valid.", { fields: [pan.issue] });
      profile.pan = pan.value.pan;
      profile.contact_email ??= body.owner_email;
      profile.state ??= "Tamil Nadu";
      const u = profileUpdate(profile, 2);
      await tx.query(`UPDATE tenants SET ${u.sets.join(", ")} WHERE id = $1`, [t.id, ...u.values]);
      await audit(tx, s.adminId, t.id, "tenant.created", "tenant", t.id, { name: t.name, city: body.city });
      if (body.lead_id) {
        await tx.query(`UPDATE leads SET status = 'added', tenant_id = $2, updated_at = now() WHERE id = $1`, [body.lead_id, t.id]);
      }
      const invite = await inviteOwner(tx, s.adminId, t.id, body.owner_email);
      return { dealer: t, invite };
    });
    reply.status(201);
    return out;
  });

  /** Rename, suspend (with an optional reason) or reactivate a dealer. */
  app.patch("/v1/admin/dealers/:id", async (req) => {
    const s = await requireAdmin(req);
    const { id } = parse(Id, req.params);
    const body = parse(
      z
        .object({ name: Name.optional(), status: z.enum(["active", "suspended"]).optional(), reason: z.string().trim().max(300).optional(), ...ProfileFields })
        .refine((b) => b.name !== undefined || b.status !== undefined || PROFILE_COLUMNS.some((c) => c in (req.body as object)), "Nothing to change."),
      req.body,
    );
    // Only the details sent are changed (a missing field is not a cleared one).
    const sent = new Set(Object.keys((req.body ?? {}) as object));
    const profile: Partial<Profile> = {};
    for (const c of PROFILE_COLUMNS) if (sent.has(c)) (profile as Record<string, unknown>)[c] = body[c];
    await withTx(async (tx) => {
      const cur = (await tx.query<{ name: string; status: string; gstin: string | null; pan: string | null }>(`SELECT name, status, gstin, pan FROM tenants WHERE id = $1 FOR UPDATE`, [id])).rows[0];
      if (!cur) throw notFound("Dealer");
      if (sent.has("gstin") || sent.has("pan")) {
        const pan = panFromGstin({ gstin: sent.has("gstin") ? (profile.gstin ?? null) : cur.gstin, pan: sent.has("pan") ? (profile.pan ?? null) : cur.pan });
        if (pan.issue) throw badRequest("Request is not valid.", { fields: [pan.issue] });
        if (pan.value.pan !== cur.pan) profile.pan = pan.value.pan;
      }
      if (body.name !== undefined && body.name !== cur.name) {
        await tx.query(`SELECT pg_advisory_xact_lock(hashtext('platform.create_dealer'))`);
        const dup = await tx.query(`SELECT 1 FROM tenants WHERE lower(name) = lower($1) AND id <> $2`, [body.name, id]);
        if (dup.rowCount) throw new ApiError(409, "DEALER_EXISTS", "A dealer with this name already exists.");
        await tx.query(`UPDATE tenants SET name = $2, updated_at = now() WHERE id = $1`, [id, body.name]);
        await audit(tx, s.adminId, id, "tenant.renamed", "tenant", id, { from: cur.name, to: body.name });
      }
      const u = profileUpdate(profile, 2);
      if (u.sets.length) {
        await tx.query(`UPDATE tenants SET ${u.sets.join(", ")}, updated_at = now() WHERE id = $1`, [id, ...u.values]);
        await audit(tx, s.adminId, id, "tenant.details_updated", "tenant", id, { fields: u.fields });
      }
      if (body.status === "suspended" && cur.status !== "suspended") {
        await tx.query(`UPDATE tenants SET status = 'suspended', suspended_at = now(), suspended_reason = $2, updated_at = now() WHERE id = $1`, [id, body.reason || null]);
        await audit(tx, s.adminId, id, "tenant.suspended", "tenant", id, { reason: body.reason || null });
      } else if (body.status === "active" && cur.status !== "active") {
        await tx.query(`UPDATE tenants SET status = 'active', suspended_at = NULL, suspended_reason = NULL, updated_at = now() WHERE id = $1`, [id]);
        await audit(tx, s.adminId, id, "tenant.reactivated", "tenant", id);
      }
    });
    return dealerDetail(id);
  });

  /** A new owner invite link (the first one expired or was lost, or a second owner). */
  app.post("/v1/admin/dealers/:id/invitations", async (req, reply) => {
    const s = await requireAdmin(req);
    const { id } = parse(Id, req.params);
    const { email } = parse(z.object({ email: Email }), req.body);
    const invite = await withTx(async (tx) => {
      const t = (await tx.query(`SELECT 1 FROM tenants WHERE id = $1 FOR UPDATE`, [id])).rowCount;
      if (!t) throw notFound("Dealer");
      return inviteOwner(tx, s.adminId, id, email);
    });
    reply.status(201);
    return invite;
  });

  app.delete("/v1/admin/dealers/:id/invitations/:inv", async (req) => {
    const s = await requireAdmin(req);
    const { id, inv } = parse(z.object({ id: z.string().uuid(), inv: z.string().uuid() }), req.params);
    await withTx(async (tx) => {
      const r = await tx.query(`UPDATE invitations SET revoked_at = now() WHERE id = $1 AND tenant_id = $2 AND accepted_at IS NULL AND revoked_at IS NULL`, [inv, id]);
      if (!r.rowCount) throw notFound("Invitation");
      await audit(tx, s.adminId, id, "invitation.revoked", "invitation", inv, { by_platform_admin: true });
    });
    return { ok: true };
  });
  // ---- website sign-ups (leads) -------------------------------------------------------------
  app.get("/v1/admin/leads", async (req) => {
    await requireAdmin(req);
    const r = await getPool().query(
      `SELECT l.id, l.kind, l.name, l.business, l.phone, l.email, l.city, l.message, l.alt_phone, l.address_line, l.pincode, l.gstin, l.pan, l.status, l.created_at, l.tenant_id, t.name AS dealer_name
         FROM leads l LEFT JOIN tenants t ON t.id = l.tenant_id
        ORDER BY (l.status = 'new') DESC, l.created_at DESC LIMIT 500`,
    );
    return { leads: r.rows };
  });

  app.patch("/v1/admin/leads/:id", async (req) => {
    const s = await requireAdmin(req);
    const { id } = parse(Id, req.params);
    const { status } = parse(z.object({ status: z.enum(["new", "contacted", "closed"]) }), req.body);
    const r = await withTx(async (tx) => {
      const row = (await tx.query(`UPDATE leads SET status = $2, updated_at = now() WHERE id = $1 RETURNING id, status`, [id, status])).rows[0];
      if (!row) throw notFound("Sign-up");
      await writeAudit(tx, { tenant_id: null, actor_type: "platform_admin", actor_id: s.adminId, action: "lead.status_changed", entity_type: "lead", entity_id: id, details: { status } });
      return row;
    });
    return r;
  });

  // ---- AI use and warnings (guardrails, 5 Dec 2026) ------------------------------------------
  app.get("/v1/admin/ai-usage", async (req) => {
    await requireAdmin(req);
    const day = `(now() AT TIME ZONE 'Asia/Kolkata')::date`;
    const pool = getPool();
    const [totals, dealers, alerts, paused] = await Promise.all([
      pool.query(`SELECT kind, calls, refused FROM ai_usage WHERE day = ${day} AND scope = 'all'`),
      pool.query(
        `SELECT t.id, t.name,
                COALESCE(sum(u.calls) FILTER (WHERE u.kind = 'chat'), 0)::int AS chat,
                COALESCE(sum(u.calls) FILTER (WHERE u.kind = 'voice'), 0)::int AS voice,
                COALESCE(sum(u.refused), 0)::int AS refused
           FROM ai_usage u JOIN tenants t ON u.scope = 't:' || t.id::text
          WHERE u.day = ${day}
          GROUP BY t.id, t.name ORDER BY sum(u.calls) DESC LIMIT 20`,
      ),
      pool.query(
        `SELECT a.id, a.day, a.kind, a.scope, a.usage_kind, a.detail, a.created_at, a.seen_at, t.name AS dealer_name
           FROM ai_alerts a LEFT JOIN tenants t ON a.scope = 't:' || t.id::text
          WHERE a.day > ${day} - 30 ORDER BY a.created_at DESC LIMIT 100`,
      ),
      pool.query(`SELECT count(*)::int AS n FROM retailers WHERE chat_paused_until > now()`),
    ]);
    const one = (k: string) => totals.rows.find((r) => r.kind === k) ?? { calls: 0, refused: 0 };
    return {
      limits: aiLimits ?? null,
      today: { chat: one("chat"), voice: one("voice") },
      dealers: dealers.rows,
      alerts: alerts.rows,
      paused_shops: paused.rows[0]?.n ?? 0,
    };
  });

  app.post("/v1/admin/ai-alerts/:id/seen", async (req) => {
    await requireAdmin(req);
    const { id } = parse(Id, req.params);
    const r = await getPool().query(`UPDATE ai_alerts SET seen_at = now() WHERE id = $1 AND seen_at IS NULL RETURNING id`, [id]);
    return { ok: true, changed: r.rowCount };
  });
};
