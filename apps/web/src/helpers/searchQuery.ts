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
	// A leading college code can be initials. Only later words can be shortcuts.
	const searchWords = [words[0]];
	for (let i = 1; i < words.length; i++) {
		const word = words[i];
		if (/^['’]?[0-9]{2}$/.test(word)) {
			filterObject.year = ["20" + word.slice(-2)];
		} else if (Object.hasOwn(COLLEGE_EXPAND, word)) {
			filterObject.college = [COLLEGE_EXPAND[word]];
		} else {
			searchWords.push(word);
		}
	}

	let queryActual = searchWords.join(" ");
	let resolvedSearchMode = searchMode === "natural" ? "full_name" : searchMode;
	if (searchMode !== "initials") {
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
