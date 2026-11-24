-- Forgot password (staff) and two-step sign-in for platform admins (user request, 22 Nov 2026).

-- One-time password-reset links, emailed to staff. Only the token's hash is stored; a link works
-- once, for 30 minutes, and using it signs the person out everywhere.
CREATE TABLE password_resets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX password_resets_user_idx ON password_resets (user_id, created_at);
REVOKE ALL ON password_resets FROM fmcg_app;

-- Platform admins must use an authenticator app (TOTP, RFC 6238) after their password.
-- A session starts at stage 'password' and only becomes 'full' after a correct code.
ALTER TABLE platform_admins
  ADD COLUMN totp_secret         text,          -- base32; set once enrolment is confirmed
  ADD COLUMN totp_pending_secret text,          -- shown during enrolment, until the first correct code
  ADD COLUMN totp_enabled_at     timestamptz,
  ADD COLUMN totp_last_step      bigint;        -- the last accepted time step: a code is never accepted twice

ALTER TABLE platform_admin_sessions
  ADD COLUMN stage         text NOT NULL DEFAULT 'password' CHECK (stage IN ('password', 'full')),
  ADD COLUMN code_attempts integer NOT NULL DEFAULT 0;
-- Sessions made before two-step sign-in existed must sign in again.
DELETE FROM platform_admin_sessions;
