import { QueryTypes, type Sequelize, type Transaction } from "sequelize";

// A single transactional counter lets every API worker validate its directory caches.
export const MAJOR_REVISION_SETUP_SQL = `
	CREATE TABLE IF NOT EXISTS directory_major_revision (
		singleton boolean PRIMARY KEY CHECK (singleton),
		revision bigint NOT NULL
	)
`;

export async function getMajorRevision(db: Sequelize): Promise<string> {
	const [row] = await db.query<{ revision: string }>("SELECT revision FROM directory_major_revision", {
		type: QueryTypes.SELECT,
	});
	return row?.revision ?? "0";
}

export async function advanceMajorRevision(db: Sequelize, transaction: Transaction) {
	await db.query(`
		INSERT INTO directory_major_revision (singleton, revision) VALUES (true, 1)
		ON CONFLICT (singleton) DO UPDATE SET revision = directory_major_revision.revision + 1
	`, { transaction });
}
