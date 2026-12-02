-- Live order desk (1 Dec 2026): who on the staff is online and what they are looking at, so two
-- people don't work the same order; plus an index for the live activity feed, which is read from
-- audit_events (every change already writes one).
--
-- One row per staff member per distributor, updated by a heartbeat from the dashboard. Rows are
-- never deleted (no hard deletes): someone is "online" while last_seen_at is recent.
CREATE TABLE staff_presence (
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  user_id       uuid NOT NULL REFERENCES users(id),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  page          text NOT NULL DEFAULT 'other' CHECK (page IN ('today', 'orders', 'chats', 'catalogue', 'shops', 'staff', 'other')),
  order_id      uuid,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders (tenant_id, id)
);

GRANT SELECT, INSERT, UPDATE ON staff_presence TO fmcg_app;
ALTER TABLE staff_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_presence FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON staff_presence USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));

-- Newest events first for one distributor: the activity feed and the live "anything new?" check.
CREATE INDEX audit_events_recent_idx ON audit_events (tenant_id, created_at DESC);
