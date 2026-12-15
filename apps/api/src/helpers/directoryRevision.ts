import { setImmediate } from "node:timers/promises";
import { QueryTypes } from "sequelize";
import PersonModel from "./models/PersonModel.js";

// Transaction IDs are equality tokens. A bulk import writes each token at most
// once, and a failed edit rolls back both the person and its cache revision.
export const DIRECTORY_REVISION_SQL = `
	CREATE TABLE IF NOT EXISTS directory_revision (
		singleton BOOLEAN PRIMARY KEY CHECK (singleton),
		roster BIGINT NOT NULL DEFAULT 0,
		majors BIGINT NOT NULL DEFAULT 0
	);
	INSERT INTO directory_revision (singleton) VALUES (TRUE) ON CONFLICT DO NOTHING;

	CREATE OR REPLACE FUNCTION refresh_directory_revision() RETURNS trigger AS $$
	BEGIN
		IF TG_TABLE_NAME = 'person' AND TG_OP = 'UPDATE' THEN
			IF OLD IS NOT DISTINCT FROM NEW THEN RETURN NULL; END IF;
			IF OLD.major IS DISTINCT FROM NEW.major AND
				(to_jsonb(OLD) - 'major') = (to_jsonb(NEW) - 'major') THEN
				UPDATE directory_revision SET majors = txid_current() WHERE majors <> txid_current();
				RETURN NULL;
			END IF;
		END IF;
		UPDATE directory_revision SET roster = txid_current() WHERE roster <> txid_current();
		RETURN NULL;
	END;
	$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

	CREATE OR REPLACE TRIGGER directory_edit AFTER UPDATE ON person
		FOR EACH ROW EXECUTE FUNCTION refresh_directory_revision();
	CREATE OR REPLACE TRIGGER directory_membership AFTER INSERT OR DELETE OR TRUNCATE ON person
		FOR EACH STATEMENT EXECUTE FUNCTION refresh_directory_revision();
`;

export type DirectoryRevision = { roster: string; majors: string };

// Batch simultaneous requests, but never join a database read that started
// before this request. A commit may have happened while that read was in flight.
let queued: Promise<DirectoryRevision> | undefined;
export function readDirectoryRevision(): Promise<DirectoryRevision> {
	queued ??= fetchRevision();
	return queued;
}

async function fetchRevision(): Promise<DirectoryRevision> {
	await setImmediate();
	queued = undefined;
	const [revision] = await PersonModel.sequelize!.query<DirectoryRevision>(
		"SELECT roster, majors FROM directory_revision", { type: QueryTypes.SELECT },
	);
	if(!revision) throw new Error("Directory revision missing");
	return revision;
}
