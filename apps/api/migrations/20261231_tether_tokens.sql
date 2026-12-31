BEGIN;
-- Tokens are encrypted by the API and bound to their owner.
CREATE TABLE IF NOT EXISTS tether_token (
  netid text PRIMARY KEY, delivery bigint NOT NULL, token text NOT NULL
);
-- One row. The lease lets a single API instance collect tokens at a time.
CREATE TABLE IF NOT EXISTS tether_sync (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  cursor bigint NOT NULL DEFAULT 0, lease text,
  lease_until timestamptz NOT NULL DEFAULT '-infinity',
  checked timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO tether_sync DEFAULT VALUES ON CONFLICT DO NOTHING;
COMMIT;
