import { parseLocation, US_STATES } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES, MAJOR_ABBREVIATIONS } from "./cardLabels";

export type SearchField = "city_state" | "name" | "initials" | "major" | "college" | "year" | "address_state" | "address_country" | "birth_date" | "has_yalemoji" | "suggested" | "netid" | "upi" | "is_saved";
export type SearchTag = { field: SearchField; value: string; excluded?: boolean };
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
const monthNames = "january february march april may june july august september october november december".split(" ");
const months = new Map<string, number>([["sept", 9]]);
monthNames.forEach((name, i) => {
	months.set(name, i + 1);
	months.set(name.slice(0, 3), i + 1);
});

const ignored = /^(?:girls?|boys?|guys?|gals?|ladies|men|women|males?|females?|male|female|woman|man|nonbinary|gender|non-binary|dudes?|feminine|masculine|gendered)$/i;
const negative = /^(?:not|no|without|except|excluding|exclude|neither|isn't|aren't|don't|doesn't|outside|minus)$/;
const filler = /^(?:show|give|list|find|search|yale|undergrads?|undergraduates?|for|please|me|all|the|who|which|whose|that|are|is|i|a|an|in|at|from|of|and|or|nor|with|people|anyone|everyone|somebody|someone|students?|yalies|init|home|hometown|country|state|named|called|names?|first|last|initials?|intials?|study|studies|studying|majors?|majoring|class|college|graduating|graduated|born|on|birthdays?|bdays?|b-day|have|has|having|but|also|residential|lives?|living|do|does|want|to|see|my|this|year|years|graduation|by|please|can|you|looking|go|goes|s|only)$/;
const nameCue = /^(?:named|called|name)$/;
const pair = new RegExp("^\\p{L}{2}$", "u");
const letter = new RegExp("^\\p{L}$", "u");
const initialsCue = /^(?:init|initials?|intials?)$/;
const majorCue = /^(?:majors?|majoring|studying|study|studies)$/;
const dateCue = /^(?:birthdays?|born|bdays?|b-day)$/;

// Restrict correction to a unique closest dictionary value with explicit
// context. Long words can absorb two edits, short codes must match exactly.
function distance(a: string, b: string, limit: number, sameStart = true) {
	if(Math.abs(a.length - b.length) > limit || (sameStart && a[0] !== b[0])) return limit + 1;
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	let older = previous;
	for(let i = 1; i <= a.length; i++) {
		const row = [i];
		for(let j = 1; j <= b.length; j++) {
			row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
			if(i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				row[j] = Math.min(row[j], older[j - 2] + 1);
			}
		}
		if(Math.min(...row) > limit) return limit + 1;
		older = previous;
		previous = row;
	}
	return previous[b.length];
}

function resolve(choices: Map<string, string>, phrase: string, correct: boolean) {
	const exact = choices.get(phrase);
	if(exact || !correct || phrase.length < 5) return exact;
	let best = phrase.length >= 8 ? 2 : 1;
	let match: string | undefined;
	choices.forEach((value, alias) => {
		if(phrase.split(" ").length !== alias.split(" ").length) return;
		const score = distance(phrase, alias, best);
		if(score < best || (score === best && match === undefined)) {
			best = score;
			match = value;
		} else if(score === best && match !== value) match = "";
	});
	return match || undefined;
}

export type Annotation = {
	start: number;
	end: number;
	field: SearchField;
	value: string;
	excluded?: boolean;
};
export type NameMode = "full_name" | "first_name" | "last_name" | "initials";

function birthday(month: number, day?: number) {
	return day ? month + "-" + day : String(month);
}

const localityWord = new RegExp("^[\\p{L}][\\p{L}\\p{M}.’'-]*$", "u");
const dotted = new RegExp("^\\p{L}\\.\\p{L}$", "u");
const capitalize = (text: string) => text.toLowerCase().replace(/(^|[ ’'-])([^ ’'-])/g, part => part.toUpperCase());

function cityState(words: string[]) {
	for(let n = 1; n <= 4 && n < words.length; n++) {
		const suffix = words.slice(-n).join(" ");
		const state = states.get(suffix.toLowerCase()) ?? (Object.hasOwn(US_STATES, suffix.toUpperCase()) ? suffix.toUpperCase() : null);
		if(!state || (filler.test(suffix.toLowerCase()) && suffix !== state)) continue;
		const city = words.slice(0, -n);
		if(city.some(w => !localityWord.test(w) || filler.test(w.toLowerCase()) || ignored.test(w) || negative.test(w))) continue;
		const name = city.join(" ");
		if(city.some(w => dotted.test(w)) || name.length > 100 || name.length < 2 || majors.has(normalize(name)) || colleges.has(normalize(name)) && name.length === 2) continue;
		return capitalize(name) + ", " + state;
	}
}

export function hometownTag(label: string, state?: string | null, country?: string | null): SearchTag | null {
	if(!state) return country ? { field: "address_country", value: country } : null;
	const pair = cityState(label.split(/[,\s]+/));
	return pair && pair.endsWith(", " + state) ? { field: "city_state", value: pair } : { field: "address_state", value: state };
}

export function naturalSearch(input: string, now = new Date()) {
	const tokens = Array.from(input.matchAll(/[^\s,;:!?()“”"]+/g), match => {
		const raw = match[0].replace(/\.+$/, "");
		return { raw, lower: raw.toLowerCase().replace(/’/g, "'"), start: match.index!, end: match.index! + raw.length };
	}).filter(token => token.raw);
	// Correct only common prompt scaffolding. Keep offsets, spelling and explicit
	// names intact, and never retry a zero-result search with a real filter dropped.
	for(let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if(token.lower.length < 5 || filler.test(token.lower) || nameCue.test(tokens[i - 1]?.lower)
			|| nameCue.test(tokens[i + 1]?.lower)) continue;
		const correction = ["people", "students", "everyone", "anyone", "yalies"].find(word =>
			distance(token.lower, word, 1, false) <= 1);
		if(correction && (i === 0 || filler.test(tokens[i - 1].lower))) token.lower = correction;
	}
	const at = (index: number) => tokens[index]?.lower ?? "";
	const postfix = new Set<number>();
	const tags: SearchTag[] = [];
	const marks: Annotation[] = [];
	const names: number[] = [];
	const senior = now.getFullYear() + Number(now.getMonth() >= 5);
	const classes = new Map([["senior", senior], ["junior", senior + 1], ["sophomore", senior + 2],
		["freshman", senior + 3], ["freshmen", senior + 3], ["first year", senior + 3], ["first-year", senior + 3]]);
	const hasDateCue = tokens.some(t => dateCue.test(t.lower));
	const initialGroups = new Map<number, number>();
	const initialsLength = (index: number) => {
		const raw = tokens[index]?.raw.replace(/\./g, "") ?? "";
		if(pair.test(raw) && (!filler.test(at(index)) || raw === raw.toUpperCase())) return 1;
		return letter.test(raw) && letter.test(at(index + 1)) ? 2 : 0;
	};
	// A cue can scope a list, but never crosses a preposition or a name cue.
	for(let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if(dotted.test(token.raw)) initialGroups.set(i, 1);
		if(!initialsCue.test(token.lower)) continue;
		let after = i + 1;
		while(["of", "are", "is"].includes(at(after))) after++;
		let end = i;
		while(end > 0) {
			const start = [end - 2, end - 1].find(j => j >= 0 && j + initialsLength(j) === end);
			if(start === undefined) break;
			initialGroups.set(start, end - start);
			end = start - Number(["or", "and"].includes(at(start - 1)));
		}
		while(initialsLength(after)) {
			const count = initialsLength(after);
			initialGroups.set(after, count);
			after += count;
			if(["or", "and"].includes(at(after))) after++;
		}
	}
	if(tokens.length === 1 && Object.hasOwn(US_STATES, at(0).toUpperCase()) && !colleges.has(at(0))) initialGroups.set(0, 1);
	const first = tokens.some((t, i) => t.lower === "first" && at(i + 1) === "name");
	const last = tokens.some((t, i) => t.lower === "last" && at(i + 1) === "name");
	let mode: NameMode = first === last ? "full_name" : first ? "first_name" : "last_name";
	let negate = false;
	let lastExcluded = false;
	let explicitName = false;
	const history = tokens.map((t, i) => {
		const between = input.slice(t.end, tokens[i + 1]?.start);
		return t.raw + (dotted.test(t.raw) && between.startsWith(".") ? "." : "") + (/[,;]/.test(between) ? "," : "");
	});
	for(let i = 0; i < tokens.length;) {
		const word = at(i);
		const before = at(i - 1) === "the" ? at(i - 2) : at(i - 1);
		const next = at(i + 1);
		if(ignored.test(word) || (word === "non" && next === "binary")) {
			negate = false;
			if(word === "non") history[i++] = "";
			history[i++] = "";
			continue;
		}
		if(initialGroups.has(i)) {
			const length = initialGroups.get(i)!;
			if(negate) {
				const value = tokens.slice(i, i + length).map(t => t.raw).join("");
				tags.push({ field: "initials", value, excluded: true });
				marks.push({ field: "initials", value, excluded: true, start: tokens[i].start, end: tokens[i + length - 1].end });
				negate = false;
			} else {
				const start = tokens[i].start;
				const end = tokens[i + length - 1].end;
				marks.push({ field: "initials", start, end, value: input.slice(start, end) });
			}
			i += length;
			continue;
		}
		// "Yavin name exclude" attaches to the previous type. An already
		// negated phrase leaves the next exclusion free to start a new one.
		if(word === "exclude" && /^(?:name|initials?|intials?|init|majors?|college|hometown|country|state|year|birthdays?|bdays?)$/.test(before)
			&& (!marks.at(-1)?.excluded || (names.at(-1) ?? -1) === i - 2)) {
			postfix.add(tokens[i].start);
			explicitName = false;
			i++;
			continue;
		}
		if(negative.test(word)) { negate = true; explicitName = false; i++; continue; }
		if(word === "or" || word === "nor") { negate ||= lastExcluded; i++; continue; }
		if(word === "but") { negate = false; i++; continue; }
		if(nameCue.test(word)) {
			explicitName = true;
			i++;
			continue;
		}
		if(["in", "from", "at", "with", "studying", "majoring", "born", "class"].includes(word)) explicitName = false;
		const literalName = (explicitName && !filler.test(word) && !majorCue.test(next) && !/^'?\d+$/.test(word))
			|| next === "name" || (["first", "last"].includes(next) && at(i + 2) === "name");
		if(literalName && negate && !filler.test(word)) {
			let end = i;
			while(at(end + 1) && !filler.test(at(end + 1)) && !ignored.test(at(end + 1)) && !negative.test(at(end + 1))) end++;
			const value = tokens.slice(i, end + 1).map(t => t.raw).join(" ");
			tags.push({ field: "name", value, excluded: true });
			marks.push({ field: "name", value, excluded: true, start: tokens[i].start, end: tokens[end].end });
			negate = false;
			i = end + 1;
			continue;
		}
		if(literalName && !filler.test(word)) { names.push(i++); continue; }
		let tag: SearchTag | undefined;
		let size = Math.min(7, tokens.length - i);
		for(; size > 0; size--) {
			const raw = tokens.slice(i, i + size).map(t => t.raw).join(" ");
			const phrase = normalize(raw).replace(/’/g, "'");
			const after = at(i + size);
			const standalone = size === tokens.length;
			const qualifier = after === "home" ? at(i + size + 1) : after;
			const context = standalone || ["hometown", "country", "state"].includes(qualifier) || negate || ["in", "at", "from", "or", "and", "college", "outside"].includes(before);
			const collegeContext = context || (i > 0 && !!after && colleges.has(phrase) && phrase.length > 2) || after === "college" || after === "students" || classes.has(after.replace(/s$/, "")) || majors.has(after);
			const majorContext = majorCue.test(before) || majorCue.test(after) || (before === "in" && majorCue.test(at(i - 2)));
			const college = resolve(colleges, phrase, collegeContext);
			const major = resolve(majors, phrase, majorContext);
			const classYear = classes.get(phrase.replace(/s$/, ""));
			const month = months.get(phrase);
			const day = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(after);
			const numericDate = /^(\d{1,2})\/(\d{1,2})$/.exec(phrase);
			const city = size > 1 && !states.has(phrase) && !college && !major && !classYear && !parseLocation(raw).address_country
				? cityState(raw.split(" ")) : undefined;
			if(qualifier === "country" && typeof parseLocation(raw).address_country === "string") {
				tag = { field: "address_country", value: parseLocation(raw).address_country! };
			} else if(qualifier === "state" && (states.has(phrase) || Object.hasOwn(US_STATES, raw.toUpperCase()))) {
				tag = { field: "address_state", value: states.get(phrase) || raw.toUpperCase() };
			} else if(city && !initialsCue.test(after) && !initialGroups.has(i + size - 1)) {
				tag = { field: "city_state", value: city };
			} else if(/^(?:(?:people|students|yalies|someone) )?(?:i )?(?:might|may|would|could) know$|^people like me$|^suggestions$/.test(phrase)) {
				tag = { field: "suggested", value: "true" };
			} else if(/^yale[ -]?mojis?$/.test(phrase)) {
				tag = { field: "has_yalemoji", value: "true" };
			} else if(/^(?:my )?(?:saved contacts|saved people|saved|favorites)$/.test(phrase)) {
				tag = { field: "is_saved", value: "true" };
			} else if(month && (hasDateCue || context || day || phrase !== "may" && phrase === monthNames[month - 1])) {
				const date = day && Number(day[1]);
				if(date && date <= new Date(2000, month, 0).getDate()) {
					tag = { field: "birth_date", value: birthday(month, date) };
					size++;
				} else tag = { field: "birth_date", value: birthday(month) };
			} else if(numericDate && +numericDate[1] <= 12 && +numericDate[1] > 0 && +numericDate[2] > 0
				&& +numericDate[2] <= new Date(2000, +numericDate[1], 0).getDate()) {
				tag = { field: "birth_date", value: birthday(+numericDate[1], +numericDate[2]) };
			} else if(hasDateCue && ["today", "tomorrow", "yesterday", "today's", "this month"].includes(phrase)) {
				const date = new Date(now);
				date.setDate(date.getDate() + (phrase === "tomorrow" ? 1 : phrase === "yesterday" ? -1 : 0));
				tag = { field: "birth_date", value: birthday(date.getMonth() + 1, phrase === "this month" ? undefined : date.getDate()) };
			} else if(/^(?:20\d{2}|'\d{2})$/.test(phrase) || (/^\d{2}$/.test(raw) && i > 0)) {
				tag = { field: "year", value: "20" + raw.slice(-2) };
			} else if(classYear) {
				tag = { field: "year", value: String(classYear) };
			} else if(college && (collegeContext || size > 1 || /^[A-Z]{2}$/.test(raw))
				&& !(before === "from" && US_STATES[raw.toUpperCase()])) {
				tag = { field: "college", value: college };
			} else if(major && (majorContext || context || size > 1 || classes.has(after.replace(/s$/, ""))
				|| ["students", "in", "from"].includes(after) || raw === raw.toUpperCase())) {
				tag = { field: "major", value: major };
			} else if(/^[a-z]{2,}\d{1,4}$/i.test(raw)) {
				tag = { field: "netid", value: phrase };
			} else if(/^\d{8}$/.test(raw)) {
				tag = { field: "upi", value: raw };
			} else if(context && (!filler.test(phrase) || before === "from")) {
				const state = states.get(phrase) || (before === "from" && Object.hasOwn(US_STATES, raw.toUpperCase()) ? raw.toUpperCase() : null);
				const country = parseLocation(raw).address_country;
				if(state) tag = { field: "address_state", value: state };
				else if(typeof country === "string" && !/\d/.test(raw)) tag = { field: "address_country", value: country };
			}
			if(tag) break;
		}
		if(tag) {
			if(before === "and" && lastExcluded && tags[tags.length - 1]?.field === tag.field) negate = true;
			if(!negate || tag.field !== "suggested") {
				if(negate) tag.excluded = true;
				tags.push(tag);
				marks.push({ ...tag, start: tokens[i].start, end: tokens[i + size - 1].end });
			}
			lastExcluded = negate;
			negate = false;
			i += size;
		} else {
			if(!filler.test(word) && !negate) {
				if(/^[A-Z]{2}$/.test(tokens[i].raw)) {
					const { raw, start, end } = tokens[i];
					marks.push({ field: "initials", value: raw, start, end });
				} else names.push(i);
			}
			i++;
		}
	}
	for(const index of names) {
		const { raw, start, end } = tokens[index];
		const field = "name";
		const previous = marks.at(-1);
		if(previous?.field === field && !previous.excluded && !input.slice(previous.end, start).trim()) {
			previous.end = end;
			previous.value = input.slice(previous.start, end);
		} else marks.push({ start, end, field, value: raw });
	}
	marks.sort((a, b) => a.start - b.start);
	if(postfix.size) {
		phrases(input, marks).forEach((phrase, index) => {
			const gap = input.slice(phrase.to).match(/^\s+/)?.[0];
			if(gap && postfix.has(phrase.to + gap.length)) marks[index].excluded = true;
		});
		tags.length = 0;
		for(const {field, value, excluded} of marks) {
			if(excluded || (field !== "initials" && field !== "name")) tags.push({field, value, excluded});
		}
	}
	const hasInitials = marks.some(m => m.field === "initials");
	const mixed = hasInitials && marks.some(m => m.field === "name");
	if(hasInitials) mode = "initials";
	const terms = marks.filter(m => (m.field === "initials" || m.field === "name") && !m.excluded);
	const alternatives = !(first && last);
	const tooMany = terms.length > 10 || tags.filter(t => t.field === "name" || t.field === "initials").length > 10;
	const issue = mixed ? "Use names or initials in one search. Remove one type to continue."
		: tooMany ? "Search up to 10 names or initials at once." : null;
	if(alternatives && terms.length > 1 && !issue) {
		for(const {field, value} of terms) tags.push({field, value});
	}
	const text = issue || (alternatives && terms.length > 1) ? "" : terms.map(m => m.value).join(" ");
	return { text, tags, mode, marks, issue, history: history.filter(Boolean).join(" ") };
}

// Card taps replace just the selected category and any personal name.
// Rebuild with explicit cues so an ambiguous value still resolves on replay.
export function promptForCard(prompt: string, selected: SearchTag) {
	const locations: SearchField[] = ["city_state", "address_state", "address_country"];
	const keep = naturalSearch(prompt).tags.filter(tag => tag.field !== selected.field &&
		!(locations.includes(selected.field) && locations.includes(tag.field)) &&
		!["netid", "upi", "name", "initials"].includes(tag.field));
	return [...keep, selected].map(tag => filterPhrase(tag.field, tag.value, tag.excluded)).join(" ");
}

function filterPhrase(field: SearchField, value: string, excluded = false) {
	const prefix = excluded ? "not " : "";
	switch(field) {
	case "major": return prefix + value + " majors";
	case "college": return prefix + "in " + value;
	case "name": return prefix + "named " + value;
	case "initials": return prefix + "initials " + value;
	case "city_state":
	case "address_state":
	case "address_country": return prefix + "from " + value;
	case "year": return prefix + "class of " + value;
	case "birth_date": {
		const [month, day] = value.split("-");
		return prefix + monthNames[Number(month) - 1] + (day ? " " + day : "") + " birthdays";
	}
	case "has_yalemoji": return excluded ? "without a YaleMoji" : "with a YaleMoji";
	case "suggested": return "people I might know";
	case "is_saved": return prefix + "saved contacts";
	default: return prefix + value;
	}
}

export function addTags(filters: Record<string, string[]>, tags: SearchTag[]) {
	const next = { ...filters };
	for(const { field, value, excluded } of tags) {
		const key = excluded ? "exclude_" + field : field;
		next[key] = Array.from(new Set([...(next[key] ?? []), value]));
		const opposite = excluded ? field : "exclude_" + field;
		if(next[opposite]) next[opposite] = next[opposite].filter(item => item !== value);
	}
	return next;
}

// Only surface completions that reparse to the same directory request.
export function prediction(input: string, parsed = naturalSearch(input)) {
	const mark = parsed.marks.at(-1);
	if(parsed.issue) return "";
	if(mark?.field === "initials" && /\sinit$/i.test(input) && input.length <= 196) return "ials";
	if(!mark || mark.end !== input.trimEnd().length || mark.excluded) return "";
	const phrase = input.slice(mark.start, mark.end);
	const prefix = input.slice(0, mark.start);
	let suffix = "";
	if(mark.field === "college" && !/\bcollege\b/i.test(input) && !/\b(?:in|at)\s+$/i.test(prefix)) suffix = "college";
	if(mark.field === "major" && !/\b(?:majors?|studying|majoring)\b/i.test(input)) suffix = "major";
	if(mark.field === "address_country") suffix = "home country";
	if(mark.field === "address_state") suffix = "home state";
	if(mark.field === "city_state" && !/\bhometown\b/i.test(input)) suffix = "hometown";
	if(mark.field === "name" && !/\b(?:name[d]?|called)\b/i.test(prefix)) suffix = "name";
	if(mark.field === "initials" && !/\b(?:init|initials?|intials?)\b/i.test(prefix) && !phrase.includes(".")) suffix = "initials";
	if(!suffix || input.trimEnd().length + suffix.length >= 200) return "";
	const candidate = naturalSearch(input.trimEnd() + " " + suffix);
	return candidate.text === parsed.text && candidate.mode === parsed.mode &&
		JSON.stringify(candidate.tags) === JSON.stringify(parsed.tags) ? suffix : "";
}

export function acceptPrediction(input: string) {
	const suffix = prediction(input);
	const accepted = input.trimEnd() + (suffix && suffix !== "ials" ? " " : "") + suffix;
	return /\binit\b/i.test(accepted) && accepted.length <= 196 && naturalSearch(accepted).mode === "initials"
		? accepted.replace(/\binit\b/i, "initials") : accepted;
}

// A filter can have a type before or after its value. Preserve the user's
// spelling and keep all offsets in the original, editable prompt.
const qualifiers: Partial<Record<SearchField, string>> = {
	college: "(?:residential )?college", major: "majors?|majoring in|studying",
	name: "(?:(?:first|last) )?name|named|called", initials: "init|initials?|intials?",
	address_country: "(?:home )?country", address_state: "(?:home )?state", city_state: "hometown",
	year: "class of|class|year", birth_date: "birthdays?|bdays?|born(?: on| in)?",
};
const negationPrefix = new RegExp("\\b(" + negative.source.slice(1, -1) + ")\\s+$", "i");

export type Phrase = Annotation & {
	from: number;
	to: number;
	valueStart: number;
	valueEnd: number;
	negation?: string;
	postfix: boolean;
};

export function phrases(input: string, marks: Annotation[]) {
	let boundary = 0;
	return marks.map((mark, index): Phrase => {
		const { field, start, end } = mark;
		const cue = qualifiers[field];
		const left = input.slice(boundary, start);
		const right = input.slice(end, marks[index + 1]?.start);
		const prefix = cue && left.match(new RegExp("\\b(?:" + cue + ")\\s+$", "i"))?.[0];
		const suffix = cue && right.match(new RegExp("^\\s+(?:" + cue + ")\\b", "i"))?.[0];
		let from = start - (prefix?.length ?? 0);
		let to = end + (suffix?.length ?? 0);
		const college = field === "college" && input.slice(start, end).match(/\s+college$/i)?.[0];
		const valueEnd = college ? end - college.length : end;
		const attribute = ["has_yalemoji", "is_saved", "suggested"].includes(field);
		const prep = input.slice(boundary, from).match(/\b(?:in|at|from|with|of|on|a|the)(?:\s+(?:a|the))?\s+$/i)?.[0];
		from -= prep?.length ?? 0;
		const matched = mark.excluded && input.slice(boundary, from).replace(/’/g, "'").match(negationPrefix);
		const negation = matched ? input.slice(from - matched[0].length, from) : undefined;
		from -= negation?.length ?? 0;
		const postfix = !!(suffix || college) && !prefix && !prep;
		const tail = mark.excluded && !negation && input.slice(to).match(/^\s+exclude\b/i)?.[0];
		if(tail) to += tail.length;
		boundary = to;
		return { ...mark, from, to, valueStart: start, valueEnd: attribute ? start : valueEnd,
			negation: negation || tail || undefined, postfix };
	});
}

// Predictions can use the live word. Only completed words get interactive UI.
export function committedPhrases(input: string, submitted: boolean) {
	const complete = submitted ? input : input.replace(/\S+$/, "");
	return phrases(complete, naturalSearch(complete).marks);
}

export function replacePhrase(input: string, phrase: Phrase, replacement: string) {
	return input.slice(0, phrase.from) + replacement.trim() + input.slice(phrase.to);
}

export function editAnnotation(input: string, mark: Annotation, action: "remove" | "invert") {
	const parsed = naturalSearch(input);
	const phrase = phrases(input, parsed.marks).find(m => m.start === mark.start);
	if(!phrase) return input;
	const original = input.slice(phrase.from, phrase.to);
	let replacement = "";
	if(action === "invert") {
		if(phrase.excluded) {
			replacement = phrase.negation ? original.replace(phrase.negation, "") : original;
			if(/^without\s+a\s/i.test(original)) replacement = "with " + replacement;
		} else if(phrase.postfix) {
			replacement = original + " exclude";
		} else if(/^(?:in|with|from|at)\s/i.test(original) && (phrase.from > 0 || /^in\s/i.test(original))) {
			replacement = "not " + original;
		} else if(phrase.field === "name" && phrase.from === phrase.start) {
			replacement = original + " name exclude";
		} else {
			replacement = "exclude " + original;
		}
	}
	const candidate = [input.slice(0, phrase.from).trimEnd(), replacement, input.slice(phrase.to).trimStart()]
		.filter(Boolean).join(" ").replace(/^(?:or|and|but)\s+|\s+(?:and|or|but)$/gi, "");
	const expected = parsed.marks.flatMap(m => m.start !== mark.start ? [m] :
		action === "remove" ? [] : [{ ...m, excluded: !m.excluded }]);
	const signature = (m: Annotation) => [m.field, m.value, !!m.excluded].join(":");
	if(naturalSearch(candidate).marks.map(signature).join("|") === expected.map(signature).join("|")) return candidate;
	// Shared cues such as "not in BK or JE" need independent clauses.
	return expected.map(m => filterPhrase(m.field, m.value, m.excluded)).join(" ");
}
