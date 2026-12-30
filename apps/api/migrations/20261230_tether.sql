BEGIN;
CREATE TABLE IF NOT EXISTS tether_login (
  id text PRIMARY KEY, browser_hash text NOT NULL, state text NOT NULL,
  challenge text NOT NULL, callback text NOT NULL,
  expires timestamptz NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE TABLE IF NOT EXISTS tether_code (
  hash text PRIMARY KEY, netid text NOT NULL, client text NOT NULL,
  callback text NOT NULL, challenge text NOT NULL,
  expires timestamptz NOT NULL DEFAULT now() + interval '60 seconds'
);
CREATE INDEX IF NOT EXISTS tether_login_expiry ON tether_login(expires);
CREATE INDEX IF NOT EXISTS tether_code_expiry ON tether_code(expires);
COMMIT;
