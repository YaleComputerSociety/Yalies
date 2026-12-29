import { parseLocation, US_STATES } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES, MAJOR_ABBREVIATIONS } from "./cardLabels";

export type SearchField = "major" | "college" | "year" | "address_state" | "address_country";
export type SearchTag = { field: SearchField; value: string };
const colleges = new Map<string, string>();
const majors = new Map<string, string>();
const normalize = (phrase: string) => phrase.toLowerCase().replace(/\s+and\s+/g, " & ");
for(const [name, code] of Object.entries(COLLEGE_ABBREVIATIONS)) {
	for(const alias of [name, name.replace(/ College$/, ""), COLLEGE_SHORT_NAMES[name], code]) {
		colleges.set(normalize(alias), name);
	}
}
for(const [alias, code] of [["pm", "my"], ["si", "sm"], ["tr", "tc"]]) colleges.set(alias, colleges.get(code)!);
for(const [name, short] of Object.entries(MAJOR_ABBREVIATIONS)) {
	majors.set(normalize(name), name);
	if(short !== "?") majors.set(normalize(short), name);
}
for(const [alias, name] of Object.entries({
	cs: "Computer Science", compsci: "Computer Science", cogsci: "Cognitive Science",
	polisci: "Political Science", maths: "Mathematics", stats: "Statistics and Data Science",
	"s&ds": "Statistics and Data Science", "data science": "Statistics and Data Science",
})) majors.set(alias, name);

const states = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));
const fillers = /^(?:show|find|me|all|the|who|are|is|people|students?|yalies|named|called|in|at|from|of|and|or|with|study|studies|studying|majors?|majoring|class|college|graduating|please)$/i;

// Longest matches win. Keep original spelling for name search and avoid treating
// surnames like Franklin, Morse or Jordan as filters without context.
export function naturalSearch(input: string, now = new Date()) {
	const words = input.trim().replace(/[,;?!]+/g, " ").split(/\s+/).filter(Boolean);
	const tags: SearchTag[] = [];
	const rest: string[] = [];
	const year = now.getFullYear() + Number(now.getMonth() >= 5);
	const classes = new Map([["senior", year], ["junior", year + 1], ["sophomore", year + 2],
		["freshman", year + 3], ["freshmen", year + 3], ["first year", year + 3], ["first-year", year + 3]]);
	for(let i = 0; i < words.length;) {
		const before = words[i - 1]?.toLowerCase();
		let tag: SearchTag | undefined;
		let size = Math.min(7, words.length - i);
		for(; size > 0; size--) {
			const raw = words.slice(i, i + size).join(" ");
			const phrase = normalize(raw);
			const after = words[i + size]?.toLowerCase();
			const standalone = size === words.length;
			const context = standalone || ["in", "at", "from", "or", "and", "college"].includes(before);
			const college = colleges.get(phrase);
			const major = majors.get(phrase);
			const classYear = classes.get(phrase.replace(/s$/, ""));
			if(/^(?:20\d{2}|['’]\d{2})$/.test(raw) || (/^\d{2}$/.test(raw) && i > 0)) {
				tag = { field: "year", value: "20" + raw.slice(-2) };
			} else if(classYear) {
				tag = { field: "year", value: String(classYear) };
			} else if(college && (context || size > 1 || /^[A-Z]{2}$/.test(raw) || after === "students" || (after && majors.has(after)))
				&& !(before === "from" && (states.has(phrase) || US_STATES[raw.toUpperCase()]))) {
				tag = { field: "college", value: college };
			} else if(major && (context || size > 1 || ["study", "studies", "studying"].includes(before) || (after && classes.has(after.replace(/s$/, ""))) || /^majors?$/.test(after || "")
				|| ["students", "in", "from"].includes(after) || raw === raw.toUpperCase())) {
				tag = { field: "major", value: major };
			} else if(context && (!fillers.test(raw) || before === "from")) {
				const state = states.get(phrase) || (before === "from" && Object.hasOwn(US_STATES, raw.toUpperCase()) ? raw.toUpperCase() : null);
				const country = parseLocation(raw).address_country;
				if(state) tag = { field: "address_state", value: state };
				else if(typeof country === "string" && !/\d/.test(raw)) tag = { field: "address_country", value: country };
			}
			if(tag) break;
		}
		if(tag) {
			if(!tags.some(t => t.field === tag.field && t.value === tag.value)) tags.push(tag);
			i += size;
		} else rest.push(words[i++]);
	}
	const name = tags.length ? rest.filter(word => !fillers.test(word)) : rest;
	const text = name.join(" ").replace(/^(?:(?:show me|find) )?(?:(?:people|students|yalies) )?(?:named|called) /i, "");
	return { text, tags };
}

export function addTags(filters: Record<string, string[]>, tags: SearchTag[]) {
	const next = { ...filters };
	for(const { field, value } of tags) {
		next[field] = Array.from(new Set([...(next[field] ?? []), value]));
		const exclusion = "exclude_" + field;
		if(next[exclusion]) next[exclusion] = next[exclusion].filter(item => item !== value);
	}
	return next;
}
