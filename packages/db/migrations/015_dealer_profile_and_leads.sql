-- Dealer business details and sign-ups from the public website (user request, 27 Nov 2026).

-- What the App admin records about a dealer when adding them (only the name was kept before).
-- All optional in the database so existing dealers stay valid; the admin form asks for the key ones.
ALTER TABLE tenants
  ADD COLUMN legal_name      text CHECK (legal_name IS NULL OR length(legal_name) <= 160),   -- as on the GST certificate
  ADD COLUMN gstin           text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  ADD COLUMN contact_name    text CHECK (contact_name IS NULL OR length(contact_name) <= 100),
  ADD COLUMN contact_phone   text CHECK (contact_phone IS NULL OR contact_phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN contact_email   text CHECK (contact_email IS NULL OR length(contact_email) <= 200),
  ADD COLUMN address_line    text CHECK (address_line IS NULL OR length(address_line) <= 300),
  ADD COLUMN city            text CHECK (city IS NULL OR length(city) <= 80),
  ADD COLUMN district        text CHECK (district IS NULL OR length(district) <= 80),
  ADD COLUMN state           text CHECK (state IS NULL OR length(state) <= 80),
  ADD COLUMN pincode         text CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'),
  ADD COLUMN brands          text CHECK (brands IS NULL OR length(brands) <= 300),          -- companies they distribute
  ADD COLUMN areas_served    text CHECK (areas_served IS NULL OR length(areas_served) <= 300),
  ADD COLUMN shop_count      integer CHECK (shop_count IS NULL OR shop_count BETWEEN 0 AND 100000),
  ADD COLUMN billing_software text CHECK (billing_software IS NULL OR length(billing_software) <= 80),
  ADD COLUMN admin_notes     text CHECK (admin_notes IS NULL OR length(admin_notes) <= 2000);

-- "Join as a dealer" / "Get the app for my shop" from the public website. Read only by platform
-- admins (system mode); staff of any dealer never see them.
CREATE TABLE leads (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('dealer', 'shop')),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  business    text CHECK (business IS NULL OR length(business) <= 160),
  phone       text NOT NULL CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email       text CHECK (email IS NULL OR length(email) <= 200),
  city        text CHECK (city IS NULL OR length(city) <= 80),
  message     text CHECK (message IS NULL OR length(message) <= 1000),
  status      text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'added', 'closed')),
  tenant_id   uuid REFERENCES tenants(id),        -- set when the lead became a dealer
  ip          text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX leads_status_idx ON leads (status, created_at DESC);
REVOKE ALL ON leads FROM fmcg_app;
