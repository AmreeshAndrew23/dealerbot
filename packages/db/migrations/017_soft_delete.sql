-- No hard deletes (user rule, 28 Nov 2026): rows are marked, never removed, so every change can be
-- traced and undone. Each table that the app used to DELETE from gets a timestamp; reads skip
-- marked rows. A test (apps/api/test/no-hard-delete.test.ts) fails on any DELETE in app code.

-- Sign-ins: signing out, a new password, a removed user or a new shop access code end a session.
ALTER TABLE sessions                ADD COLUMN revoked_at timestamptz;
ALTER TABLE retailer_sessions       ADD COLUMN revoked_at timestamptz;
ALTER TABLE platform_admin_sessions ADD COLUMN revoked_at timestamptz;

-- Staff invitations: cancelled or replaced by a newer one.
ALTER TABLE invitations ADD COLUMN revoked_at timestamptz;

-- "Messaged but not connected": dismissed by staff, or the number was added as a shop.
ALTER TABLE unknown_senders ADD COLUMN dismissed_at timestamptz;

-- Product details replaced on edit: a removed pack size, a cleared purchase rate, stock no longer tracked.
ALTER TABLE sku_units    ADD COLUMN deleted_at timestamptz;
ALTER TABLE prices       ADD COLUMN deleted_at timestamptz;
ALTER TABLE stock_levels ADD COLUMN deleted_at timestamptz;

-- A product name taken off a product's list is kept as 'removed' (it was deleted before).
ALTER TABLE sku_aliases DROP CONSTRAINT sku_aliases_status_check;
ALTER TABLE sku_aliases ADD CONSTRAINT sku_aliases_status_check CHECK (status IN ('approved', 'suggested', 'rejected', 'removed'));

-- Belt and braces: the app's database role may not delete from any table.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('REVOKE DELETE ON %I FROM fmcg_app', t.tablename);
  END LOOP;
END $$;
-- ...and tables created by later migrations do not get DELETE either.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE DELETE ON TABLES FROM fmcg_app;
