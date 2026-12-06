import { US_STATES, type Person } from "yalies-shared";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES, MAJOR_ABBREVIATIONS } from "./cardLabels";

export const QUIZ_FIELDS = [
	{ key: "name", label: "Name" },
	{ key: "picture", label: "Picture" },
	{ key: "college", label: "College" },
	{ key: "year", label: "Year" },
	{ key: "birthday", label: "Birthday" },
	{ key: "major", label: "Major" },
	{ key: "state", label: "State" },
	{ key: "country", label: "Country" },
	{ key: "title", label: "Title" },
] as const;
export type QuizField = typeof QUIZ_FIELDS[number]["key"];
export const DEFAULT_QUIZ_FIELDS: QuizField[] = ["picture", "college", "year", "birthday", "major"];
export function clueValue(p: Person, field: QuizField): string {
	switch(field) {
	case "name": return personName(p);
	case "picture": return p.image?.trim() || "";
	case "year": return p.year ? String(p.year) : "";
	case "birthday": return p.birth_month && p.birth_day && p.birth_month >= 1 && p.birth_month <= 12 && p.birth_day >= 1 && p.birth_day <= new Date(2000, p.birth_month, 0).getDate()
		? new Date(2000, p.birth_month - 1, p.birth_day).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "";
	case "state": return p.address_state?.trim() || "";
	case "country": return p.address_country?.trim() || "";
	default: return p[field]?.trim() || "";
	}
}
export type Question = { person: Person; accepted: Person[]; choices: string[] };
export const personName = (p: Person) => `${p.preferred_name?.trim() || p.first_name} ${p.last_name}`.trim();
export const normalizeAnswer = (s: string) => s.normalize("NFD").replace(new RegExp("\\p{M}", "gu"), "").toLowerCase().replace(new RegExp("[^\\p{L}\\p{N}]", "gu"), "");
export function acceptsAnswer(people: Person[], answer: string) {
	const value = normalizeAnswer(answer);
	return !!value && people.some(p => [personName(p), `${p.first_name} ${p.last_name}`].some(name => normalizeAnswer(name) === value));
}
export function shuffle<T>(items: T[]): T[] {
	const result = [...items];
	for(let i = result.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[result[i], result[j]] = [result[j], result[i]];
	}
	return result;
}
export function eligiblePeople(people: Person[], fields: QuizField[]) {
	const seen = new Set<string>();
	return people.filter(p => {
		const key = p.netid || String(p.upi || `${p.first_name} ${p.last_name}`);
		if(seen.has(key) || !p.first_name || !p.last_name) return false;
		seen.add(key);
		return fields.some(field => !!clueValue(p, field));
	});
}
export function makeQuestions(people: Person[], fields: QuizField[], count: number): Question[] {
	const pool = eligiblePeople(people, fields);
	return shuffle(pool).slice(0, count).map(person => {
		const accepted = pool.filter(p => fields.every(field => clueValue(p, field) === clueValue(person, field)));
		const seen = new Set<string>();
		const distractors = shuffle(pool).map(personName).filter(name => {
			const key = normalizeAnswer(name);
			if(acceptsAnswer(accepted, name) || seen.has(key)) return false;
			seen.add(key);
			return true;
		}).slice(0, 3);
		return { person, accepted, choices: shuffle([personName(person), ...distractors]) };
	});
}

export const targetKey = (person: Person) => person.netid || String(person.upi || `${person.first_name} ${person.last_name}`);
export const adaptiveFormat = (streak: number = 0): "mcq" | "frq" => streak >= 2 ? "frq" : "mcq";
export function updateAdaptiveStreak(streaks: Record<string, number>, person: Person, correct: boolean) {
	const key = targetKey(person);
	return { ...streaks, [key]: correct ? Math.min(2, (streaks[key] || 0) + 1) : 0 };
}

export type FieldState = "excluded" | "given" | "quizzed";
export type FieldStates = Partial<Record<QuizField, FieldState>>;
export function cycleField(states: FieldStates, field: QuizField, multiple: boolean): FieldStates {
	const next: FieldState = states[field] === "given" ? "quizzed" : states[field] === "quizzed" ? "excluded" : "given";
	const result = { ...states };
	if(next === "quizzed" && !multiple) {
		for(const item of QUIZ_FIELDS) if(result[item.key] === "quizzed") result[item.key] = "excluded";
	}
	return { ...result, [field]: next };
}
export type StageQuestion = Question & { target: QuizField; visible: QuizField[]; stage: number; stages: number };
const COLLEGE_EXTRA_ALIASES: Record<string, string[]> = {
	"Morse College": ["MO"], "Trumbull College": ["TR"],
	"Pauli Murray College": ["PM"], "Silliman College": ["SI"],
};
const MAJOR_EXTRA_ALIASES: Record<string, string[]> = {
	"Computer Science": ["CS"], "Economics": ["Econ"],
	"Statistics and Data Science": ["SDS", "S&DS", "Stats and Data Science"],
	"Applied Mathematics": ["Applied Math", "AM"],
};
const COUNTRY_GROUPS = [
	["United States", "United States of America", "US", "USA"],
	["United Kingdom", "UK"], ["United Arab Emirates", "UAE"],
	["South Korea", "Republic of Korea", "ROK"],
];
const aliasKey = (value: string) => normalizeAnswer(value.replace(/&/g, "and"));
function matchesAliases(expected: string, answer: string, groups: string[][]) {
	const key = aliasKey(expected);
	const group = groups.find(values => values.some(value => aliasKey(value) === key));
	return (group || [expected]).some(value => aliasKey(value) === aliasKey(answer));
}
export function acceptsFieldAnswer(people: Person[], field: QuizField, answer: string) {
	if(field === "name") return acceptsAnswer(people, answer);
	if(field === "picture") return people.some(p => clueValue(p, field) === answer);
	const value = normalizeAnswer(answer);
	return !!value && people.some(p => {
		const expected = clueValue(p, field);
		if(!expected) return false;
		if(field === "birthday") {
			const cleaned = answer.toLowerCase().trim().replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/[.,]/g, "");
			const numeric = cleaned.match(/^(\d{1,2})\s*[\/-]\s*(\d{1,2})$/);
			if(numeric) return Number(numeric[1]) === p.birth_month && Number(numeric[2]) === p.birth_day;
			const forward = cleaned.match(/^([a-z]+)\s*(\d{1,2})$/);
			const reverse = cleaned.match(/^(\d{1,2})\s*([a-z]+)$/);
			const monthText = forward?.[1] || reverse?.[2];
			const day = forward?.[2] || reverse?.[1];
			const date = new Date(2000, (p.birth_month || 1) - 1, 1);
			const months = [date.toLocaleDateString("en-US", { month: "long" }), date.toLocaleDateString("en-US", { month: "short" }), ...(p.birth_month === 9 ? ["Sept"] : [])];
			return Number(day) === p.birth_day && months.some(month => month.toLowerCase() === monthText);
		}
		if(field === "college") {
			const groups = Object.entries(COLLEGE_ABBREVIATIONS).map(([name, code]) => [name, name.replace(/ College$/i, ""), code, COLLEGE_SHORT_NAMES[name], ...(COLLEGE_EXTRA_ALIASES[name] || [])]);
			return matchesAliases(expected, answer, groups) || (!!p.college_code && normalizeAnswer(p.college_code) === value);
		}
		if(field === "year") return /^['’]?\d{2}$/.test(answer.trim()) ? Number(answer.trim().slice(-2)) === Number(p.year) % 100 : value === expected;
		if(field === "major") return matchesAliases(expected, answer, Object.entries(MAJOR_ABBREVIATIONS).map(([name, abbreviation]) => [name, abbreviation, ...(MAJOR_EXTRA_ALIASES[name] || [])]));
		if(field === "state") return matchesAliases(expected, answer, Object.entries(US_STATES).map(([code, name]) => [name, code]));
		if(field === "country") return matchesAliases(expected, answer, COUNTRY_GROUPS);
		return normalizeAnswer(expected) === value;
	});
}
export function makeStages(people: Person[], states: FieldStates): StageQuestion[] {
	const given = QUIZ_FIELDS.filter(f => states[f.key] === "given").map(f => f.key);
	const targets = QUIZ_FIELDS.filter(f => states[f.key] === "quizzed").map(f => f.key);
	if(!given.length || !targets.length) return [];
	const pool = eligiblePeople(people, given).filter(p => targets.every(f => !!clueValue(p, f)));
	return shuffle(pool).flatMap(person => {
		const ordered = shuffle(targets);
		return ordered.map((target, index) => {
			const visible = [...given, ...ordered.slice(0, index)];
			const accepted = pool.filter(p => visible.every(f => clueValue(p, f) === clueValue(person, f)));
			const seen = new Set<string>();
			const distractors = shuffle(pool).map(p => clueValue(p, target)).filter(value => {
				const key = target === "picture" ? value : normalizeAnswer(value);
				if(!value || seen.has(key) || acceptsFieldAnswer(accepted, target, value)) return false;
				seen.add(key); return true;
			}).slice(0, 3);
			return { person, target, visible, accepted, stage: index + 1, stages: ordered.length, choices: shuffle([clueValue(person, target), ...distractors]) };
		});
	});
}
