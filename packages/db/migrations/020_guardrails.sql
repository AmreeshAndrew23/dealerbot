-- Guardrails against misuse (5 Dec 2026).
--
-- 1. Abusive or trick chat messages: the chat is flagged for staff ("misuse"), and a shop that keeps
--    doing it has its chat paused for a while. Staff can turn it back on. Nothing is deleted: the
--    pause is a time, and the count of recent misuse is kept on the shop.
-- 2. The assistant's daily limits (AI cost caps): when a shop, a dealer or the whole service reaches
--    its limit, the chat goes to staff ("ai_limit") instead of the assistant.
ALTER TABLE conversations DROP CONSTRAINT conversations_needs_attention_check;
ALTER TABLE conversations ADD CONSTRAINT conversations_needs_attention_check
  CHECK (needs_attention IN ('question', 'cancel_request', 'handoff', 'missed_message', 'misuse', 'ai_limit'));

ALTER TABLE retailers
  ADD COLUMN chat_paused_until timestamptz,
  ADD COLUMN misuse_count      integer NOT NULL DEFAULT 0 CHECK (misuse_count >= 0),
  ADD COLUMN misuse_last_at    timestamptz;

-- AI calls per day, counted for the whole service ('all'), each dealer ('t:<id>') and each shop
-- ('r:<id>'). Platform data: only the API's system mode and App admin read it.
CREATE TABLE ai_usage (
  day        date NOT NULL,
  scope      text NOT NULL CHECK (scope = 'all' OR scope ~ '^[tr]:[0-9a-f-]{36}$'),
  kind       text NOT NULL CHECK (kind IN ('chat', 'voice')),
  calls      integer NOT NULL DEFAULT 0,
  refused    integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, scope, kind)
);
REVOKE ALL ON ai_usage FROM fmcg_app;

-- Warnings for App admin: a limit nearly or fully used, or the OpenAI account out of credit.
-- One per kind and scope per day; "seen" is set when an admin dismisses it.
CREATE TABLE ai_alerts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  day        date NOT NULL,
  kind       text NOT NULL CHECK (kind IN ('near_limit', 'limit_reached', 'credit_out')),
  scope      text NOT NULL,
  usage_kind text CHECK (usage_kind IS NULL OR usage_kind IN ('chat', 'voice')),
  detail     text CHECK (detail IS NULL OR length(detail) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  seen_at    timestamptz,
  UNIQUE (day, kind, scope, usage_kind)
);
REVOKE ALL ON ai_alerts FROM fmcg_app;
