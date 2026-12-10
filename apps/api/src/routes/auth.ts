import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { z } from "zod";
import { getPool, withTx, writeAudit } from "@fmcg/db";
import { hashPassword, passwordProblem, verifyPassword } from "../auth/password";
import { permissionsFor, type Role } from "../auth/permissions";
import { createSession, destroySession, newToken, sha256, SESSION_COOKIE } from "../auth/sessions";
import type { SendMail } from "../lib/mail";
import { requireStaff } from "../auth/plugin";
import { ApiError, badRequest, forbidden, notFound } from "../lib/errors";
import { parse } from "../lib/validate";

// Simple in-process brute-force guard: 8 failures per email+IP per 15 minutes.
const failures = new Map<string, { n: number; until: number }>();
const WINDOW = 15 * 60 * 1000;
function checkThrottle(key: string) {
  const f = failures.get(key);
  if (f && f.until > Date.now() && f.n >= 8) throw new ApiError(429, "RATE_LIMITED", "Too many attempts. Try again in 15 minutes.");
}
function recordFailure(key: string) {
  const f = failures.get(key);
  if (!f || f.until < Date.now()) failures.set(key, { n: 1, until: Date.now() + WINDOW });
  else f.n++;
}

export async function describeMe(userId: string, tenantId: string, role: Role) {
  const r = await getPool().query<{ id: string; name: string; timezone: string; role: Role; email: string; display_name: string }>(
    `SELECT t.id, t.name, t.timezone, m.role, u.email, u.display_name
       FROM memberships m JOIN tenants t ON t.id = m.tenant_id JOIN users u ON u.id = m.user_id
      WHERE m.user_id = $1 AND m.active AND t.status = 'active' ORDER BY t.name`,
    [userId],
  );
  const current = r.rows.find((x) => x.id === tenantId);
  const u = r.rows[0];
  return {
    user: { id: userId, email: u?.email, display_name: u?.display_name },
    tenant: current ? { id: current.id, name: current.name, timezone: current.timezone } : null,
    role,
    permissions: permissionsFor(role),
    tenants: r.rows.map((x) => ({ id: x.id, name: x.name, role: x.role })),
  };
}

const RESET_TTL_MINUTES = 30;
// Forgot-password requests: 3 per email+IP and 20 per IP per 15 minutes (stops mail-bombing).
const resetRequests = new Map<string, { n: number; until: number }>();
function allowResetRequest(key: string, max: number): boolean {
  const r = resetRequests.get(key);
  if (!r || r.until < Date.now()) {
    resetRequests.set(key, { n: 1, until: Date.now() + WINDOW });
    return true;
  }
  return ++r.n <= max;
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const authRoutes: FastifyPluginAsync<{ secureCookie: boolean; sendMail: SendMail; publicUrl: string }> = async (app, { secureCookie, sendMail, publicUrl }) => {
  const throttleKey = (req: FastifyRequest, email: string) => `${email.toLowerCase()}|${req.ip}`;

  app.post("/v1/auth/login", async (req, reply) => {
    const body = parse(z.object({ email: z.string().email(), password: z.string().min(1), tenant_id: z.string().uuid().optional() }), req.body);
    const key = throttleKey(req, body.email);
    checkThrottle(key);
    const u = (
      await getPool().query<{ id: string; password_hash: string | null }>(
        `SELECT id, password_hash FROM users WHERE lower(email) = lower($1) AND active`,
        [body.email],
      )
    ).rows[0];
    // Always run a hash comparison so timing does not reveal whether the email exists.
    const ok = await verifyPassword(body.password, u?.password_hash ?? "scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA==$AAAA");
    if (!u || !ok) {
      recordFailure(key);
      throw new ApiError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    }
    const m = (
      await getPool().query<{ tenant_id: string; role: Role; status: string }>(
        `SELECT m.tenant_id, m.role, t.status FROM memberships m JOIN tenants t ON t.id = m.tenant_id
          WHERE m.user_id = $1 AND m.active ORDER BY (t.status = 'active') DESC, (m.tenant_id = $2) DESC, m.created_at`,
        [u.id, body.tenant_id ?? null],
      )
    ).rows[0];
    if (!m) throw forbidden("Your account is not active for any distributor.");
    if (m.status !== "active") throw new ApiError(403, "DEALER_SUSPENDED", "This distributor's account is suspended. Contact support.");
    failures.delete(key);
    await createSession(u.id, m.tenant_id, req, reply, secureCookie);
    await withTx((tx) =>
      writeAudit(tx, { tenant_id: m.tenant_id, actor_type: "user", actor_id: u.id, action: "auth.login", entity_type: "user", entity_id: u.id }),
    );
    return describeMe(u.id, m.tenant_id, m.role);
  });

  app.post("/v1/auth/logout", async (req, reply) => {
    if (req.staff) await destroySession(req.staff.tokenHash);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/v1/auth/me", async (req) => {
    const s = requireStaff(req);
    return describeMe(s.userId, s.tenantId, s.role);
  });

  app.post("/v1/auth/switch-tenant", async (req, reply) => {
    const s = requireStaff(req);
    const body = parse(z.object({ tenant_id: z.string().uuid() }), req.body);
    const m = (
      await getPool().query<{ role: Role }>(`SELECT m.role FROM memberships m JOIN tenants t ON t.id = m.tenant_id AND t.status = 'active' WHERE m.user_id = $1 AND m.tenant_id = $2 AND m.active`, [s.userId, body.tenant_id])
    ).rows[0];
    if (!m) throw notFound("Distributor");
    await destroySession(s.tokenHash);
    await createSession(s.userId, body.tenant_id, req, reply, secureCookie);
    return describeMe(s.userId, body.tenant_id, m.role);
  });

  // Public: shows who an invitation is for, so the accept page can greet the person.
  app.get("/v1/auth/invitations/:token", async (req) => {
    const { token } = req.params as { token: string };
    const r = await getPool().query<{ email: string; role: Role; tenant_name: string }>(
      `SELECT i.email, i.role, t.name AS tenant_name FROM invitations i JOIN tenants t ON t.id = i.tenant_id AND t.status = 'active'
        WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`,
      [sha256(token)],
    );
    const i = r.rows[0];
    if (!i) throw notFound("Invitation");
    const exists = (await getPool().query(`SELECT 1 FROM users WHERE lower(email) = lower($1)`, [i.email])).rowCount;
    return { email: i.email, role: i.role, tenant_name: i.tenant_name, existing_user: Boolean(exists) };
  });

  app.post("/v1/auth/accept-invite", async (req, reply) => {
    const body = parse(
      z.object({ token: z.string().min(10), password: z.string(), display_name: z.string().trim().min(1).max(100).optional() }),
      req.body,
    );
    const result = await withTx(async (tx) => {
      const inv = (
        await tx.query<{ id: string; tenant_id: string; email: string; role: Role }>(
          `SELECT i.id, i.tenant_id, i.email, i.role FROM invitations i JOIN tenants t ON t.id = i.tenant_id AND t.status = 'active'
            WHERE i.token_hash = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now() FOR UPDATE OF i`,
          [sha256(body.token)],
        )
      ).rows[0];
      if (!inv) throw notFound("Invitation");
      let user = (
        await tx.query<{ id: string; password_hash: string | null }>(`SELECT id, password_hash FROM users WHERE lower(email) = lower($1)`, [inv.email])
      ).rows[0];
      if (user) {
        if (!(await verifyPassword(body.password, user.password_hash))) {
          throw new ApiError(401, "INVALID_CREDENTIALS", "You already have an account: enter your existing password.");
        }
      } else {
        const problem = passwordProblem(body.password);
        if (problem) throw badRequest(problem);
        if (!body.display_name) throw badRequest("Your name is required.");
        user = (
          await tx.query<{ id: string; password_hash: string | null }>(
            `INSERT INTO users (auth_subject, email, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id, password_hash`,
            [`local:${inv.email.toLowerCase()}`, inv.email, body.display_name, await hashPassword(body.password)],
          )
        ).rows[0]!;
      }
      await tx.query(
        `INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,$3)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, active = true, updated_at = now()`,
        [inv.tenant_id, user.id, inv.role],
      );
      await tx.query(`UPDATE invitations SET accepted_at = now() WHERE id = $1`, [inv.id]);
      await writeAudit(tx, {
        tenant_id: inv.tenant_id,
        actor_type: "user",
        actor_id: user.id,
        action: "invitation.accepted",
        entity_type: "invitation",
        entity_id: inv.id,
        details: { role: inv.role },
      });
      return { userId: user.id, tenantId: inv.tenant_id, role: inv.role };
    });
    await createSession(result.userId, result.tenantId, req, reply, secureCookie);
    return describeMe(result.userId, result.tenantId, result.role);
  });

  // ---- Forgot password ------------------------------------------------------------------------
  // The answer is the same whether or not the email has an account, so it cannot be used to find
  // out who works where. The link is emailed (Brevo), works once, for 30 minutes.
  app.post("/v1/auth/forgot-password", async (req) => {
    const { email } = parse(z.object({ email: z.string().trim().email().max(200) }), req.body);
    if (!allowResetRequest(`${email.toLowerCase()}|${req.ip}`, 3) || !allowResetRequest(`ip|${req.ip}`, 20)) {
      throw new ApiError(429, "RATE_LIMITED", "Too many requests. Try again in 15 minutes.");
    }
    const u = (
      await getPool().query<{ id: string; email: string; display_name: string }>(
        `SELECT id, email, display_name FROM users WHERE lower(email) = lower($1) AND active AND password_hash IS NOT NULL`,
        [email],
      )
    ).rows[0];
    if (u) {
      const token = newToken();
      await withTx(async (tx) => {
        await tx.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [u.id]);
        await tx.query(`INSERT INTO password_resets (user_id, token_hash, expires_at, ip) VALUES ($1,$2, now() + make_interval(mins => $3), $4)`, [
          u.id,
          sha256(token),
          RESET_TTL_MINUTES,
          req.ip,
        ]);
        await writeAudit(tx, { tenant_id: null, actor_type: "system", actor_id: req.ip, action: "auth.password_reset_requested", entity_type: "user", entity_id: u.id });
      });
      const link = `${publicUrl.replace(/\/$/, "")}/reset-password?token=${token}`;
      // Sent after answering, so the response time does not reveal whether the account exists.
      void sendMail({
        to: u.email,
        subject: "Reset your OrderHippo password",
        text: `Hello ${u.display_name},

Someone (hopefully you) asked to reset your OrderHippo password. Open this link within ${RESET_TTL_MINUTES} minutes to choose a new one:

${link}

If you did not ask for this, ignore this email: your password stays the same.`,
        html: `<p>Hello ${esc(u.display_name)},</p><p>Someone (hopefully you) asked to reset your OrderHippo password. Open this link within ${RESET_TTL_MINUTES} minutes to choose a new one:</p><p><a href="${esc(link)}">Choose a new password</a></p><p>If you did not ask for this, ignore this email: your password stays the same.</p>`,
      }).catch((err) => req.log.error({ err }, "password reset email failed"));
    }
    return { ok: true };
  });

  app.get("/v1/auth/reset-password/:token", async (req) => {
    const { token } = parse(z.object({ token: z.string().min(10).max(200) }), req.params);
    const r = (
      await getPool().query<{ email: string }>(
        `SELECT u.email FROM password_resets p JOIN users u ON u.id = p.user_id AND u.active
          WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > now()`,
        [sha256(token)],
      )
    ).rows[0];
    if (!r) throw new ApiError(404, "RESET_LINK_INVALID", "This link has expired or was already used. Ask for a new one.");
    return { email: r.email };
  });

  app.post("/v1/auth/reset-password", async (req) => {
    const body = parse(z.object({ token: z.string().min(10).max(200), password: z.string() }), req.body);
    const problem = passwordProblem(body.password);
    if (problem) throw badRequest(problem);
    const hash = await hashPassword(body.password);
    const email = await withTx(async (tx) => {
      const r = (
        await tx.query<{ id: string; user_id: string; email: string }>(
          `SELECT p.id, p.user_id, u.email FROM password_resets p JOIN users u ON u.id = p.user_id AND u.active
            WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > now() FOR UPDATE OF p`,
          [sha256(body.token)],
        )
      ).rows[0];
      if (!r) throw new ApiError(404, "RESET_LINK_INVALID", "This link has expired or was already used. Ask for a new one.");
      await tx.query(`UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, [r.user_id, hash]);
      await tx.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [r.user_id]);
      // Signed out everywhere: whoever knew the old password loses access now.
      await tx.query(`UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [r.user_id]);
      await writeAudit(tx, { tenant_id: null, actor_type: "user", actor_id: r.user_id, action: "auth.password_reset", entity_type: "user", entity_id: r.user_id });
      return r.email;
    });
    for (const k of failures.keys()) if (k.startsWith(email.toLowerCase() + "|")) failures.delete(k);
    return { ok: true, email };
  });
};
