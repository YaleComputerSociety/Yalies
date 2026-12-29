import { QueryTypes } from "sequelize";
import type { DirectoryVisibility } from "yalies-shared";
import PersonModel from "./models/PersonModel.js";

const fields: Record<string, keyof DirectoryVisibility> = {
	major: "major",
	address: "location", address_state: "location", address_country: "location",
};

// Keep privacy choices independent of optional social profiles and roster imports.
// Build the projection from the same fixed attributes that Sequelize reads.
export function directoryVisibilitySql() {
	const columns = Object.keys(PersonModel.getAttributes()).map(name => {
		// Match the old CASE expressions' unbounded column types when replacing the view.
		if(name === "school" || name === "school_code") return `COALESCE(p."${name}", NULL) AS "${name}"`;
		const field = fields[name];
		return field ? `CASE WHEN v.${field} IS FALSE THEN NULL ELSE p."${name}" END AS "${name}"` : `p."${name}"`;
	});
	return `
		CREATE TABLE IF NOT EXISTS directory_visibility (
			netid TEXT PRIMARY KEY,
			major BOOLEAN NOT NULL DEFAULT TRUE,
			location BOOLEAN NOT NULL DEFAULT TRUE
		);
		CREATE OR REPLACE VIEW directory_person AS
			SELECT ${columns.join(", ")}
			FROM person p LEFT JOIN directory_visibility v ON v.netid = LOWER(TRIM(p.netid));
		CREATE OR REPLACE TRIGGER directory_visibility_changed
			AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON directory_visibility
			FOR EACH STATEMENT EXECUTE FUNCTION refresh_directory_revision();
	`;
}

export async function getVisibility(netid: string): Promise<DirectoryVisibility> {
	const [row] = await PersonModel.sequelize!.query<DirectoryVisibility>(
		"SELECT major, location FROM directory_visibility WHERE netid = LOWER(TRIM($netid))",
		{ bind: { netid }, type: QueryTypes.SELECT },
	);
	return row ?? { major: true, location: true };
}

export async function saveVisibility(netid: string, field: keyof DirectoryVisibility, visible: boolean) {
	// Each write changes just one switch, even across concurrent sessions.
	const [row] = await PersonModel.sequelize!.query<DirectoryVisibility>(`
		INSERT INTO directory_visibility (netid, ${field}) VALUES (LOWER(TRIM($netid)), $visible)
		ON CONFLICT (netid) DO UPDATE SET ${field} = EXCLUDED.${field}
		RETURNING major, location
	`, { bind: { netid, visible }, type: QueryTypes.SELECT });
	return row;
}
