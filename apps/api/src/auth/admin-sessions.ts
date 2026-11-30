// Sessions for the platform admin app (apps/admin, served at /admin/). Separate cookie and table
// from dealer staff and shops: an admin session only ever reaches the /v1/admin routes, and a
// staff or shop cookie never does.
import type { FastifyReply, FastifyRequest } from "fastify";
import { getPool } from "@fmcg/db";
import { ApiError, unauthenticated } from "../lib/errors";
import { newToken, sha256 } from "./sessions";

export const ADMIN_COOKIE = "fmcg_admin";
export const ADMIN_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
/** Between a correct password and a correct authenticator code. */
export const ADMIN_PASSWORD_STAGE_TTL_MS = 10 * 60 * 1000;

/**
 * Two-step sign-in: a session starts at stage "password" (only the authenticator routes accept it)
 * and becomes "full" after a correct code, with a new token.
 */
export type AdminStage = "password" | "full";

export interface AdminSession {
  adminId: string;
  email: string;
  displayName: string;
  tokenHash: string;
  stage: AdminStage;
  codeAttempts: number;
  totpEnabled: boolean;
}

export async function createAdminSession(adminId: string, stage: AdminStage, req: FastifyRequest, reply: FastifyReply, secureCookie: boolean): Promise<void> {
  const token = newToken();
  const expires = new Date(Date.now() + (stage === "full" ? ADMIN_SESSION_TTL_MS : ADMIN_PASSWORD_STAGE_TTL_MS));
  await getPool().query(`INSERT INTO platform_admin_sessions (token_hash, admin_id, expires_at, user_agent, ip, stage) VALUES ($1,$2,$3,$4,$5,$6)`, [
    sha256(token),
    adminId,
    expires,
    String(req.headers["user-agent"] ?? "").slice(0, 300),
    req.ip,
    stage,
  ]);
  reply.setCookie(ADMIN_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: secureCookie, path: "/", expires });
}

/** The admin's session at any stage (for the two-step routes and /me). */
export async function loadAdmin(req: FastifyRequest): Promise<AdminSession> {
  const token = req.cookies?.[ADMIN_COOKIE];
  if (!token) throw unauthenticated();
  const tokenHash = sha256(token);
  const row = (
    await getPool().query<{ id: string; email: string; display_name: string; stage: AdminStage; code_attempts: number; totp_enabled: boolean }>(
      `SELECT a.id, a.email, a.display_name, s.stage, s.code_attempts, (a.totp_secret IS NOT NULL) AS totp_enabled
         FROM platform_admin_sessions s JOIN platform_admins a ON a.id = s.admin_id AND a.active
        WHERE s.token_hash = $1 AND s.expires_at > now() AND s.revoked_at IS NULL`,
      [tokenHash],
    )
  ).rows[0];
  if (!row) throw unauthenticated();
  void getPool()
    .query(`UPDATE platform_admin_sessions SET last_seen_at = now() WHERE token_hash = $1 AND last_seen_at < now() - interval '1 minute'`, [tokenHash])
    .catch(() => undefined);
  return {
    adminId: row.id,
    email: row.email,
    displayName: row.display_name,
    tokenHash,
    stage: row.stage,
    codeAttempts: row.code_attempts,
    totpEnabled: row.totp_enabled,
  };
}

/** A fully signed-in admin (password and authenticator code). Every dealer route requires this. */
export async function requireAdmin(req: FastifyRequest): Promise<AdminSession> {
  const s = await loadAdmin(req);
  if (s.stage !== "full") throw new ApiError(401, "SECOND_STEP_REQUIRED", "Enter the code from your authenticator app.");
  return s;
}

export async function destroyAdminSession(tokenHash: string): Promise<void> {
  await getPool().query(`UPDATE platform_admin_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL`, [tokenHash]);
}
