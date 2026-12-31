import { COUNTRIES, COUNTRY_ALIASES, parseLocation, US_STATES } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES } from "./cardLabels";
import { distance } from "./editDistance";
import { exactMajor, isJointMajor, isSubjectWord, majorsFor, nearSubject, softMajor, SUBJECT_NAMES } from "./majorTopics";
import { matchCase, rememberRespelling, wasRespelled } from "./typos";

export type SearchField = "city" | "city_state" | "name" | "initials" | "major" | "college" | "year" | "address_state" | "address_country" | "birth_date" | "has_yalemoji" | "suggested" | "netid" | "upi" | "email" | "is_saved" | "friends";
export type SearchTag = { field: SearchField; value: string; excluded?: boolean };
const colleges = new Map<string, string>();
const normalize = (phrase: string) => phrase.toLowerCase().replace(/\s+and\s+/g, " & ");
for(const [name, code] of Object.entries(COLLEGE_ABBREVIATIONS)) {
	for(const alias of [name, name.replace(/ College$/, ""), COLLEGE_SHORT_NAMES[name], code]) {
		colleges.set(normalize(alias), name);
	}
}
for(const [alias, code] of [["pm", "my"], ["si", "sm"], ["tr", "tc"]]) colleges.set(alias, colleges.get(code)!);

const states = new Map(Object.entries(US_STATES).map(([code, name]) => [name.toLowerCase(), code]));
const locations: SearchField[] = ["city", "city_state", "address_state", "address_country"];
const citySuffix = /^(?:city|town|village|township|suburb)$/;
// "Virginia Beach" and "Jamaica Plain" are cities, not a state or country and a name.
const cityEnding = /^(?:beach|springs|falls|heights|hills|park|plains?|lakes?|grove|valley|gardens|island|station|crossing|junction|harbor|creek|ridge|point|bay)$/;
const cityOpening = /^(?:la|mt|mc|de|ft|st|el|n|s|e|w|north|south|east|west|new)$/;
const cityNicknames: Record<string, string> = {
	// Columbia is one letter from Colombia, but it is a city in several states.
	columbia: "Columbia", "new york city": "New York, NY", nyc: "New York, NY", sf: "San Francisco, CA", philly: "Philadelphia", vegas: "Las Vegas",
};
const places: [string, SearchTag][] = [
	...Array.from(states, ([name, value]): [string, SearchTag] => [name, { field: "address_state", value }]),
	...COUNTRIES.map((value): [string, SearchTag] => [value.toLowerCase(), { field: "address_country", value }]),
	...Object.entries(COUNTRY_ALIASES).map(([name, value]): [string, SearchTag] => [name, { field: "address_country", value }]),
	...SUBJECT_NAMES.map(([name, value]): [string, SearchTag] => [name, { field: "major", value }]),
];
const placeTag = (value: string): SearchTag => ({ field: value.includes(", ") ? "city_state" : "city", value });
// Common interests that aren't majors. They're left out instead of becoming a name.
const notMajor = /^(?:business|pre-?(?:med|law)s?)$/;
// These name a college or major wherever they appear. No one in the directory has one as a name.
const surelyCollege = /^(?:berkeley|branford|stiles|hopper|pierson|silliman|saybrook|trumbull|bf|bk|br|dc|es|gh|je|mc|pc|sm|sy|tc|td)$/;
const surelyMajor = /^(?:cs|ee|cpsc|compsci|econ|maths?|physics|chem|chemistry|bio|biology|psych|psychology|neuro|anthro|cogsci|polisci|eecs|bme|mcdb|eeb|mbb|wgss|hshm|epe|erm|sds|amth|evst)$/;
// People do have these names, so a name beside one makes it a name too.
const mayBeName = /^(?:franklin|murray|morse|davenport|art|german|french|english)$/;
// Conversational padding, unless it opens the search: "like" there may be Luke.
const padding = /^(?:kinda|kind-of|sorta|like|really|actually|very|super|just|even|basically|maybe|probably|mostly|also|into)$/;
// "show me ana" and "who is ana" still open with the name.
const command = /^(?:show|give|list|find|search|looking|for|me|i|am|want|to|see|can|you|please|do|does|who|which|is|am|there|are|the|a|an|my)$/;
const group = /^(?:people|students?|undergrads?|undergraduates?|anyone|anybody|everyone|everybody|someone|somebody|yalies)$/;
// Words of the search language itself. Only these, and the names of colleges,
// majors and places, are ever a respelling. Other English words are left alone.
const opening = ["people", "students", "everyone", "everybody", "anyone", "yalies"];
const anywhere = ["studying", "majoring", "without", "except", "initials", "hometown", "birthday", "birthdays",
	"yalemoji", "yalemojis", "sophomore", "sophomores", "freshman", "freshmen",
	"january", "february", "september", "october", "november", "december"];
const monthNames = "january february march april may june july august september october november december".split(" ");
const months = new Map<string, number>([["sept", 9]]);
monthNames.forEach((name, i) => {
	months.set(name, i + 1);
	months.set(name.slice(0, 3), i + 1);
});

const ignored = /^(?:girls?|boys?|guys?|gals?|ladies|men|women|males?|females?|male|female|woman|man|nonbinary|gender|non-binary|dudes?|feminine|masculine|gendered)$/i;
const negative = /^(?:not|no|without|except|excluding|exclude|besides|neither|isn't|aren't|don't|doesn't|outside|minus)$/;
const filler = /^(?:between|show|give|list|find|search|yale|undergrads?|undergraduates?|for|please|me|all|the|who|which|whose|that|are|is|am|there|i|a|an|in|at|from|of|and|or|nor|with|people|anyone|anybody|everyone|everybody|else|somebody|someone|students?|yalies|init|home|hometown|country|state|named|called|names?|first|last|initials?|intials?|study|studies|studying|majors?|majoring|class|college|graduating|graduated|born|on|birthdays?|bdays?|b-day|have|has|having|but|also|residential|lives?|living|do|does|want|to|see|my|this|year|years|graduation|by|e-?mails?|please|can|you|looking|go|goes|s|only|interested|currently|taking)$/;
const everyone = /^(?:everyone|everybody|anyone|anybody|all)$/;
const yaleEmail = /^[^@]+@(?:[a-z0-9-]+\.)*yale\.edu$/;
const nameCue = /^(?:named|called|names?)$/;
const pair = new RegExp("^\\p{L}{2}$", "u");
const letter = new RegExp("^\\p{L}$", "u");
const initialsCue = /^(?:init|initials?|intials?)$/;
const majorCue = /^(?:majors?|majoring|studying|study|studies)$/;
const majorSuffix = /^(?:majors?|concentrators?)$/;
const joiner = /^(?:or|and|nor)$/;
const dateCue = /^(?:birthdays?|born|bdays?|b-day)$/;

function resolve(choices: Map<string, string>, phrase: string, correct: boolean) {
	const exact = choices.get(phrase);
	if(exact) return { value: exact, name: phrase };
	if(!correct || phrase.length < 5) return;
	let best = phrase.length >= 8 ? 2 : 1;
	let match: { value: string; name: string } | undefined;
	choices.forEach((value, alias) => {
		if(phrase.split(" ").length !== alias.split(" ").length || wasRespelled(phrase, alias)) return;
		const score = distance(phrase, alias, best);
		if(score < best || (score === best && match === undefined)) {
			best = score;
			match = { value, name: alias };
		} else if(score === best && match?.value !== value) match = { value: "", name: alias };
	});
	return match?.value ? match : undefined;
}

// What "from X" most likely misspells. Stricter than colleges, because many
// cities resemble a country: Portland is two edits from Poland.
function closestPlace(phrase: string) {
	if(phrase.length < 4) return;
	let best = phrase.length >= 10 ? 3 : 2;
	let match: { tag: SearchTag; name: string } | undefined;
	for(const [name, tag] of places) {
		// Four letters may only have lost one, as in "Texs".
		if(phrase.length === 4 && name.length !== 5 || wasRespelled(phrase, name)) continue;
		const score = distance(phrase, name, best - 1);
		if(score < best) { best = score; match = { tag: { ...tag }, name }; }
	}
	return match;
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

const daysIn = (month: number) => new Date(2000, month, 0).getDate();
const monthDay = `(?:(${Array.from(months.keys()).join("|")})(?: (\\d{1,2})(?:st|nd|rd|th)?)?|(\\d{1,2})/(\\d{1,2}))`;
// "between jan 1 and jan 11", "jan 1-11", "dec 20 to jan 5", "1/1 - 1/11", "jan-mar"
const dateRange = new RegExp(`^(between )?(?:the )?${monthDay} ?(-|–|—|to|through|thru|until|till|and) ?(?:${monthDay}|(\\d{1,2})(?:st|nd|rd|th)?)(?=[ ,]|$)`);

// Reads a range from the start of the phrase. Ranges may cross the new year.
function birthdayRange(phrase: string) {
	const match = dateRange.exec(phrase);
	if(!match) return;
	const [, between, name, day, month, monthsDay, joint, endName, endDay, endMonth, endMonthsDay, dayOnly] = match;
	// "jan 1 and jan 11" is two dates.
	if(joint === "and" && !between) return;
	const from = { month: months.get(name) ?? Number(month), day: Number(day ?? monthsDay ?? 1) };
	const to = { month: dayOnly ? from.month : months.get(endName) ?? Number(endMonth), day: 0 };
	to.day = Number(dayOnly ?? endDay ?? endMonthsDay ?? daysIn(to.month));
	if(dayOnly && !day && !monthsDay) return;
	if([from, to].some(date => date.month < 1 || date.month > 12 || date.day < 1 || date.day > daysIn(date.month))) return;
	if(from.month === to.month && from.day > to.day) [from.day, to.day] = [to.day, from.day];
	const value = from.month !== to.month || from.day !== to.day
		? birthday(from.month, from.day) + ".." + birthday(to.month, to.day) : birthday(from.month, from.day);
	return { tag: { field: "birth_date", value } as SearchTag, size: match[0].split(" ").length };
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
		if(city.some(w => dotted.test(w)) || name.length > 100 || name.length < 2 || exactMajor(name) || colleges.has(normalize(name)) && name.length === 2) continue;
		return capitalize(name) + ", " + state;
	}
}

export function hometownTag(label: string, state?: string | null, country?: string | null): SearchTag | null {
	if(!state) return country ? { field: "address_country", value: country } : null;
	const pair = cityState(label.split(/[,\s]+/));
	return pair && pair.endsWith(", " + state) ? { field: "city_state", value: pair } : { field: "address_state", value: state };
}

type Respelling = { start: number; end: number; typed: string; word: string };

export function naturalSearch(input: string, now = new Date()) {
	const tokens = Array.from(input.matchAll(/[^\s,;:!?()<>“”"]+/g), match => {
		const raw = match[0].replace(/\.+$/, "");
		return { raw, lower: raw.toLowerCase().replace(/’/g, "'"), start: match.index!, end: match.index! + raw.length };
	}).filter(token => token.raw);
	// Take "business" out along with the word that joined it to the rest.
	for(let i = 0; i < tokens.length; i++) {
		const split = tokens[i].lower === "pre" && /^(?:med|law)s?$/.test(tokens[i + 1]?.lower ?? "");
		if(!split && !notMajor.test(tokens[i].lower) || nameCue.test(tokens[i - 1]?.lower) || nameCue.test(tokens[i + 1]?.lower)) continue;
		tokens.splice(i, split ? 2 : 1);
		let cue = i - 1;
		if(joiner.test(tokens[cue]?.lower ?? "")) tokens.splice(cue, 1);
		else if(joiner.test(tokens[i]?.lower ?? "")) tokens.splice(i, 1);
		else {
			// "not in business" excludes nothing, so the "not" can't reach the next filter.
			while(cue >= 0 && (/^(?:in|the|a|for)$/.test(tokens[cue].lower) || majorCue.test(tokens[cue].lower))) cue--;
			if(cue >= 0 && (negative.test(tokens[cue].lower) || tokens[cue].lower === "but")) tokens.splice(cue, 1);
		}
		i = Math.max(-1, i - 2);
	}
	for(let i = tokens.length - 1; i > 0; i--) {
		if(!padding.test(tokens[i].lower) || nameCue.test(tokens[i - 1].lower) || nameCue.test(tokens[i + 1]?.lower ?? "")) continue;
		// "but also" adds a filter, where "but" alone may exclude one.
		if(tokens[i].lower === "also" && tokens[i - 1].lower === "but") continue;
		tokens.splice(i, 1);
	}
	const fixes: Respelling[] = [];
	const respell = (index: number, size: number, target: string) => {
		const words = target.split(" ");
		const add = (from: number, to: number, word: string) => {
			const start = tokens[from].start;
			const end = tokens[to].end;
			const typed = input.slice(start, end);
			if(typed.toLowerCase().replace(/’/g, "'") !== word) fixes.push({ start, end, typed, word });
		};
		if(words.length !== size) add(index, index + size - 1, target);
		else words.forEach((word, j) => { if(word !== "&") add(index + j, index + j, word); });
	};
	// Correct only common prompt scaffolding. Keep offsets, spelling and explicit
	// names intact, and never retry a zero-result search with a real filter dropped.
	for(let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		if(token.lower.length < 5 || filler.test(token.lower) || nameCue.test(tokens[i - 1]?.lower)
			|| nameCue.test(tokens[i + 1]?.lower)) continue;
		if(exactMajor(token.raw) || /^(?:sophomore|freshm[ae]n)s?$/.test(token.lower)) continue;
		const near = (words: string[], limit: number, sameStart = true) => words.find(word =>
			// A rejected "yalemoji" shouldn't come back as "yalemojis".
			![word, word + "s", word.replace(/s$/, "")].some(form => wasRespelled(token.lower, form)) && distance(token.lower, word, limit, sameStart) <= limit);
		const correction = (i === 0 || filler.test(tokens[i - 1].lower)) && near(opening, 1, false)
			|| token.lower.length > 5 && (near(anywhere, 1) || token.lower.length >= 8 && near(anywhere, 2))
			|| i > 0 && (token.lower.length > 5 || exactMajor(tokens[i - 1].raw)) && near(["majors", "major"], 1);
		if(!correction || anywhere.includes(token.lower)) continue;
		respell(i, 1, correction);
		token.lower = correction;
		token.raw = matchCase(token.raw, correction);
	}
	const at = (index: number) => tokens[index]?.lower ?? "";
	const comma = (index: number) => index > 0 && !!tokens[index] && input.slice(tokens[index - 1].end, tokens[index].start).includes(",");
	const text = (start: number, end: number) => tokens.slice(start, end).map(t => t.raw).join(" ");
	// "cs, com sci or econ majors" shares one cue at the end of the list.
	const listsMajors = (index: number): boolean => {
		const joined = joiner.test(at(index));
		if(!joined && !comma(index)) return false;
		const start = index + Number(joined);
		for(let end = Math.min(start + 7, tokens.length); end > start; end--) {
			if((majorSuffix.test(at(end)) || listsMajors(end)) && (exactMajor(text(start, end)) || listedMajor(start, end))) return true;
		}
		return false;
	};
	// A short word in a list may be a name: "Dan or math majors".
	const listedMajor = (start: number, end: number) => text(start, end).length >= 6 ? softMajor(text(start, end)) : undefined;
	// "studying X" and "majoring in X" name a major. In "cs majors in X" or
	// "American studies X" the cue already belongs to the major before it.
	const studies = (index: number) => {
		const cue = index - 1 - Number(at(index - 1) === "in");
		if(!majorCue.test(at(cue))) return false;
		const previous = marks.at(-1);
		return !previous || previous.end <= tokens[cue].start
			&& !(majorSuffix.test(at(cue)) && previous.field === "major" && previous.end === tokens[cue - 1]?.end);
	};
	// Only an explicit cue lets a misspelled or shortened phrase become a major.
	const softMajorAt = (start: number) => {
		let end = start;
		while(end < tokens.length && end < start + 7 && !(end > start && comma(end)) && !majorCue.test(at(end))
			&& !ignored.test(at(end)) && !negative.test(at(end)) && (!filler.test(at(end)) || end > start && /^(?:of|the)$/.test(at(end)))) end++;
		if(end === start) return;
		const cued = studies(start);
		for(let tail = start + 1; !cued && tail < end; tail++) {
			if(exactMajor(text(tail, end)) && !tokens.slice(start, tail).every(t => isSubjectWord(t.raw))) return;
		}
		const value = cued || majorSuffix.test(at(end)) ? softMajor(text(start, end))
			: listsMajors(end) ? listedMajor(start, end) : undefined;
		if(value) return { ...value, size: end - start };
		for(let size = Math.min(5, end - start); size > 0; size--) {
			const match = nearSubject(text(start, start + size), tokens.length === 1);
			if(match) return { value: match.value, size, fixes: new Map<string, string>(), name: match.name };
		}
	};
	const respellMajor = (start: number, soft: NonNullable<ReturnType<typeof softMajorAt>>) => {
		if(soft.name) return respell(start, soft.size, soft.name);
		for(let i = start; i < start + soft.size; i++) {
			const word = soft.fixes.get(at(i).replace(/'/g, ""));
			if(word) respell(i, 1, word);
		}
	};
	// The word after "from" or "in" is an origin unless it names something else.
	const originCue = (index: number) => {
		const cue = index - 1 - Number(["the", "is"].includes(at(index - 1)));
		if(/^(?:from|in|hometown)$/.test(at(cue))) return at(cue - 1) !== "interested" && !(/^major/.test(at(cue - 1)) && studies(index));
		if(at(index - 1) === "of" && citySuffix.test(at(index - 2))) return true;
		// "from Dallas or Houston", "from Dallas, Houston"
		const previous = marks.at(-1);
		if(!previous || !locations.includes(previous.field)) return false;
		if(["or", "and", "nor"].includes(at(index - 1))) return previous.end === tokens[index - 2]?.end;
		return previous.field === "city" && previous.end === tokens[index - 1]?.end && comma(index);
	};
	const endsPlace = (index: number, opened = false) => {
		const { raw, lower } = tokens[index];
		const breaks = comma(index) || !localityWord.test(raw) || filler.test(lower) || ignored.test(lower) || negative.test(lower)
			|| lower === "exclude" || lower === "other" || lower === "between" || majorCue.test(lower) || majorSuffix.test(lower) || initialsCue.test(lower)
			|| nameCue.test(lower);
		// "North Branford" is a city although Branford is a college.
		return breaks || !opened && (colleges.has(lower) || classes.has(lower.replace(/s$/, "")) || months.has(lower)
			|| states.has(lower) || !!parseLocation(raw).address_country
			|| [1, 2, 3].some(size => index + size <= tokens.length && !!exactMajor(text(index, index + size))));
	};
	const isRegion = (phrase: string) => states.has(phrase.toLowerCase()) || !!parseLocation(phrase).address_country;
	const placeEnd = (start: number) => {
		let end = start + 1;
		while(end < tokens.length && end < start + 6 && !endsPlace(end, end === start + 1 && cityOpening.test(at(start)))) end++;
		return end;
	};
	const placeAt = (start: number): { tag: SearchTag; size: number } | undefined => {
		const { raw } = tokens[start];
		if(!localityWord.test(raw) || filler.test(at(start)) || citySuffix.test(at(start))) return;
		const cued = originCue(start);
		const end = placeEnd(start);
		if(cityEnding.test(at(start + 1)) && !comma(start + 1) && !isRegion(text(start, start + 2))
			&& !citySuffix.test(at(start + 2)) && (cued || isRegion(raw))) {
			return { tag: { field: "city", value: capitalize(text(start, start + 2)) }, size: 2 };
		}
		const phrase = text(start, end);
		// "from SF Ana" still names the city.
		const alone = cityNicknames[at(start)];
		if(alone && (end === start + 1 || raw === raw.toUpperCase())
			&& (cued || at(start) === "nyc" || at(start + 1) === "hometown" || citySuffix.test(at(start + 1)))) {
			return { tag: placeTag(alone), size: 1 + Number(citySuffix.test(at(start + 1))) };
		}
		const nickname = cityNicknames[phrase.toLowerCase()];
		if(nickname && end > start + 1) return { tag: placeTag(nickname), size: end - start };
		if(COUNTRIES.some(country => country.toLowerCase() === phrase.toLowerCase())) return;
		// "La Jolla", but "LA" is Louisiana.
		if(cued && end > start + 1 && /^(?:la|mt|mc|de)$/.test(at(start)) && raw !== raw.toUpperCase()) {
			return { tag: { field: "city", value: capitalize(phrase) }, size: end - start };
		}
		if(at(end) === "hometown" && !isRegion(phrase) && !colleges.has(phrase.toLowerCase()) && !cityState(phrase.split(" "))) {
			return { tag: { field: "city", value: capitalize(phrase) }, size: end - start };
		}
		// "Dallas city" is certain. "Mexico City" and "Kansas City" keep the word.
		let suffix = end - 1;
		while(suffix > start && !citySuffix.test(at(suffix))) suffix--;
		if(suffix > start) {
			const base = text(start, suffix);
			const named = states.has(base.toLowerCase()) || COUNTRIES.some(country => country.toLowerCase() === base.toLowerCase());
			return { tag: { field: "city", value: capitalize(named ? text(start, suffix + 1) : base) }, size: suffix + 1 - start };
		}
	};
	const originAt = (start: number): { tag: SearchTag; size: number; name?: string } | undefined => {
		if(!originCue(start) || !localityWord.test(tokens[start].raw) || filler.test(at(start))) return;
		let end = placeEnd(start);
		if(text(start, end).length < 3) return;
		for(let size = end - start; size > 0; size--) {
			// "Granada Hills" is no misspelling of Grenada.
			if(size < end - start && cityEnding.test(at(end - 1))) break;
			const match = closestPlace(text(start, start + size).toLowerCase());
			if(match) return { ...match, size };
		}
		const tag: SearchTag = { field: "city", value: capitalize(text(start, end)) };
		// "Berlin, Germany" is one place. Separate filters would find all of Germany.
		for(let size = 1; size <= 3 && end + size <= tokens.length; size++) {
			if(parseLocation(text(end, end + size)).address_country && !["or", "and"].includes(at(end))) end += size;
		}
		return { tag, size: end - start };
	};
	const postfix = new Set<number>();
	const tags: SearchTag[] = [];
	const marks: Annotation[] = [];
	const names: number[] = [];
	const senior = now.getFullYear() + Number(now.getMonth() >= 5);
	const classes = new Map([["senior", senior], ["junior", senior + 1], ["sophomore", senior + 2],
		["freshman", senior + 3], ["freshmen", senior + 3], ["frosh", senior + 3], ["first year", senior + 3], ["first-year", senior + 3]]);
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
	// Two letters alone, with a year, or with a college code look someone up by initials:
	// "bf", "bf 29", "cs bk '29". JE and TD are those colleges' everyday names, so they need "initials".
	const [lead, ...rest] = tokens;
	const isYear = (word: string) => /^(?:'?\d{2}|20\d{2})$/.test(word);
	const isCode = (word: string) => word.length === 2 && surelyCollege.test(word);
	const years = rest.filter(t => isYear(t.lower)).length;
	const codes = rest.filter(t => isCode(t.lower)).length;
	if(lead && pair.test(lead.raw) && !/^(?:je|td|in|at|of|or|no)$/.test(lead.lower) && years <= 1 && codes <= 1 && years + codes === rest.length) {
		const major = /^(?:cs|ee)$/.test(lead.lower);
		const college = colleges.has(lead.lower);
		// Without a year, "li" and "li bk" are more likely someone named Li.
		const unnamed = /^[^aeiou][^aeiouy]$/.test(lead.lower) && lead.lower !== "ng";
		if(years || major || (codes ? unnamed && !college : unnamed || college)) initialGroups.set(0, 1);
	}
	// "my initials" would otherwise lose "my" as an everyday word.
	const lookup = Number(negative.test(at(0)));
	if(pair.test(at(lookup)) && initialsCue.test(at(lookup + 1))) initialGroups.set(lookup, 1);
	else if(tokens.length === lookup + 2 && initialsCue.test(at(lookup)) && pair.test(at(lookup + 1))) initialGroups.set(lookup + 1, 1);
	const first = tokens.some((t, i) => t.lower === "first" && /^names?$/.test(at(i + 1)));
	const last = tokens.some((t, i) => t.lower === "last" && /^names?$/.test(at(i + 1)));
	let mode: NameMode = first === last ? "full_name" : first ? "first_name" : "last_name";
	let negate = false;
	let lastExcluded = false;
	let explicitName = false;
	// Names open a search. Later, an unknown word needs a name's capital letter,
	// a list of names, or a cue such as "named". Otherwise it's just a word.
	const startsName = (index: number) => {
		if(tokens[index].raw[0] !== tokens[index].lower[0] || at(index - 1) === "is") return true;
		if(names.at(-1) === index - 1 || joiner.test(at(index - 1)) && names.at(-1) === index - 2) return true;
		// "JD initials or ana"
		if(joiner.test(at(index - 1)) && marks.at(-1)?.field === "initials"
			&& marks.at(-1)!.end === tokens[index - (initialsCue.test(at(index - 2)) ? 3 : 2)]?.end) return true;
		const earlier = tokens.slice(0, index).filter(t => !command.test(t.lower));
		return earlier.length < 2 && !earlier.some(t => group.test(t.lower) || ignored.test(t.lower));
	};
	// Whether the words beside a possible college or major leave no name for it to belong to.
	const recognized = (index: number, step: number) => {
		const word = at(joiner.test(at(index)) ? index + step : index);
		return !word || filler.test(word) || negative.test(word) || ignored.test(word) || classes.has(word.replace(/s$/, "")) || /^'?\d/.test(word)
			|| months.has(word) || dateCue.test(word) || majorSuffix.test(word) || colleges.has(word) || !!exactMajor(word);
	};
	const standsAlone = (index: number, size: number) => {
		const word = at(index);
		if(word === "phil" || /^(?:who|that)$/.test(at(index - 1))) return false;
		// "find murray" and "franklin studying history" describe a person.
		if(mayBeName.test(word) && (index > 0 ? tokens.slice(0, index).every(t => command.test(t.lower))
			: /^(?:in|from|at|with|who|is|studying|studies|majoring|born)$/.test(at(1)))) return false;
		if(names.at(-1) === index - 1 || joiner.test(at(index - 1)) && names.at(-1) === index - 2) return false;
		return (marks.at(-1)?.end === tokens[index - 1]?.end || recognized(index - 1, -1)) && recognized(index + size, 1);
	};
	// "TJ Smith" and "J.D. Vance" are names, not initials and a last name.
	const leadsName = (index: number) => {
		const next = tokens[index + 1];
		return !!next && !comma(index + 1) && next.lower.length > 2 && localityWord.test(next.raw) && !initialsCue.test(at(index - 1))
			&& !initialsCue.test(next.lower) && !joiner.test(next.lower) && !recognized(index + 1, 1) && !states.has(next.lower);
	};
	const history = tokens.map((t, i) => {
		const between = input.slice(t.end, tokens[i + 1]?.start);
		return t.raw + (dotted.test(t.raw) && between.startsWith(".") ? "." : "") + (/[,;]/.test(between) ? "," : "");
	});
	for(let i = 0; i < tokens.length;) {
		const word = at(i);
		const before = at(i - 1) === "the" ? at(i - 2) : at(i - 1);
		const next = at(i + 1);
		// "not Ana, Bob and Sam" excludes every item of the same type.
		const excludes = (field: SearchField) => negate
			|| (lastExcluded && (at(i - 1) === "and" || comma(i)) && tags.at(-1)?.field === field);
		if(ignored.test(word) || (word === "non" && next === "binary")) {
			negate = false;
			if(word === "non") history[i++] = "";
			history[i++] = "";
			continue;
		}
		if(initialGroups.has(i) && !(dotted.test(tokens[i].raw) && leadsName(i))) {
			const length = initialGroups.get(i)!;
			lastExcluded = excludes("initials");
			if(lastExcluded) {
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
		if(yaleEmail.test(word)) {
			const tag: SearchTag = { field: "email", value: word };
			if(negate) tag.excluded = true;
			tags.push(tag);
			marks.push({ ...tag, start: tokens[i].start, end: tokens[i].end });
			lastExcluded = negate;
			negate = false;
			explicitName = false;
			i++;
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
		if(word === "other" && next === "than") { negate = true; explicitName = false; i += 2; continue; }
		if(word === "but") {
			// "everyone but Ana" excludes; "cs majors but in BK" only adds a filter.
			const quantified = everyone.test(before) || (before === "else" && everyone.test(at(i - 2)));
			negate = quantified || (tokens.slice(0, i).some(t => everyone.test(t.lower))
				&& !["also", "only", "in", "at", "from", "with", "who", "are"].includes(next));
			if(negate) explicitName = false;
			i++;
			continue;
		}
		if(citySuffix.test(word) && next === "of") { i += 2; continue; }
		if(/^(?:known|referred)$/.test(word) && ["as", "to"].includes(next)) { i++; continue; }
		if(nameCue.test(word) || word === "as" && ["known", "to"].includes(before) || word === "by" && before === "goes") {
			explicitName = true;
			i++;
			continue;
		}
		if(["in", "from", "at", "with", "studying", "majoring", "born", "class"].includes(word)) explicitName = false;
		const literalName = (explicitName && !filler.test(word) && !majorCue.test(next) && !/^'?\d+$/.test(word))
			|| next === "name" || (["first", "last"].includes(next) && at(i + 2) === "name");
		if(literalName && excludes("name") && !filler.test(word)) {
			let end = i;
			while(at(end + 1) && !filler.test(at(end + 1)) && !ignored.test(at(end + 1)) && !negative.test(at(end + 1)) && !comma(end + 1)) end++;
			const value = tokens.slice(i, end + 1).map(t => t.raw).join(" ");
			tags.push({ field: "name", value, excluded: true });
			marks.push({ field: "name", value, excluded: true, start: tokens[i].start, end: tokens[end].end });
			lastExcluded = true;
			negate = false;
			i = end + 1;
			continue;
		}
		if(literalName && !filler.test(word)) { lastExcluded = false; names.push(i++); continue; }
		let tag: SearchTag | undefined;
		let size = Math.min(7, tokens.length - i);
		const soft = softMajorAt(i);
		const range = birthdayRange(tokens.slice(i, i + 9).map((t, j) => (j ? comma(i + j) ? ", " : " " : "") + t.lower).join(""));
		const place = range ?? placeAt(i);
		if(place) ({ tag, size } = place);
		for(; !tag && size > 0; size--) {
			// "studying english lit" is one phrase, not English and a name.
			if(soft && size > 1 && size === soft.size && !exactMajor(text(i, i + size))) {
				tag = { field: "major", value: soft.value };
				respellMajor(i, soft);
				break;
			}
			const raw = tokens.slice(i, i + size).map(t => t.raw).join(" ");
			const phrase = normalize(raw).replace(/’/g, "'");
			const after = at(i + size);
			const standalone = size === tokens.length;
			const qualifier = after === "home" ? at(i + size + 1) : after;
			const context = standalone || ["hometown", "country", "state"].includes(qualifier) || negate || ["in", "at", "from", "or", "and", "college", "outside"].includes(before);
			const collegeContext = context || (i > 0 && !!after && colleges.has(phrase) && phrase.length > 2) || after === "college" || after === "students" || classes.has(after.replace(/s$/, "")) || !!exactMajor(after);
			const majorContext = studies(i) || majorSuffix.test(after) || listsMajors(i + size);
			const exact = exactMajor(raw);
			const alone = size === 1 && standsAlone(i, size);
			// Without a cue, fix one letter of the colleges that no last name resembles. "Hooper" isn't Hopper.
			const near = alone && !exact && i > 0 && !tokens.slice(0, i).every(t => command.test(t.lower))
				&& ["berkeley", "silliman", "saybrook", "trumbull"].some(name => distance(phrase, name, 1) <= 1);
			const college = resolve(colleges, phrase, collegeContext || near);
			const certainCollege = surelyCollege.test(phrase) || alone && phrase.length > 2;
			const certainMajor = surelyMajor.test(phrase) || alone;
			// "cs and math" is both subjects, "cs & math" the joint major.
			const major = exact && /\sand\s/i.test(raw) && isJointMajor(exact) ? undefined : exact;
			const classYear = classes.get(phrase.replace(/s$/, ""));
			// "April Lee" and "Theresa May" are people. "April birthdays" and "in April" are dates.
			const personal = /^(?:april|may|june|august|jan|jun)$/.test(phrase) && !hasDateCue && !context
				&& (i > 0 && names.at(-1) === i - 1
					|| !comma(i + size) && !recognized(i + size, 1) && !states.has(after) && !parseLocation(after).address_country);
			const month = personal ? undefined : months.get(phrase);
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
			} else if(/^(?:my )?(?:(?:course ?table )?friends(?: (?:on|from|in) course ?table)?|course ?table)$/.test(phrase)) {
				tag = { field: "friends", value: "true" };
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
			} else if(/^(?:20\d{2}|'\d{2})$/.test(phrase) || (/^\d{2}$/.test(raw) && (i > 0 || tokens.length > 1 && recognized(1, 1)))) {
				tag = { field: "year", value: "20" + raw.slice(-2) };
			} else if(classYear) {
				tag = { field: "year", value: String(classYear) };
			} else if(college && (collegeContext || certainCollege || size > 1 || /^[A-Z]{2}$/.test(raw))
				&& !(before === "from" && US_STATES[raw.toUpperCase()])) {
				tag = { field: "college", value: college.value };
				respell(i, size, college.name);
			} else if(major && (majorContext || context || certainMajor || size > 1 || classes.has(after.replace(/s$/, ""))
				|| ["students", "in", "from"].includes(after) || raw === raw.toUpperCase())) {
				tag = { field: "major", value: major };
			} else if(/^[a-z]{2,}\d{1,4}$/i.test(raw)) {
				tag = { field: "netid", value: phrase };
			} else if(/^\d{8}$/.test(raw)) {
				tag = { field: "upi", value: raw };
			} else if(context && (!filler.test(phrase) || before === "from")) {
				const state = states.get(phrase) || (["from", "in"].includes(before) && Object.hasOwn(US_STATES, raw.toUpperCase()) ? raw.toUpperCase() : null);
				const country = parseLocation(raw).address_country;
				if(state) tag = { field: "address_state", value: state };
				else if(typeof country === "string" && !/\d/.test(raw)) tag = { field: "address_country", value: country };
			}
			if(tag) break;
		}
		if(!tag && soft) {
			size = soft.size;
			tag = { field: "major", value: soft.value };
			respellMajor(i, soft);
		}
		const origin = tag ? undefined : originAt(i);
		if(origin) {
			({ tag, size } = origin);
			if(origin.name) respell(i, size, origin.name);
		}
		if(tag) {
			negate = excludes(tag.field);
			if(!negate || tag.field !== "suggested" && tag.field !== "friends") {
				if(negate) tag.excluded = true;
				tags.push(tag);
				marks.push({ ...tag, start: tokens[i].start, end: tokens[i + size - 1].end });
			}
			lastExcluded = negate;
			negate = false;
			i += size;
		} else {
			if(!filler.test(word)) {
				const { raw, start, end } = tokens[i];
				const field = /^[A-Z]{2}$/.test(raw) && !leadsName(i) ? "initials" : "name";
				const previous = marks.at(-1);
				if(excludes(field)) {
					tags.push({ field, value: raw, excluded: true });
					marks.push({ field, value: raw, excluded: true, start, end });
					lastExcluded = true;
					negate = false;
				} else if(field === "name" && lastExcluded && previous?.field === "name" && !input.slice(previous.end, start).trim()) {
					// The rest of an excluded full name.
					previous.end = end;
					previous.value = tags[tags.length - 1].value = input.slice(previous.start, end);
				} else {
					lastExcluded = false;
					if(field === "initials") marks.push({ field, value: raw, start, end });
					else if(startsName(i)) names.push(i);
				}
			}
			i++;
		}
	}
	for(const index of names) {
		const { raw, start, end } = tokens[index];
		const field = "name";
		const previous = marks.at(-1);
		if(previous?.field === field && !previous.excluded && !input.slice(previous.end, start).replace(".", "").trim()) {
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
	if(marks.some(m => m.field === "initials") && !marks.some(m => m.field === "name" && !m.excluded)) mode = "initials";
	const terms = marks.filter(m => (m.field === "initials" || m.field === "name") && !m.excluded);
	const alternatives = !(first && last);
	const tooMany = terms.length > 10 || tags.filter(t => t.field === "name" || t.field === "initials").length > 10;
	const issue = tooMany ? "Search up to 10 names or initials at once." : null;
	// "Ana with the initials AR" is one person. "Ana or JD", or letters that can't be Ana's, are two searches.
	const named = terms.filter(m => m.field === "name");
	const lettered = terms.filter(m => m.field === "initials");
	const together = named.length > 0 && lettered.length > 0 && (named.length === 1 || !alternatives)
		&& !terms.some((term, i) => i > 0 && /,|&|\b(?:or|and)\b/i.test(input.slice(terms[i - 1].end, term.start)))
		&& lettered.every(({ value }) => {
			const letters = value.toLowerCase().replace(/[\s.]/g, "");
			return named.some(name => name.value.toLowerCase().split(/[\s-]+/).some(word => letters.includes(word[0])));
		});
	const separate = !together && terms.length > 1 && (alternatives || lettered.length > 0);
	if(!issue) for(const { field, value } of separate ? terms : together ? lettered : []) tags.push({ field, value });
	const query = issue || separate ? "" : (together ? named : terms).map(m => m.value).join(" ");
	return { text: query, tags, mode, marks, issue, fixes, history: history.filter(Boolean).join(" ") };
}

// Rewrite a submitted search with its typos fixed, and remember each fix.
// The result must still mean the same search, or the text stays as typed.
export function fixTypos(input: string) {
	const parsed = naturalSearch(input);
	if(parsed.issue || !parsed.fixes.length) return input;
	const fixes = [...parsed.fixes].sort((a, b) => b.start - a.start);
	const fixed = fixes.reduce((text, { start, end, typed, word }) =>
		text.slice(0, start) + matchCase(typed, word) + text.slice(end), input);
	const meaning = ({ tags, text, mode }: ReturnType<typeof naturalSearch>) => JSON.stringify([tags, text, mode]);
	if(meaning(naturalSearch(fixed)) !== meaning(parsed)) return input;
	for(const { typed, word } of fixes) rememberRespelling(typed, word);
	return fixed;
}

// Card taps replace just the selected category and any personal name.
// Rebuild with explicit cues so an ambiguous value still resolves on replay.
export function promptForCard(prompt: string, selected: SearchTag) {
	const keep = naturalSearch(prompt).tags.filter(tag => tag.field !== selected.field &&
		!(locations.includes(selected.field) && locations.includes(tag.field)) &&
		!["netid", "upi", "email", "name", "initials"].includes(tag.field));
	return [...keep, selected].map(tag => filterPhrase(tag.field, tag.value, tag.excluded)).join(" ");
}

function filterPhrase(field: SearchField, value: string, excluded = false) {
	const prefix = excluded ? "not " : "";
	switch(field) {
	case "major": return prefix + value + " majors";
	case "college": return prefix + "in " + value;
	case "name": return prefix + "named " + value;
	case "initials": return prefix + "initials " + value;
	case "city": return prefix + "from " + value + " city";
	case "city_state":
	case "address_state":
	case "address_country": return prefix + "from " + value;
	case "year": return prefix + "class of " + value;
	case "birth_date": {
		if(value.includes("..")) {
			const dates = value.split("..").map(date => date.split("-").map(Number));
			return prefix + "birthdays between " + dates.map(([month, day]) => monthNames[month - 1] + " " + day).join(" and ");
		}
		const [month, day] = value.split("-");
		return prefix + monthNames[Number(month) - 1] + (day ? " " + day : "") + " birthdays";
	}
	case "has_yalemoji": return excluded ? "without a YaleMoji" : "with a YaleMoji";
	case "friends": return "my CourseTable friends";
	case "suggested": return "people I might know";
	case "is_saved": return prefix + "saved contacts";
	default: return prefix + value;
	}
}

export function addTags(filters: Record<string, string[]>, tags: SearchTag[]) {
	const next = { ...filters };
	for(const { field, value, excluded } of tags) {
		const key = excluded ? "exclude_" + field : field;
		const values = field === "major" ? majorsFor(value) : [value];
		next[key] = Array.from(new Set([...(next[key] ?? []), ...values]));
		// Subjects overlap, so "math majors not cs" keeps both lists: exclusions win.
		if(field === "major") continue;
		const opposite = excluded ? field : "exclude_" + field;
		if(next[opposite]) next[opposite] = next[opposite].filter(item => item !== value);
	}
	return next;
}

// A filter can have a type before or after its value. Preserve the user's
// spelling and keep all offsets in the original, editable prompt.
const qualifiers: Partial<Record<SearchField, string>> = {
	college: "(?:residential )?college", major: "majors?|majoring|studying|study|studies|concentrators?",
	name: "(?:(?:first|last) )?names?|named|called", initials: "init|initials?|intials?",
	address_country: "(?:home )?country", address_state: "(?:home )?state", city_state: "hometown", city: "hometown",
	email: "e-?mails?", year: "class of|class|year", birth_date: "birthdays?|bdays?|born(?: on| in)?",
};
const negationPrefix = new RegExp("\\b(" + negative.source.slice(1, -1) + "|but|other than)(?:\\s+for)?\\s+$", "i");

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
		const prefix = cue && left.match(new RegExp("\\b(?:" + cue + ")" + (field === "major" ? "(?:\\s+in)?" : "") + "\\s+$", "i"))?.[0];
		const suffix = cue && right.match(new RegExp("^\\s+(?:" + cue + ")\\b", "i"))?.[0];
		let from = start - (prefix?.length ?? 0);
		let to = end + (suffix?.length ?? 0);
		const college = field === "college" && input.slice(start, end).match(/\s+college$/i)?.[0];
		const valueEnd = college ? end - college.length : end;
		const attribute = ["has_yalemoji", "is_saved", "suggested", "friends"].includes(field);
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

export function committedPhrases(input: string) {
	return phrases(input, naturalSearch(input).marks);
}

// Follow an edit without parsing it. Filters the edit touches become plain text
// until the next evaluation, and the ones after it move along.
export function carryPhrases(marks: Phrase[], before: string, after: string) {
	const shared = Math.min(before.length, after.length);
	let head = 0;
	while(head < shared && before[head] === after[head]) head++;
	let tail = 0;
	while(tail < shared - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
	const end = before.length - tail;
	const shift = after.length - before.length;
	const joins = (character?: string) => !!character && /[^\s,;:!?()<>“”"]/.test(character);
	return marks.flatMap((mark): Phrase[] => {
		if(mark.to <= head) return mark.to === head && joins(after[head]) ? [] : [mark];
		if(mark.from < end || (mark.from === end && joins(after[end + shift - 1]))) return [];
		return [{ ...mark, start: mark.start + shift, end: mark.end + shift, from: mark.from + shift, to: mark.to + shift,
			valueStart: mark.valueStart + shift, valueEnd: mark.valueEnd + shift }];
	});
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
