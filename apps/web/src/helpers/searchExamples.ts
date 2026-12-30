import { formatHometown, US_STATES, type Person } from "yalies-shared";
import { COLLEGE_SHORT_NAMES, formatCardMajor } from "./cardLabels";
import { majorsFor } from "./majorTopics";
import { hometownTag, naturalSearch, type NameMode, type SearchField } from "./naturalSearch";

// Always in the mix, to show that filters can be negated and that YaleMojis are searchable.
const general = ["People not in Franklin", "People with a Yalemoji"];

type Parsed = ReturnType<typeof naturalSearch>;
type Fact = { words: string; found: (parsed: Parsed) => boolean };

// Each {word} is a fact about the viewer. A template is used only when all are known.
const templates = [
	"People named {named}",
	"People with the first name {first}",
	"People with the last name {last}",
	"People with the initials {initials}",
	"People in {college}",
	"People from {city}",
	"People from {home}",
	"People majoring in {major}",
	"{month} birthdays",
	"{birthday} birthdays",
	"Birthdays between {week}",
	"{classmates} in {college}",
	"{major} majors in {college}",
	"{major} majors from {home}",
	"{major} majors not in {otherCollege}",
	"{classmates} from {city}",
	"{college} students from {home}",
	"People named {named} in {college}",
	"People named {named} from {home}",
	"People with the initials {initials} in {college}",
	"People with the last name {last} from {home}",
	"People with the last name {last} in {college}",
	"People with the last name {last} majoring in {major}",
	"People in {college} with a birthday in {month}",
	"People in {college} born between {week}",
	"People from {home} with a birthday in {month}",
	"People majoring in {major} with a birthday in {month}",
	"{classmates} majoring in {major} from {home}",
	"{major} majors in {college} from {home}",
	"{classmates} in {college} with {month} birthdays",
];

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
	name("first", first, "first_name");
	name("last", last, "last_name");
	if(first && last) name("initials", (first[0] + last[0]).toUpperCase(), "initials");

	const { college, major, year, birth_month: month, birth_day: day } = person;
	const collegeName = college && COLLEGE_SHORT_NAMES[college];
	tag("college", collegeName, "college", value => value === college);
	tag("otherCollege", collegeName, "college", value => value === college, true);
	if(major && major !== "Undeclared") {
		// Some official names are long or run together, such as "Molecular,Cellular,Dev Biology".
		tag("major", /^[A-Za-z &]{1,24}$/.test(major) ? major : formatCardMajor(major), "major", value => Array.from(majorsFor(value)).includes(major));
	}
	const classmates = year && ["Seniors", "Juniors", "Sophomores", "Freshmen"]
		.find(word => naturalSearch(word, now).tags.some(t => t.field === "year" && t.value === String(year)));
	tag("classmates", classmates || (year ? `Class of ${year}` : undefined), "year", value => value === String(year));

	const { address_state: state, address_country: country } = person;
	const city = hometownTag(formatHometown(person), state, country);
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

// Searches about the viewer, in a random order. Each one is parsed first, so a
// name or place the search would misread is never suggested.
export function searchExamples(person: Person, maxLength = Infinity, now = new Date()) {
	const facts = factsAbout(person, now);
	const examples = templates.flatMap(template => {
		const used = Array.from(template.matchAll(/\{(\w+)\}/g), match => facts[match[1]]);
		if(used.some(fact => !fact)) return [];
		const text = template.replace(/\{(\w+)\}/g, (_, key: string) => facts[key].words);
		if(text.length > maxLength) return [];
		const parsed = naturalSearch(text, now);
		const filters = parsed.tags.length + Number(!!parsed.text);
		return !parsed.issue && !parsed.fixes.length && filters === used.length && used.every(fact => fact.found(parsed)) ? [text] : [];
	});
	if(examples.length) examples.push(...general.filter(text => text.length <= maxLength));
	for(let i = examples.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[examples[i], examples[j]] = [examples[j], examples[i]];
	}
	return examples;
}
