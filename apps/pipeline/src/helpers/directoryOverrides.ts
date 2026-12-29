import { QueryTypes, type Sequelize, type Transaction } from "sequelize";
import {
	ALLOWED_MAJORS, blankReviewNames, DIRECTORY_FIELDS, SAVE_DIRECTORY_OVERRIDES_SQL, US_STATES,
	parseLocation, type DbRow, type DirectoryOverrides, type ParsedLocation,
} from "yalies-shared";

export function directoryLocation(
	address: string | null | undefined, fields: DirectoryOverrides, current: Partial<ParsedLocation> = {},
): ParsedLocation {
	// A City edit replaces the roster address line, not its separate location
	// fields. Keep parsing full addresses from imports and older requests.
	const cityOnly = fields.address && !/[,\n]/.test(fields.address);
	const parsed = cityOnly
		? { address_state: current.address_state ?? null, address_country: current.address_country ?? null }
		: parseLocation(address);
	const state = fields.address_state;
	const country = fields.address_country;
	// An explicit state or country wins over a conflicting inference. Do not
	// resurrect a cleared field or infer a US state for an international city.
	if (country !== undefined && !/^(united states|usa|us)$/i.test(country ?? "")) parsed.address_state = null;
	if (state && Object.hasOwn(US_STATES, state.toUpperCase())) parsed.address_country = "United States";
	return {
		address_state: state === undefined ? parsed.address_state : state,
		address_country: country === undefined ? parsed.address_country : country,
	};
}

export async function readDirectoryOverrides(sql: Sequelize, transaction?: Transaction) {
	const result = new Map<string, DirectoryOverrides>();
	// Standalone previews also run on databases that predate the two app servers.
	const [table] = await sql.query<{ present: boolean }>(
		"SELECT to_regclass('directory_override') IS NOT NULL AS present", { type: QueryTypes.SELECT, transaction });
	if (!table.present) return result;
	const rows = await sql.query<{ netid: string; fields: DirectoryOverrides }>(
		"SELECT netid, fields FROM directory_override", { type: QueryTypes.SELECT, transaction });
	for (const { netid, fields } of rows) result.set(netid, fields);
	return result;
}

export function applyDirectoryOverrides(row: DbRow, fields: DirectoryOverrides) {
	if (fields.major != null && !ALLOWED_MAJORS.includes(fields.major)) throw new Error("Unapproved major override");
	if (blankReviewNames(fields).length) throw new Error("Blank name override");
	if (fields.first_name) row.first_name = fields.first_name;
	if (fields.last_name) row.last_name = fields.last_name;
	if (fields.major !== undefined) row.major = fields.major ?? undefined;
	if (fields.address !== undefined) row.address = fields.address ?? undefined;
	const location = directoryLocation(row.address, fields, row);
	row.address_state = location.address_state ?? undefined;
	row.address_country = location.address_country ?? undefined;
}

// The caller holds the person row lock. Store only intentional edits, never
// derived state/country. A later correction replaces only its own key.
export async function saveDirectoryOverrides(
	sql: Sequelize, transaction: Transaction, netid: string | null, changes: DirectoryOverrides,
) {
	const fields = Object.fromEntries(DIRECTORY_FIELDS
		.filter(key => changes[key] !== undefined).map(key => [key, changes[key]]));
	if (!netid?.trim() || !Object.keys(fields).length) return fields;
	const [saved] = await sql.query<{ fields: DirectoryOverrides }>(SAVE_DIRECTORY_OVERRIDES_SQL, {
		type: QueryTypes.SELECT, transaction, replacements: { netid, fields: JSON.stringify(fields) },
	});
	return saved.fields;
}
