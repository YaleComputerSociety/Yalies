import { searchKeys } from "../searchPrivacy.js";
import { readDirectoryRevision, type DirectoryRevision } from "../directoryRevision.js";
import { asyncRoute } from "../loadControl.js";
import express, {Request, Response} from "express";
import { DirectoryPerson, PERSON_ALLOWED_FILTER_FIELDS } from "../models/PersonModel.js";
import { MAX_FILTER_LIST_MATCHES, NETID_REGEX, YALE_COLLEGE, type Person } from "yalies-shared";
import UserProfileModel from "../models/UserProfileModel.js";
import ProfileLikeModel from "../models/ProfileLikeModel.js";
import SavedContactModel from "../models/SavedContactModel.js";
import SavedListMemberModel from "../models/SavedListMemberModel.js";
import SavedListModel from "../models/SavedListModel.js";
import { Op, QueryTypes, Sequelize, WhereOptions, type Order, type OrderItem } from "sequelize";
import CAS from "../cas.js";
import { findNameSearchIds, buildInitialsSearch, normalizeInitials, type NameSearchCandidate } from "../nameSearch.js";
import { searchProximity, type SearchPerson } from "../searchProximity.js";
import { buildExcludedFiltersWhere, buildLocationIncludesWhere, parseExcludedFilters, validateCities, validateCityNames, type ExcludedFilters } from "../filterExclusions.js";

import { CARD_SEARCH_RANK, getYaleMojiAvatar, withYaleMojiAvatars, YALEMOJI_SEARCH_RANK } from "../yalemojiAvatar.js";

const SEARCH_CACHE_MAX = 150;
const SEARCH_CACHE_TTL_MS = 60 * 1000; 
const RANDOM_ORDER_MODULUS = 2147483647;
const RANDOM_ORDER_MULTIPLIER = 2654435761;
type SearchPage = {
	data: (Person & { id: number })[];
	timestamp: number;
	hiddenBirthdays: boolean;
	revision: DirectoryRevision;
};
const searchCache = new Map<string, SearchPage>();

// The same set of filters can arrive in different orders after a refresh.
// Normalize only the cache and activity key, leaving the query inputs intact.
function filterKey(filters: Record<string, unknown>) {
	return Object.keys(filters).sort().map(field => {
		const value = filters[field];
		if(Array.isArray(value) && value.every(item => typeof item === "string" || typeof item === "number")) {
			const choices = [...new Set(value)].sort();
			return [field, choices.length === 1 ? choices[0] : choices];
		}
		return [field, value];
	});
}

function getCacheKey(netid: string | undefined, query: string, filters: Record<string, unknown>, excludedFilters: ExcludedFilters, page: number, pageSize: number, randomSeed: number | null, yalemojiBrowse: boolean, restrictBirthdays: boolean, savedOwnerNetid: string | undefined): string {
	// netid is part of the key because the cached payload embeds per-user state
	// (liked_by_me, saved_data) — sharing it across users leaks data.
	return JSON.stringify({
		netid, savedOwnerNetid, query, filters: filterKey(filters), excludedFilters: filterKey(excludedFilters),
		page, pageSize, randomSeed, yalemojiBrowse, restrictBirthdays,
	});
}

// A name-only or browse page keeps its ranking, private saves and likes.
async function refreshCardMajors(page: SearchPage, revision: DirectoryRevision): Promise<SearchPage> {
	if(page.data.length) {
		const rows = await DirectoryPerson.findAll({
			attributes: ["id", "major"],
			where: { id: { [Op.in]: page.data.map(person => person.id) } },
			raw: true,
		});
		const majors = new Map(rows.map(row => [row.id, row.major]));
		const data = page.data.map(person => ({ ...person, major: majors.get(person.id) ?? undefined }));
		return { ...page, data, revision };
	}
	return { ...page, revision };
}

export function invalidateSearchCache(netid: string) {
	for(const key of searchCache.keys()) {
		if(JSON.parse(key).netid === netid) searchCache.delete(key);
	}
}

type SearchMode = "default" | "full_name" | "first_name" | "last_name" | "initials";
type SyntheticFilterField = "name" | "initials" | "city" | "city_state" | "is_saved" | "saved_list" | "birthday" | "birth_date" | "has_yalemoji" | "suggested";

const SYNTHETIC_FILTER_FIELDS = new Set<SyntheticFilterField>(["name", "initials", "city", "city_state", "is_saved", "saved_list", "birthday", "birth_date", "has_yalemoji", "suggested"]);
const BIRTHDAY_FILTER_DAYS: Record<string, number> = {
	today: 0,
	next_3_days: 3,
	next_1_week: 7,
	next_2_weeks: 14,
};

function isSearchMode(value: unknown): value is SearchMode {
	return value === "default" || value === "full_name" || value === "first_name" || value === "last_name" || value === "initials";
}

function getRandomSeed(value: unknown): number | null {
	const seed = Number(value);
	if(!Number.isInteger(seed) || seed < 1 || seed >= RANDOM_ORDER_MODULUS) return null;
	return seed;
}

function getPeopleOrder(randomSeed: number | null) {
	const multiplier = randomSeed === null
		? RANDOM_ORDER_MULTIPLIER
		: (RANDOM_ORDER_MULTIPLIER + randomSeed) % RANDOM_ORDER_MODULUS || RANDOM_ORDER_MULTIPLIER;
	const randomOrderExpression = randomSeed === null
		? "(id::bigint * 2654435761) % 2147483647"
		: `(id::bigint * ${multiplier}) % ${RANDOM_ORDER_MODULUS}`;

	return [
		[Sequelize.literal("image IS NULL OR image = ''"), "ASC"],
		[Sequelize.literal(randomOrderExpression), "ASC"],
	] as [ReturnType<typeof Sequelize.literal>, string][];
}

function getSearchOrder(query: string): OrderItem[] {
	const sequelize = DirectoryPerson.sequelize;
	if(!sequelize) throw new Error("Person model must be initialized before searching");

	const normalizedQuery = query.trim().toLowerCase();
	const exact = sequelize.escape(normalizedQuery);
	const prefix = sequelize.escape(`${normalizedQuery}%`);

	return [
		[
			Sequelize.literal(`
				CASE
					WHEN LOWER(first_last_name(first_name, last_name)) = ${exact}
						OR LOWER(first_last_name(COALESCE(NULLIF(preferred_name, ''), first_name), last_name)) = ${exact}
						THEN 0
					WHEN LOWER(first_name) = ${exact}
						OR LOWER(preferred_name) = ${exact}
						OR LOWER(last_name) = ${exact}
						THEN 1
					WHEN LOWER(first_last_name(first_name, last_name)) LIKE ${prefix}
						OR LOWER(first_last_name(COALESCE(NULLIF(preferred_name, ''), first_name), last_name)) LIKE ${prefix}
						THEN 2
					WHEN LOWER(first_name) LIKE ${prefix}
						OR LOWER(preferred_name) LIKE ${prefix}
						OR LOWER(last_name) LIKE ${prefix}
						THEN 3
					ELSE 4
				END
			`),
			"ASC",
		],
		["last_name", "ASC"],
		["first_name", "ASC"],
		["id", "ASC"],
	];
}

function getSavedOrder(netids: string[]): Order {
	const sequelize = DirectoryPerson.sequelize;
	if(!sequelize) throw new Error("Person model must be initialized before searching");
	const positions = netids.map(netid => sequelize.escape(netid)).join(", ");
	return [
		[Sequelize.literal(`array_position(ARRAY[${positions}]::varchar[], netid)`), "ASC"],
		["id", "ASC"],
	];
}

function getInitialsOrder(): OrderItem[] {
	return [
		["last_name", "ASC"],
		["first_name", "ASC"],
		["id", "ASC"],
	];
}

function getFilterValues(filters: Record<string, unknown>, field: string): string[] {
	const value = filters[field];
	if(value == null) return [];
	return (Array.isArray(value) ? value : [value])
		.map((v) => String(v))
		.filter(Boolean);
}

// A first- or last-name search looks only at that part of the name.
function namePartWhere(mode: "first_name" | "last_name", query: string): WhereOptions<DirectoryPerson> {
	const match = { [Op.iLike]: `%${query}%` };
	return mode === "last_name" ? { last_name: match } : { [Op.or]: [{ first_name: match }, { preferred_name: match }] };
}

function andWhere(where: WhereOptions<DirectoryPerson>, condition: WhereOptions<DirectoryPerson>): WhereOptions<DirectoryPerson> {
	if(Reflect.ownKeys(where).length === 0) return condition;
	return { [Op.and]: [where, condition] };
}

function buildBirthdayWhere(values: string[]): WhereOptions<DirectoryPerson> | null {
	const maxDays = Math.max(...values.map(value => BIRTHDAY_FILTER_DAYS[value] ?? -1));
	if(maxDays < 0) return null;

	const dates = new Map<string, { birth_month: number; birth_day: number }>();
	for(let offset = 0; offset <= maxDays; offset++) {
		const date = new Date();
		date.setDate(date.getDate() + offset);
		const birthday = {
			birth_month: date.getMonth() + 1,
			birth_day: date.getDate(),
		};
		dates.set(`${birthday.birth_month}-${birthday.birth_day}`, birthday);
	}

	return {
		[Op.or]: [...dates.values()],
	};
}

// Values are "M" for a whole month or "M-D" for an exact date; any match counts
function buildBirthDateWhere(values: string[]): WhereOptions<DirectoryPerson> | null {
	const conditions = values.flatMap((value) => {
		const match = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(value);
		if(!match) return [];
		const month = Number(match[1]);
		const day = match[2] ? Number(match[2]) : null;
		if(month < 1 || month > 12) return [];
		if(day === null) return [{ birth_month: month }];
		if(day < 1 || day > 31) return [];
		return [{ birth_month: month, birth_day: day }];
	});
	if(conditions.length === 0) return null;

	return {
		[Op.or]: conditions,
	};
}

function pruneCache() {
	if (searchCache.size <= SEARCH_CACHE_MAX) return;

	const entries = [...searchCache.entries()].sort((a, b) => a[1].timestamp - b[1].timestamp);
	const toRemove = entries.slice(0, entries.length - SEARCH_CACHE_MAX);
	for (const [key] of toRemove) {
		searchCache.delete(key);
	}
}

export default class PeopleRouter {
	constructor(
		private readonly lookupYaleMoji = getYaleMojiAvatar,
		private readonly readRevision = readDirectoryRevision,
	) {}

	getRouter = () => {
		const router = express.Router();
		router.post("/", CAS.requireAuthentication, asyncRoute((req, res) => this.getPeople(req, res)));
		router.post("/list-matches", CAS.requireAuthenticationSessionOnly, asyncRoute((req, res) => this.getPeople(req, res, true)));
		router.get("/history", CAS.requireAuthenticationSessionOnly, asyncRoute(this.getHistory));
		router.get("/suggest", CAS.requireAuthentication, asyncRoute(this.getSuggestions));
		return router;
	};

	getHistory = async (req: Request, res: Response) => {
		res.set("Cache-Control", "private, no-store");
		const owner = req.netid!;
		const rows = await DirectoryPerson.sequelize!.query<{ term: string; initials: boolean; natural_mode: boolean; searched_at: Date }>(
			`SELECT term, initials, natural_mode, searched_at FROM directory_history
			 WHERE netid = $owner AND searched_at > NOW() - INTERVAL '24 hours'
			 ORDER BY searched_at DESC`,
			{ bind: { owner }, type: QueryTypes.SELECT },
		);
		const keys = searchKeys();
		const seen = new Set<string>();
		const history = [];
		for(const row of rows) {
			const query = keys.openHistory(row.term, owner);
			const mode = row.natural_mode ? "natural" : row.initials ? "initials" : "full_name";
			const id = mode + ":" + query;
			if(!query || seen.has(id)) continue;
			seen.add(id);
			history.push({ query, mode, at: row.searched_at });
		}
		res.json(history);
	};

	constructInitialsQuery = (initials: string) => {
		return buildInitialsSearch(initials);
	};

	buildNameSearchWhere = (query: string): WhereOptions<DirectoryPerson> => {
		const terms = query.trim().split(/\s+/).filter(Boolean);
		return {
			[Op.and]: terms.map((term) => ({
				[Op.or]: [
					{ first_name: { [Op.iLike]: `%${term}%` } },
					{ preferred_name: { [Op.iLike]: `%${term}%` } },
					{ last_name: { [Op.iLike]: `%${term}%` } },
					{ email: { [Op.iLike]: `%${term}%` } },
					{ major: { [Op.iLike]: `%${term}%` } },
					{ organization: { [Op.iLike]: `%${term}%` } },
					Sequelize.where(
						Sequelize.fn("first_last_name", Sequelize.col("first_name"), Sequelize.col("last_name")),
						{ [Op.iLike]: `%${term}%` },
					),
				],
			})),
		};
	};

	getSearchViewer = async (netid?: string): Promise<SearchPerson | null> => netid
		? await DirectoryPerson.findOne({ where: { netid }, attributes: ["year", "college"], raw: true })
		: null;

	getSuggestionsFromDatabase = async (query: string, limit: number = 8, netid?: string) => {
		try {
			const viewer = await this.getSearchViewer(netid);
			const people = await DirectoryPerson.findAll({
				where: this.buildNameSearchWhere(query),
				attributes: ["netid", "first_name", "last_name", "image", "college", "year", "school"],
				order: [[CARD_SEARCH_RANK, "ASC"], ...searchProximity(viewer).sqlOrder(DirectoryPerson.sequelize!), ...getSearchOrder(query)],
				limit,
			});
			return people.map((p) => ({
				netid: p.netid,
				first_name: p.first_name,
				last_name: p.last_name,
				image: p.image,
				college: p.college,
				year: p.year,
				school: p.school,
			}));
		} catch {
			console.error("Error fetching suggestions from database");
			return [];
		}
	};

	getSuggestions = async (req: Request, res: Response) => {
		const query = (req.query.q as string || "").trim();
		if (query.length < 2) {
			res.status(200).json([]);
			return;
		}

		if (NETID_REGEX.test(query.toLowerCase())) {
			try {
				const people = await DirectoryPerson.findAll({
					where: { netid: query.toLowerCase() },
					limit: 1,
				});
				res.status(200).json(people.map((p) => ({
					netid: p.netid,
					first_name: p.first_name,
					last_name: p.last_name,
					image: p.image,
					college: p.college,
					year: p.year,
					school: p.school,
				})));
			} catch {
				console.error("Error fetching suggestion for netid");
				res.status(200).json([]);
			}
			return;
		}

		const suggestions = await this.getSuggestionsFromDatabase(query, 8, req.netid);
		res.status(200).json(suggestions);
	};

	getPeople = async (req: Request, res: Response, listMatches = false) => {
		if (req.body.query != null && (typeof req.body.query !== "string" || req.body.query.length > 200)) {
			res.status(400).send("Search query must be a string of at most 200 characters");
			return;
		}
		const query = (req.body.query || "").trim();
		const searchMode: SearchMode = isSearchMode(req.body.searchMode) ? req.body.searchMode : "default";
		const filtersRaw = req.body.filters || {};
		let excludedFilters: ExcludedFilters;
		try {
			validateCities(filtersRaw.city_state);
			validateCityNames(filtersRaw.city);
			excludedFilters = parseExcludedFilters(req.body.exclude_filters);
			const names = filtersRaw.name;
			const initials = filtersRaw.initials;
			for(const values of [names, initials]) {
				if(values !== undefined && (!Array.isArray(values) || !values.length || values.length > 10
					|| values.some(v => typeof v !== "string" || !v.trim() || v.length > 200))) {
					throw new Error("Expected up to ten search terms");
				}
			}
			if(initials?.some((v: string) => !normalizeInitials(v))) throw new Error("Invalid initials");
			const useNames = names || excludedFilters.name || (query && searchMode !== "initials");
			const useInitials = initials || excludedFilters.initials || (query && searchMode === "initials");
			if((useNames && useInitials) || (query && (names || initials))) throw new Error("Use one name search mode");
		} catch(error) {
			res.status(400).send(error instanceof Error ? error.message : "Invalid excluded filters");
			return;
		}
		const page = req.body.page ?? 0;
		const pageSize = req.body.page_size ?? 100;
		const randomSeed = getRandomSeed(req.body.random_seed);
		const yalemojiBrowse = !listMatches && !query && randomSeed !== null && req.body.yalemoji_browse === true;

		if(!Number.isSafeInteger(page) || page < 0 || !Number.isSafeInteger(page * pageSize)
			|| !Number.isSafeInteger(pageSize) || pageSize > 100 || pageSize < 1) {
			res.status(400).send("Page must be a nonnegative integer and page size an integer between 1 and 100");
			return;
		}

		const birthdayWhere = buildBirthdayWhere(getFilterValues(filtersRaw, "birthday"));
		const birthDateWhere = buildBirthDateWhere(getFilterValues(filtersRaw, "birth_date"));
		const isBirthdaySearch = Boolean(birthdayWhere || birthDateWhere
			|| Object.hasOwn(filtersRaw, "birth_month") || Object.hasOwn(filtersRaw, "birth_day"));
		const restrictBirthdays = yalemojiBrowse && isBirthdaySearch && !await this.lookupYaleMoji(req.netid);
		const sendPeople = async (people: Person[], hiddenBirthdays: boolean) => {
			const enriched = await withYaleMojiAvatars(people, DirectoryPerson.sequelize!);
			if(hiddenBirthdays) res.set("X-Yalies-Hidden-Birthdays", "true");
			return res.status(200).json(restrictBirthdays
				? enriched.filter(person => person.yalemoji || person.yalemoji_background_url) : enriched);
		};

		// Private saves are available only to the login session, not directory API keys.
		const savedOwnerNetid = !req.headers.authorization && req.isAuthenticated() ? req.netid : undefined;
		const submission = req.body.submission;
		if(savedOwnerNetid && !listMatches && page === 0 && typeof submission === "string"
			&& submission.trim() && submission.length <= 200) {
			try {
				await DirectoryPerson.sequelize!.query(
					"INSERT INTO directory_history (netid, term, initials, natural_mode) VALUES ($owner, $term, $initials, $natural)",
					{ bind: { owner: savedOwnerNetid, term: searchKeys().seal(submission.trim(), savedOwnerNetid),
						initials: searchMode === "initials", natural: req.body.natural === true } },
				);
			} catch {
				console.error("Could not save private search history");
			}
		}
		const cacheKey = getCacheKey(req.netid, `${searchMode}:${query}`, filtersRaw, excludedFilters, page, pageSize,
			randomSeed, yalemojiBrowse, restrictBirthdays, savedOwnerNetid);
		const revision = await this.readRevision();
		const entry = listMatches ? undefined : searchCache.get(cacheKey);
		const cached = entry && Date.now() - entry.timestamp < SEARCH_CACHE_TTL_MS ? entry : undefined;
		// A major edit can change membership even on a previously empty page.
		const matchesMajor = Object.hasOwn(filtersRaw, "major") || Object.hasOwn(excludedFilters, "major")
			|| (searchMode === "default" && query && !/^[a-z]{2}$/i.test(query));
		if(cached && cached.revision.roster === revision.roster
			&& (!matchesMajor || cached.revision.majors === revision.majors)) {
			const page = cached.revision.majors === revision.majors ? cached : await refreshCardMajors(cached, revision);
			if(page !== cached && searchCache.get(cacheKey) === cached) searchCache.set(cacheKey, page);
			// Profile preferences must stay fresh across every viewer's cached searches.
			const netids = page.data.flatMap(person => person.netid ? [person.netid] : []);
			const profiles = netids.length
				? await UserProfileModel.findAll({ where: { netid: { [Op.in]: netids } } }) : [];
			const profileMap = new Map(profiles.map(profile => [profile.netid, profile.toSanitizedObject()]));
			const people = page.data.map(person => ({
				...person,
				user_profile: person.netid ? profileMap.get(person.netid) : undefined,
			}));
			return await sendPeople(people, page.hiddenBirthdays);
		}

		let where: WhereOptions<DirectoryPerson> = {};
		const sendNoMatches = () => res.status(200).json(listMatches ? { count: 0, netids: [] } : []);
		for(const field of Object.keys(filtersRaw)) {
			if(SYNTHETIC_FILTER_FIELDS.has(field as SyntheticFilterField)) continue;
			if(!(PERSON_ALLOWED_FILTER_FIELDS as readonly string[]).includes(field)) {
				res.status(400).send(`Cannot filter by field ${field}`);
				return;
			}

			if(field === "address_country" || field === "address_state") continue;
			if(field === "year") {
				const years = getFilterValues(filtersRaw, field)
					.map((value) => Number(value))
					.filter((value) => Number.isInteger(value));
				if(years.length === 0) {
					res.status(400).send("Year filters must be integers");
					return;
				}
				where = {
					...where,
					year: { [Op.in]: years },
				};
			} else if(field === "email") {
				const emails = getFilterValues(filtersRaw, field).map(value => value.trim().toLowerCase());
				where = andWhere(where, Sequelize.where(Sequelize.fn("LOWER", Sequelize.col("email")), { [Op.in]: emails }));
			} else if(Array.isArray(filtersRaw[field])) {
				where = {
					...where,
					[field]: {
						[Op.in]: filtersRaw[field],
					},
				};
			} else {
				where = {
					...where,
					[field]: filtersRaw[field],
				};
			}
		}
		where = andWhere(where, buildLocationIncludesWhere(filtersRaw));
		where = andWhere(where, buildExcludedFiltersWhere(excludedFilters));
		if(filtersRaw.initials) {
			where = andWhere(where, { [Op.or]: getFilterValues(filtersRaw, "initials")
				.map(value => buildInitialsSearch(normalizeInitials(value)!)) });
		}

		let searchOrder: OrderItem[] | null = null;

		if(query) {
			if(searchMode === "first_name" || searchMode === "last_name") {
				where = andWhere(where, namePartWhere(searchMode, query));
				searchOrder = getSearchOrder(query);
			} else if(searchMode === "initials") {
				const initials = normalizeInitials(query);
				if(initials) {
					where = andWhere(where, this.constructInitialsQuery(initials));
					searchOrder = getInitialsOrder();
				} else {
					sendNoMatches();
					return;
				}

			} else if(searchMode === "full_name") {
				// Resolve progressive matching below, once ALL filters are applied.
			} else if(searchMode === "default" && query.match(/^[a-z]{2}$/i)) {
				where = andWhere(where, this.constructInitialsQuery(query));
				searchOrder = getInitialsOrder();
			} else {
				where = andWhere(where, this.buildNameSearchWhere(query));
				searchOrder = getSearchOrder(query);
			}
		}

		if(birthdayWhere) where = andWhere(where, birthdayWhere);
		if(birthDateWhere) where = andWhere(where, birthDateWhere);

		const suggested = getFilterValues(filtersRaw, "suggested").includes("true");
		if(suggested) {
			if(!savedOwnerNetid) { sendNoMatches(); return; }
			where = andWhere(where, { netid: { [Op.ne]: savedOwnerNetid } });
		}
		if(getFilterValues(filtersRaw, "has_yalemoji").includes("true")) {
			where = andWhere(where, Sequelize.where(YALEMOJI_SEARCH_RANK, Op.lt, 2));
		}
		if(excludedFilters.has_yalemoji?.length) {
			where = andWhere(where, Sequelize.where(YALEMOJI_SEARCH_RANK, 2));
		}

		let hiddenBirthdays = false;
		// Only the unfiltered Yale College birthday feed may advertise the prompt.
		if(restrictBirthdays && filtersRaw.school === YALE_COLLEGE
			&& Number.isInteger(filtersRaw.birth_month) && Number.isInteger(filtersRaw.birth_day)
			&& Object.keys(filtersRaw).length === 3 && Object.keys(excludedFilters).length === 0) {
			hiddenBirthdays = Boolean(await DirectoryPerson.findOne({
				where: andWhere(where, Sequelize.where(YALEMOJI_SEARCH_RANK, 2)),
				attributes: ["id"],
			}));
		}
		if(restrictBirthdays || (yalemojiBrowse && !isBirthdaySearch)) {
			where = andWhere(where, Sequelize.where(YALEMOJI_SEARCH_RANK, Op.lt, 2));
		}

		const savedListIds = getFilterValues(filtersRaw, "saved_list")
			.map(value => SavedListModel.parseId(value))
			.filter((value): value is number => value !== null);
		let savedOrder: string[] | null = null;
		if(getFilterValues(filtersRaw, "is_saved").includes("true") || getFilterValues(filtersRaw, "saved_list").length > 0) {
			if(!savedOwnerNetid) {
				sendNoMatches();
				return;
			}
			const savedNetids = getFilterValues(filtersRaw, "saved_list").length > 0
				? await SavedListMemberModel.getNetids(savedOwnerNetid, savedListIds)
				: await SavedContactModel.getSavedNetids(savedOwnerNetid);
			if(savedNetids.length === 0) {
				sendNoMatches();
				return;
			}
			where = andWhere(where, { netid: { [Op.in]: savedNetids } });
			savedOrder = savedNetids;
		}

		if(excludedFilters.is_saved) {
			if(!savedOwnerNetid) { sendNoMatches(); return; }
			const saved = await SavedContactModel.getSavedNetids(savedOwnerNetid);
			if(saved.length) where = andWhere(where, { netid: { [Op.notIn]: saved } });
		}

		let people: DirectoryPerson[];
		try {
			// Resolve each phrase independently so a strong match for one name
			// cannot suppress fuzzy matches for another. Union before pagination.
			for(const [terms, exclude] of [[filtersRaw.name, false], [excludedFilters.name, true]] as const) {
				if(!terms) continue;
				const ids = new Set<number>();
				// The mode describes the names searched for. It reaches exclusions
				// only when they are the only names, as in "not last name Chen".
				const part = (searchMode === "first_name" || searchMode === "last_name")
					&& (!exclude || !(query || filtersRaw.name)) ? searchMode : null;
				for(const term of new Set<string>(terms)) {
					if(part) {
						const rows = await DirectoryPerson.findAll({
							where: andWhere(where, namePartWhere(part, term.trim())), attributes: ["id"], raw: true,
						});
						for(const row of rows) ids.add(row.id);
						continue;
					}
					const matches = await findNameSearchIds(DirectoryPerson.sequelize!, term, async (condition, attributes) =>
						await DirectoryPerson.findAll({
							where: andWhere(where, condition), attributes, raw: true,
						}) as unknown as NameSearchCandidate[]);
					for(const id of matches) ids.add(id);
				}
				if(!exclude || ids.size) where = andWhere(where, { id: exclude ? { [Op.notIn]: [...ids] } : { [Op.in]: [...ids] } });
			}
			let offset = page * pageSize;
			const rankResults = !yalemojiBrowse && !listMatches && Boolean(query || isBirthdaySearch || suggested
				|| (randomSeed === null && !savedOrder && (Object.keys(filtersRaw).length || Object.keys(excludedFilters).length)));
			const viewer = rankResults ? await this.getSearchViewer(req.netid) : null;
			if(query && searchMode === "full_name") {
				const ids = await findNameSearchIds(DirectoryPerson.sequelize!, query, async (condition, attributes) =>
					await DirectoryPerson.findAll({
						where: andWhere(where, condition), attributes, raw: true,
					}) as unknown as NameSearchCandidate[],
				viewer, rankResults ? CARD_SEARCH_RANK : undefined,
				);
				const pageIds = listMatches ? ids.slice(0, MAX_FILTER_LIST_MATCHES + 1) : ids.slice(offset, offset + Number(pageSize));
				where = andWhere(where, { id: { [Op.in]: pageIds } });
				searchOrder = pageIds.length ? [[Sequelize.fn("array_position",
					Sequelize.literal(`ARRAY[${pageIds.map(id => DirectoryPerson.sequelize!.escape(id)).join(",")}]::integer[]`),
					Sequelize.col("id")), "ASC"]] : getInitialsOrder();
				offset = 0;
			} else if(yalemojiBrowse) {
				// Shuffle each visibility group once per seed so pagination keeps the same order.
				searchOrder = [
					[CARD_SEARCH_RANK, "ASC"],
					[Sequelize.literal(`md5(concat(${randomSeed}, ':', id))`), "ASC"],
					["id", "ASC"],
				];
			} else if(suggested && rankResults && !query) {
				searchOrder = [...searchProximity(viewer).sqlOrder(DirectoryPerson.sequelize!), [CARD_SEARCH_RANK, "ASC"], ["id", "ASC"]];
			} else if(rankResults) {
				searchOrder = [[CARD_SEARCH_RANK, "ASC"], ...searchProximity(viewer).sqlOrder(DirectoryPerson.sequelize!), ...(searchOrder ?? getInitialsOrder())];
			}
			if(listMatches) {
				const matches = await DirectoryPerson.findAll({
					where, attributes: ["netid"], limit: MAX_FILTER_LIST_MATCHES + 1, raw: true,
				});
				const netids = matches.length > MAX_FILTER_LIST_MATCHES ? [] : [...new Set(matches
					.map(person => person.netid)
					.filter(netid => netid && netid.toLowerCase() !== req.netid.toLowerCase()))];
				res.status(200).json({ count: matches.length, netids });
				return;
			}
			people = await DirectoryPerson.findAll({
				where,
				order: searchOrder ?? (savedOrder ? getSavedOrder(savedOrder) : getPeopleOrder(randomSeed)),
				limit: pageSize,
				offset,
			});
		} catch {
			console.error("Error fetching people");
			res.status(500).send("Error fetching people");
			return;
		}

		const netids = people.map(p => p.netid).filter(Boolean);
		const currentUserNetid = req.netid;

		const [profiles, allLikes, myLikes, mySaved, myListIds] = await Promise.all([
			netids.length > 0
				? UserProfileModel.findAll({ where: { netid: { [Op.in]: netids } } })
				: [],
			netids.length > 0
				? ProfileLikeModel.findAll({
					where: { liked_netid: { [Op.in]: netids } },
					attributes: ["liked_netid", [Sequelize.fn("COUNT", Sequelize.col("liker_netid")), "count"]],
					group: ["liked_netid"],
				  })
				: [],
			currentUserNetid && netids.length > 0
				? ProfileLikeModel.findAll({
					where: { liker_netid: currentUserNetid, liked_netid: { [Op.in]: netids } },
				  })
				: [],
			savedOwnerNetid && netids.length > 0
				? SavedContactModel.findAll({
					where: { owner_netid: savedOwnerNetid, saved_netid: { [Op.in]: netids } },
				  })
				: [],
			savedOwnerNetid
				? SavedListMemberModel.getListIds(savedOwnerNetid, netids)
				: new Map<string, number[]>(),
		]);

		const profileMap = new Map(profiles.map(p => [p.netid, p.toSanitizedObject()]));

		const likeCountMap = new Map<string, number>();
		for (const row of allLikes) {
			likeCountMap.set(row.get("liked_netid") as string, parseInt(row.get("count") as string));
		}
		const myLikeSet = new Set(myLikes.map(l => l.liked_netid));

		const savedMap = new Map(mySaved.map(s => [s.saved_netid, s.note]));

		const json = people.map((person) => {
			const sanitized = person.toSanitizedObject();
			const profile = person.netid ? profileMap.get(person.netid) : undefined;
			const likeData = person.netid ? {
				like_count: likeCountMap.get(person.netid) || 0,
				liked_by_me: myLikeSet.has(person.netid),
			} : undefined;
			const savedData = savedOwnerNetid && person.netid
				? {
					saved: savedMap.has(person.netid),
					note: savedMap.get(person.netid) ?? null,
					list_ids: myListIds.get(person.netid) ?? [],
				}
				: undefined;
			return {
				...sanitized,
				id: person.id,
				...(profile && { user_profile: profile }),
				...(likeData && { like_data: likeData }),
				...(savedData && { saved_data: savedData }),
			};
		});

		// Rebuilding a live page must not count as another discovery or extend its TTL.
		let timestamp = cached?.timestamp ?? Date.now();
		if(query && !cached) {
			// Legacy two-letter queries use initials even without an explicit mode.
			const recordedSearchMode = searchMode === "default" && /^[a-z]{2}$/i.test(query) ? "initials" : searchMode;
			try {
				const keys = searchKeys();
				const [logged] = await DirectoryPerson.sequelize!.query<{ age: number }>(
					"SELECT record_directory_search($netid, $query, $searchMode, $results, $requestHash, $ttl) AS age",
					{ type: QueryTypes.SELECT, bind: {
						netid: req.netid, query: keys.seal(query), searchMode: recordedSearchMode, results: netids,
						requestHash: keys.requestHash(cacheKey), ttl: SEARCH_CACHE_TTL_MS,
					} },
				);
				// A cold worker inherits the original page's remaining cache lifetime.
				timestamp -= logged.age;
			} catch {
				console.error("Failed to save recent search");
			}
		}

		if(searchCache.get(cacheKey) === entry) {
			searchCache.set(cacheKey, { data: json, timestamp, revision, hiddenBirthdays });
			pruneCache();
		}

		await sendPeople(json, hiddenBirthdays);
	};
};
