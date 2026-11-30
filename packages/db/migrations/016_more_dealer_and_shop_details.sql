-- More joining details (user request, 28 Nov 2026): a second phone and PAN for dealers, address and
-- tax details for shops, and the same on website sign-ups so "Add as dealer" starts filled in.
-- All optional in the database so existing rows stay valid; the forms ask for the key ones.

ALTER TABLE tenants
  ADD COLUMN alt_phone text CHECK (alt_phone IS NULL OR alt_phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN pan       text CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');

ALTER TABLE retailers
  ADD COLUMN alt_phone    text CHECK (alt_phone IS NULL OR alt_phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN address_line text CHECK (address_line IS NULL OR length(address_line) <= 300),
  ADD COLUMN pincode      text CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'),
  ADD COLUMN gstin        text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$');

ALTER TABLE leads
  ADD COLUMN alt_phone    text CHECK (alt_phone IS NULL OR alt_phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN address_line text CHECK (address_line IS NULL OR length(address_line) <= 300),
  ADD COLUMN pincode      text CHECK (pincode IS NULL OR pincode ~ '^[1-9][0-9]{5}$'),
  ADD COLUMN gstin        text CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  ADD COLUMN pan          text CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');
