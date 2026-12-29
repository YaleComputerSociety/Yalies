-- Run manually once all plaintext-writing revisions have drained.
-- Only the encrypted writer uses versioned request hashes.
BEGIN;
SET LOCAL lock_timeout = '5s';
DELETE FROM recents
WHERE request_hash IS NULL OR request_hash NOT LIKE 'v1:%';
COMMIT;
