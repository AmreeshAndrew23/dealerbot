-- Shops joining a dealer must give owner name, address, city, PIN, GSTIN and PAN (user, 30 Nov 2026).
-- Required by the app for new shops; optional here so shops added before stay valid.
ALTER TABLE retailers
  ADD COLUMN city text CHECK (city IS NULL OR length(city) <= 80),
  ADD COLUMN pan  text CHECK (pan IS NULL OR pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$');
