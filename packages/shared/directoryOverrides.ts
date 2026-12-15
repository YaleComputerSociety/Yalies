import { PROFILE_REVIEW_FIELDS, type ReviewCorrections } from "./profileChanges.js";

// A missing key follows the roster. An explicit null preserves an intentional clear.
// No foreign keys to person (replaced on import) or user_profile (optional).
export type DirectoryOverrides = ReviewCorrections & { major?: string | null };
export const DIRECTORY_FIELDS = [...PROFILE_REVIEW_FIELDS.map(field => field.key), "major"] as const;

export const DIRECTORY_OVERRIDE_SCHEMA_SQL = `
	CREATE TABLE IF NOT EXISTS directory_override (
		netid VARCHAR(255) PRIMARY KEY,
		fields JSONB NOT NULL CHECK (jsonb_typeof(fields) = 'object')
	);
	-- Older deployments used a ten-character state column. Accept full state names.
	DO $$ BEGIN
		IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('person')
			AND attname = 'address_state' AND atttypid = 'varchar'::regtype AND atttypmod = 14) THEN
			ALTER TABLE person ALTER COLUMN address_state TYPE VARCHAR(255);
		END IF;
	END $$;
`;

// Call after locking/updating the matching person, in the same transaction.
export const SAVE_DIRECTORY_OVERRIDES_SQL = `
	INSERT INTO directory_override (netid, fields) VALUES (LOWER(TRIM(:netid)), CAST(:fields AS JSONB))
	ON CONFLICT (netid) DO UPDATE SET fields = directory_override.fields || EXCLUDED.fields
	RETURNING fields
`;
