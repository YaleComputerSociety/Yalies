import type { SearchMode } from "@/components/SearchModeToggle";
import { splitFilterSelections } from "./filterSelection";

const COLLEGE_EXPAND: Record<string, string> = {
	BK: "Berkeley College",
	BR: "Branford College",
	DC: "Davenport College",
	BF: "Benjamin Franklin College",
	ES: "Ezra Stiles College",
	GH: "Grace Hopper College",
	JE: "Jonathan Edwards College",
	MO: "Morse College",
	MY: "Pauli Murray College",
	PM: "Pauli Murray College",
	PC: "Pierson College",
	SM: "Silliman College",
	SI: "Silliman College",
	SY: "Saybrook College",
	TD: "Timothy Dwight College",
	TR: "Trumbull College",
};

export function parseSearch(query: string, searchMode: SearchMode, filters: Record<string, string[]>) {
	const { filterObject, excludedFilterObject } = splitFilterSelections(filters);
	const words = query.trim().split(/\s+/);
	let endOfName = words.length;
	for (let i = 1; i < words.length; i++) {
		const word = words[i];
		if (/^['’][0-9]{2}$/.test(word)) {
			filterObject.year = ["20" + word.slice(1)];
			endOfName = Math.min(endOfName, i);
		} else if (/^[0-9]{2}$/.test(word)) {
			filterObject.year = ["20" + word];
			endOfName = Math.min(endOfName, i);
		} else if (Object.hasOwn(COLLEGE_EXPAND, word)) {
			filterObject.college = [COLLEGE_EXPAND[word]];
			endOfName = Math.min(endOfName, i);
		}
	}

	let queryActual = words.slice(0, endOfName).join(" ");
	let resolvedSearchMode = searchMode;
	if (searchMode === "full_name") {
		if (/^[a-z]{2,}\d{1,4}$/i.test(queryActual)) {
			filterObject.netid = [queryActual];
			queryActual = "";
		} else if (/^\d{8}$/.test(queryActual)) {
			filterObject.upi = [queryActual];
			queryActual = "";
		} else if (/^[A-Z]{2}$/.test(queryActual)) {
			resolvedSearchMode = "initials";
		}
	}
	return { queryActual, resolvedSearchMode, filterObject, excludedFilterObject };
}

// Quiz setup accepts filter-only searches, including a college as the first token.
export function parseQuizSearch(query: string, searchMode: SearchMode, filters: Record<string, string[]>) {
	const selected = { ...filters };
	const remaining: string[] = [];
	for(const word of query.trim().split(/\s+/)) {
		const college = COLLEGE_EXPAND[word.toUpperCase()];
		const year = /^(?:['’]?\d{2}|20\d{2})$/.test(word);
		if(college) { selected.college = [college]; selected.exclude_college = []; }
		else if(year) { selected.year = [word.length === 4 ? word : `20${word.slice(-2)}`]; selected.exclude_year = []; }
		else remaining.push(word);
	}
	return { ...parseSearch(remaining.join(" "), searchMode, selected), selected };
}

export function applyQuizSearch(query: string, searchMode: SearchMode, filters: Record<string, string[]>, previousTypedFields: string[] = []) {
	const base = { ...filters };
	for(const field of previousTypedFields) delete base[field];
	const parsed = parseQuizSearch(query, searchMode, base);
	const typed = parseQuizSearch(query, searchMode, {}).filterObject;
	return {
		filters: { ...parsed.selected, ...parsed.filterObject },
		query: parsed.queryActual,
		searchMode: parsed.resolvedSearchMode,
		typedFields: Object.keys(typed),
	};
}
