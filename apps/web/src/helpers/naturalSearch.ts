import { parseLocation, US_STATES } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES, MAJOR_ABBREVIATIONS } from "./cardLabels";

export type SearchField = "major" | "college" | "year" | "address_state" | "address_country" | "birth_date" | "has_yalemoji" | "suggested" | "netid" | "upi" | "is_saved";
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
const filler = /^(?:show|give|list|find|search|yale|undergrads?|undergraduates?|for|please|me|all|the|who|which|whose|that|are|is|i|a|an|in|at|from|of|and|or|nor|with|people|anyone|everyone|somebody|someone|students?|yalies|named|called|names?|first|last|initials?|intials?|study|studies|studying|majors?|majoring|class|college|graduating|graduated|born|on|birthdays?|bdays?|b-day|have|has|having|but|also|residential|lives?|living|do|does|want|to|see|my|this|year|years|graduation|by|please|can|you|looking|go|goes|s|only)$/;
const nameCue = /^(?:named|called|name)$/;
const pair = new RegExp("^\\p{L}{2}$", "u");
const letter = new RegExp("^\\p{L}$", "u");
const initialsCue = /^(?:initials?|intials?)$/;
const majorCue = /^(?:majors?|majoring|studying|study|studies)$/;
const dateCue = /^(?:birthdays?|born|bdays?|b-day)$/;

// Restrict correction to a unique closest dictionary value with explicit
// context. Long words can absorb two edits, short codes must match exactly.
function distance(a: string, b: string, limit: number) {
	if(Math.abs(a.length - b.length) > limit || a[0] !== b[0]) return limit + 1;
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
	field: SearchField | "name" | "initials";
	value: string;
	excluded?: boolean;
};
export type NameMode = "full_name" | "first_name" | "last_name" | "initials";

function birthday(month: number, day?: number) {
	return day ? month + "-" + day : String(month);
}

export function naturalSearch(input: string, now = new Date()) {
	const tokens = Array.from(input.matchAll(/[^\s,;:!?()“”"]+/g), match => {
		const raw = match[0].replace(/\.+$/, "");
		return { raw, lower: raw.toLowerCase().replace(/’/g, "'"), start: match.index!, end: match.index! + raw.length };
	}).filter(token => token.raw);
	const at = (index: number) => tokens[index]?.lower ?? "";
	const tags: SearchTag[] = [];
	const marks: Annotation[] = [];
	const names: number[] = [];
	const senior = now.getFullYear() + Number(now.getMonth() >= 5);
	const classes = new Map([["senior", senior], ["junior", senior + 1], ["sophomore", senior + 2],
		["freshman", senior + 3], ["freshmen", senior + 3], ["first year", senior + 3], ["first-year", senior + 3]]);
	const hasDateCue = tokens.some(t => dateCue.test(t.lower));
	const initialIndex = tokens.findIndex(t => initialsCue.test(t.lower));
	// Bind a cue to its adjacent initials, never to a college elsewhere in the sentence.
	let initialsAt = -1;
	const initialsLength = (index: number) => {
		const raw = tokens[index]?.raw.replace(/\./g, "") ?? "";
		if(pair.test(raw) && (!filler.test(at(index)) || raw === raw.toUpperCase())) return 1;
		return letter.test(raw) && letter.test(at(index + 1)) ? 2 : 0;
	};
	if(initialIndex >= 0) {
		let after = initialIndex + 1;
		while(["of", "are", "is"].includes(at(after))) after++;
		initialsAt = [initialIndex - 2, initialIndex - 1, after].find(index =>
			index >= 0 && initialsLength(index) > 0 && (index === after || index + initialsLength(index) === initialIndex)) ?? -1;
	}
	const first = tokens.some((t, i) => t.lower === "first" && at(i + 1) === "name");
	const last = tokens.some((t, i) => t.lower === "last" && at(i + 1) === "name");
	let mode: NameMode = initialsAt >= 0 ? "initials" : first === last ? "full_name" : first ? "first_name" : "last_name";
	let negate = false;
	let lastExcluded = false;
	let explicitName = false;
	const history = tokens.map(t => t.raw);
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
		if(negative.test(word)) { negate = true; explicitName = false; i++; continue; }
		if(word === "or" || word === "nor") { negate ||= lastExcluded; i++; continue; }
		if(word === "but") { negate = false; i++; continue; }
		if(nameCue.test(word)) {
			explicitName = true;
			i++;
			continue;
		}
		if(["in", "from", "at", "with", "studying", "majoring", "born", "class"].includes(word)) explicitName = false;
		if(i === initialsAt) {
			const length = initialsLength(i);
			names.push(i);
			if(length === 2) names.push(i + 1);
			i += length;
			continue;
		}
		const literalName = (explicitName && !filler.test(word) && !majorCue.test(next) && !/^'?\d+$/.test(word))
			|| next === "name" || (["first", "last"].includes(next) && at(i + 2) === "name");
		if(literalName && !filler.test(word)) { names.push(i++); continue; }
		let tag: SearchTag | undefined;
		let size = Math.min(7, tokens.length - i);
		for(; size > 0; size--) {
			const raw = tokens.slice(i, i + size).map(t => t.raw).join(" ");
			const phrase = normalize(raw).replace(/’/g, "'");
			const after = at(i + size);
			const standalone = size === tokens.length;
			const context = standalone || negate || ["in", "at", "from", "or", "and", "college", "outside"].includes(before);
			const collegeContext = context || after === "college" || after === "students" || classes.has(after.replace(/s$/, "")) || majors.has(after);
			const majorContext = majorCue.test(before) || majorCue.test(after) || (before === "in" && majorCue.test(at(i - 2)));
			const college = resolve(colleges, phrase, collegeContext);
			const major = resolve(majors, phrase, majorContext);
			const classYear = classes.get(phrase.replace(/s$/, ""));
			const month = months.get(phrase);
			const day = /^(\d{1,2})(?:st|nd|rd|th)?$/.exec(after);
			const numericDate = /^(\d{1,2})\/(\d{1,2})$/.exec(phrase);
			if(/^(?:(?:people|students|yalies|someone) )?(?:i )?(?:might|may|would|could) know$|^people like me$|^suggestions$/.test(phrase)) {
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
			if(!negate || !["suggested", "is_saved", "netid", "upi"].includes(tag.field)) {
				if(negate) tag.excluded = true;
				tags.push(tag);
				marks.push({ ...tag, start: tokens[i].start, end: tokens[i + size - 1].end });
			}
			lastExcluded = negate;
			negate = false;
			i += size;
		} else {
			if(!filler.test(word) && !negate && mode !== "initials") names.push(i);
			i++;
		}
	}
	if(initialIndex < 0 && names.length === 1 && /^[A-Z]{2}$/.test(tokens[names[0]].raw)
		&& !tokens.some(t => nameCue.test(t.lower))) mode = "initials";
	for(const index of names) {
		const { raw, start, end } = tokens[index];
		marks.push({ start, end, field: mode === "initials" ? "initials" : "name", value: raw });
	}
	const text = names.map(index => tokens[index].raw).join(" ");
	return { text, tags, mode, marks: marks.sort((a, b) => a.start - b.start),
		history: history.filter(Boolean).join(" ") };
}

// Card taps replace just the selected category and any personal name.
// Rebuild with explicit cues so an ambiguous value still resolves on replay.
export function promptForCard(prompt: string, selected: SearchTag) {
	const keep = naturalSearch(prompt).tags.filter(tag => tag.field !== selected.field &&
		!["netid", "upi"].includes(tag.field));
	return [...keep, selected].map(({ field, value, excluded }) => {
		const prefix = excluded ? "not " : "";
		switch(field) {
		case "major": return prefix + value + " majors";
		case "college": return prefix + "in " + value;
		case "address_state":
		case "address_country": return prefix + "from " + value;
		case "year": return prefix + "class of " + value;
		case "birth_date": {
			const [month, day] = value.split("-");
			return prefix + monthNames[Number(month) - 1] + (day ? " " + day : "") + " birthdays";
		}
		case "has_yalemoji": return excluded ? "without a YaleMoji" : "with a YaleMoji";
		case "suggested": return "people I might know";
		case "is_saved": return "saved contacts";
		default: return "";
		}
	}).join(" ");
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
