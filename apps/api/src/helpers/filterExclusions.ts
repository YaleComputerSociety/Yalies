import { US_STATES } from "yalies-shared";
import { birthDateWhere, parseBirthDate } from "./birthDates.js";
import { buildInitialsSearch, normalizeInitials } from "./nameSearch.js";
import { Op, Sequelize, type WhereOptions } from "sequelize";

const EXCLUDABLE_FIELDS = new Set(["city", "city_state", "name", "initials", "is_saved", "netid", "upi", "email", "year", "college", "major", "address_country", "address_state", "birth_date", "has_yalemoji"]);
export type ExcludedFilters = Record<string, string[]>;

// Bind the locality to a real state. A city alone uses the separate city filter.
export function validateCities(input: unknown) {
	if(input === undefined) return;
	if(!Array.isArray(input) || input.length > 20 || input.some(value =>
		typeof value !== "string" || !/^\p{L}[\p{L}\p{M} .’'-]{0,99}, [A-Z]{2}$/u.test(value)
		|| !Object.hasOwn(US_STATES, value.slice(-2)))) throw new Error("Expected City, ST");
}

export function validateCityNames(input: unknown) {
	if(input === undefined) return;
	if(!Array.isArray(input) || input.length > 20 || input.some(value =>
		typeof value !== "string" || !/^\p{L}[\p{L}\p{M} .’'-]{1,99}$/u.test(value))) throw new Error("Expected city names");
}

// Compare with a boolean instead of wrapping in Op.not, which Sequelize ignores here.
function cityNameMatch(city: string, matches = true) {
	return Sequelize.where(Sequelize.fn("yalies_city_match", Sequelize.col("address"), city), matches) as unknown as WhereOptions;
}

function cityMatch(value: string): WhereOptions {
	const [city, state] = value.split(", ");
	const address = Sequelize.fn("yalies_normalize_name", Sequelize.col("address"));
	const term = Sequelize.fn("yalies_normalize_name", city);
	// The visibility view masks private addresses. Normalize both sides and
	// compare against words within the stored address, which can include a ZIP.
	return { address_state: state, [Op.or]: [
		Sequelize.where(Sequelize.fn("strpos", address, term), Op.gt, 0),
		Sequelize.where(Sequelize.fn("word_similarity", term, address), Op.gte, 0.55),
	] };
}

export function parseExcludedFilters(input: unknown): ExcludedFilters {
	if(input == null) return {};
	if(typeof input !== "object" || Array.isArray(input)) throw new Error("Excluded filters must be an object");
	const result: ExcludedFilters = {};
	for(const [field, values] of Object.entries(input)) {
		if(!EXCLUDABLE_FIELDS.has(field)) throw new Error(`Cannot exclude by field ${field}`);
		if(!Array.isArray(values) || values.length > 100 || values.some(value => typeof value !== "string" || !value.trim() || value.length > 512)) {
			throw new Error("Excluded filter values must be an array of nonempty strings");
		}
		if(field === "city_state") validateCities(values);
		if(field === "city") validateCityNames(values);
		if(field === "initials" && (values.length > 10 || values.some(v => !normalizeInitials(v)))) throw new Error("Invalid initials");
		if(field === "name" && (values.length > 10 || values.some(v => v.length > 200))) throw new Error("Invalid name");
		if(field === "is_saved" && values.some(v => v !== "true")) throw new Error("Invalid saved filter");
		if(field === "upi" && values.some(v => !/^\d{8}$/.test(v))) throw new Error("Invalid UPI");
		if(field === "birth_date" && values.some(value => !parseBirthDate(value))) {
			throw new Error("Invalid excluded birthday");
		}
		if(field === "has_yalemoji" && values.some(value => value !== "true")) throw new Error("Invalid YaleMoji exclusion");
		if(field === "year" && values.some(value => !/^\d{4}$/.test(value))) throw new Error("Excluded years must be four-digit years");
		if(values.length > 0) result[field] = [...new Set(values)];
	}
	return result;
}

// Negation must retain unknown values: SQL NOT IN and NOT ILIKE alone drop NULLs.
export function buildExcludedFiltersWhere(filters: ExcludedFilters): WhereOptions {
	const conditions: WhereOptions[] = [];
	for(const [field, values] of Object.entries(filters)) {
		if(["has_yalemoji", "is_saved", "name"].includes(field)) continue; // Handled by PeopleRouter.
		if(field === "city") {
			for(const value of values) conditions.push({ [Op.or]: [cityNameMatch(value, false), { address: null }] });
			continue;
		}
		if(field === "city_state" || field === "initials") {
			for(const value of values) {
				const match = field === "city_state" ? cityMatch(value) : buildInitialsSearch(normalizeInitials(value)!);
				conditions.push({ [Op.or]: [
					{ [Op.not]: match },
					...(field === "city_state" ? [{ address_state: null }, { address: null }] : [{ first_name: null }, { last_name: null }]),
				] });
			}
			continue;
		}
		if(field === "birth_date") {
			for(const value of values) {
				if(value.includes("..")) {
					conditions.push({ [Op.or]: [{ birth_month: null }, { birth_day: null }, { [Op.not]: birthDateWhere(value)! }] });
					continue;
				}
				const [month, day] = value.split("-").map(Number);
				conditions.push({ [Op.or]: [
					{ birth_month: null }, { birth_month: { [Op.ne]: month } },
					...(day ? [{ birth_day: null }, { birth_day: { [Op.ne]: day } }] : []),
				] });
			}
		} else if(field === "email") {
			conditions.push({ [Op.or]: [{ email: null }, Sequelize.where(Sequelize.fn("LOWER", Sequelize.col("email")),
				{ [Op.notIn]: values.map(value => value.trim().toLowerCase()) })] });
		} else if(field === "address_country") {
			for(const country of values) {
				conditions.push({ [Op.or]: [{ address_country: { [Op.ne]: country } }, { address_country: null }] });
				conditions.push({ [Op.or]: [{ address: { [Op.notILike]: `%${country.replace(/[\\%_]/g, "\\$&")}%` } }, { address: null }] });
			}
		} else if(values.length > 0) {
			conditions.push({ [Op.or]: [
				{ [field]: { [Op.notIn]: field === "year" ? values.map(Number) : values } },
				{ [field]: null },
			] });
		}
	}
	return conditions.length > 0 ? { [Op.and]: conditions } : {};
}

// Countries and states are choices within one Location filter, so includes use OR.
export function buildLocationIncludesWhere(filters: Record<string, unknown>): WhereOptions {
	const values = (field: string): string[] => {
		const value = filters[field];
		return value == null ? [] : (Array.isArray(value) ? value : [value]).map(String).filter(Boolean);
	};
	const conditions: WhereOptions[] = values("address_country").map(country => ({ [Op.or]: [
		{ address_country: country }, { address: { [Op.iLike]: `%${country}%` } },
	] }));
	conditions.push(...values("city_state").map(cityMatch), ...values("city").map(city => cityNameMatch(city)));
	const states = values("address_state");
	if(states.length > 0) conditions.push({ address_state: { [Op.in]: states } });
	return conditions.length > 0 ? { [Op.or]: conditions } : {};
}
