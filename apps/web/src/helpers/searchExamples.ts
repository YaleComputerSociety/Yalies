import { formatHometown, US_STATES, type Person } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES, formatCardMajor } from "./cardLabels";
import { majorsFor } from "./majorTopics";
import { hometownTag, naturalSearch, type NameMode, type SearchField } from "./naturalSearch";

type Parsed = ReturnType<typeof naturalSearch>;
type Fact = { words: string; found: (parsed: Parsed) => boolean };

// Each {word} is a fact about the viewer. A template is used only when all are known.
// The box takes one from each group in turn, so every kind of search comes up often.
const groups = [
	["{full}", "{initials} {yy}", "{initials} initials", "People named {named}", "{named} in {code}", "{named} from {town}"],
	["People from {town}", "People from {city}", "{classmates} from {town}", "{major} majors from {town}", "{college} students from {home}", "People from {home}"],
	["{major} majors in {code}", "{major} majors", "{major} {yy}", "{major} {classmates}", "{major} majors not in {otherCode}",
		"People majoring in {major} with a birthday in {month}"],
	["{month} birthdays", "{birthday} birthdays", "Birthdays between {week}", "{month} birthdays in {code}", "People in {college} born between {week}"],
	["{college} {classmates}", "People in {college}", "{code} {classmates} from {home}", "{classmates} majoring in {major} from {home}"],
];
// Always in the mix, to show that filters can be negated and that YaleMojis are searchable.
const general = ["People not in Franklin", "People with a Yalemoji"];

function factsAbout(person: Person, now: Date) {
	const facts: Record<string, Fact> = {};
	const tag = (name: string, words: string | undefined | false, field: SearchField, matches: (value: string) => boolean, excluded = false) => {
		if(words) facts[name] = { words, found: ({ tags }) => tags.some(t => t.field === field && !!t.excluded === excluded && matches(t.value)) };
	};
	const name = (key: string, words: string | undefined, mode: NameMode) => {
		if(words) facts[key] = { words, found: parsed => parsed.mode === mode && parsed.text === words };
	};
	const first = (person.preferred_name || person.first_name)?.trim();
	const last = person.last_name?.trim();
	name("named", first, "full_name");
	if(first && last) name("full", first + " " + last, "full_name");
	if(first && last) name("initials", (first[0] + last[0]).toUpperCase(), "initials");

	const { college, major, year, birth_month: month, birth_day: day } = person;
	const collegeName = college && COLLEGE_SHORT_NAMES[college];
	tag("college", collegeName, "college", value => value === college);
	const code = college && COLLEGE_ABBREVIATIONS[college];
	tag("code", code, "college", value => value === college);
	tag("otherCode", code, "college", value => value === college, true);
	if(major && major !== "Undeclared") {
		tag("major", formatCardMajor(major), "major", value => Array.from(majorsFor(value)).includes(major));
	}
	const classmates = year && ["seniors", "juniors", "sophomores", "freshmen"]
		.find(word => naturalSearch(word, now).tags.some(t => t.field === "year" && t.value === String(year)));
	tag("classmates", classmates || (year ? `class of ${year}` : undefined), "year", value => value === String(year));

	tag("yy", year ? "'" + String(year).slice(-2) : undefined, "year", value => value === String(year));

	const { address_state: state, address_country: country } = person;
	const hometown = formatHometown(person);
	// City searches outside the United States work, but aren't reliable enough to suggest.
	const town = state && hometown.includes(",") ? hometown.split(",")[0].trim() : undefined;
	tag("town", town, "city", value => value.toLowerCase() === town?.toLowerCase());
	const city = hometownTag(hometown, state, country);
	if(city?.field === "city_state") tag("city", city.value, "city_state", value => value === city.value);
	if(state && US_STATES[state]) tag("home", US_STATES[state], "address_state", value => value === state);
	else if(country) tag("home", /^United |^(?:Netherlands|Philippines|Bahamas)$/.test(country) ? "the " + country : country, "address_country", value => value === country);

	if(month) {
		const monthName = new Date(2000, month - 1).toLocaleDateString("en-US", { month: "long" });
		tag("month", monthName, "birth_date", value => value === String(month));
		if(day) {
			tag("birthday", `${monthName} ${day}`, "birth_date", value => value === `${month}-${day}`);
			const [from, to] = [-3, 3].map(days => new Date(2000, month - 1, day + days));
			const words = [from, to].map(date => date.toLocaleDateString("en-US", { month: "short", day: "numeric" })).join(" and ");
			const range = [from, to].map(date => `${date.getMonth() + 1}-${date.getDate()}`).join("..");
			tag("week", words, "birth_date", value => value === range);
		}
	}
	return facts;
}

function shuffle<T>(items: T[]) {
	for(let i = items.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[items[i], items[j]] = [items[j], items[i]];
	}
	return items;
}

// Searches about the viewer, in a random order. Each one is parsed first, so a
// name or place the search would misread is never suggested.
export function searchExamples(person: Person, maxLength = Infinity, now = new Date()) {
	const facts = factsAbout(person, now);
	const personal = groups.map(templates => templates.flatMap(template => {
		const used = Array.from(template.matchAll(/\{(\w+)\}/g), match => facts[match[1]]);
		if(used.some(fact => !fact)) return [];
		const text = template.replace(/\{(\w+)\}/g, (_, key: string) => facts[key].words)
			.replace(/^[a-z]/, letter => letter.toUpperCase());
		if(text.length > maxLength) return [];
		const parsed = naturalSearch(text, now);
		const filters = parsed.tags.length + Number(!!parsed.text);
		return !parsed.issue && !parsed.fixes.length && filters === used.length && used.every(fact => fact.found(parsed)) ? [text] : [];
	}));
	if(!personal.some(examples => examples.length)) return [];
	const queues = shuffle([...personal, general.filter(text => text.length <= maxLength)].map(shuffle));
	const longest = Math.max(...queues.map(queue => queue.length));
	return Array.from({ length: longest }, (_, i) => queues.flatMap(queue => queue.slice(i, i + 1))).flat();
}
