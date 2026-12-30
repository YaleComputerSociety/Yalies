import { MAJOR_ABBREVIATIONS } from "./cardLabels";
import { distance } from "./editDistance";
import { wasRespelled } from "./typos";

// The subjects each major belongs to besides its own name. A search for any
// subject finds the major. Majors not listed only match themselves.
export const MAJOR_SUBJECTS: Readonly<Record<string, readonly string[]>> = {
	"American Studies (Int.)": ["American Studies"],
	"Applied Mathematics": ["Mathematics"],
	"Applied Physics": ["Physics"],
	"Archaeological Studies": ["Anthropology"],
	"Astrophysics": ["Astronomy", "Physics"],
	"Chemistry (Int.)": ["Chemistry"],
	"Classical Civilization": ["Classics"],
	"Computer Science & Econ": ["Computer Science", "Economics"],
	"Computer Science & Mathematics": ["Computer Science", "Mathematics"],
	"Computer Science & Psychology": ["Computer Science", "Psychology"],
	"Computing and the Arts": ["Computer Science", "Art"],
	"Computing & Linguistics": ["Computer Science", "Linguistics"],
	"East Asian Languages & Lits": ["East Asian Studies", "Literature"],
	"Comparative Literature": ["Literature"],
	"Ecology & Evolutionary Biology": ["Biology"],
	"Economics & Mathematics": ["Economics", "Mathematics"],
	"Elec Engineering & Comp Sci": ["Electrical Engineering", "Computer Science"],
	"Engineering Science-Chemical": ["Chemical Engineering"],
	"Engineering Science-Electrical": ["Electrical Engineering"],
	"Engineering Science-Mechanical": ["Mechanical Engineering"],
	"Engineering Sci-Environmental": ["Environmental Engineering"],
	"English": ["Literature"],
	"Ethics,Politics & Economics": ["Philosophy", "Political Science", "Economics"],
	"Film and Media Studies (Int.)": ["Film and Media Studies"],
	"History of Art": ["Art"],
	"History Science, Medicine & PH": ["History"],
	"Mathematics (Int.)": ["Mathematics"],
	"Mathematics & Philosophy": ["Mathematics", "Philosophy"],
	"Mathematics & Physics": ["Mathematics", "Physics"],
	"Molecular Biophysics & Biochem": ["Biology", "Chemistry"],
	"Molecular,Cellular,DevBio(Int)": ["Molecular,Cellular,Dev Biology", "Biology"],
	"Molecular,Cellular,Dev Biology": ["Biology"],
	"Music (Int.)": ["Music"],
	"Physics & Geosciences": ["Physics", "Earth and Planetary Sciences"],
	"Physics (Int.)": ["Physics"],
	"Physics & Philosophy": ["Physics", "Philosophy"],
	"Political Science (Int.)": ["Political Science"],
	"Sociology (Int.)": ["Sociology"],
	"Spanish (Int.)": ["Spanish"],
	"TheaterDancePerformanceStudies": ["Theater & Performance Studies"],
};

// Broader groups of subjects. They may overlap and include one another.
export const MAJOR_CATEGORIES: Readonly<Record<string, readonly string[]>> = {
	"Engineering": ["Biomedical Engineering", "Chemical Engineering", "Electrical Engineering",
		"Environmental Engineering", "Mechanical Engineering"],
	"Tech": ["Computer Science", "Electrical Engineering", "Statistics and Data Science"],
	"Life Sciences": ["Biology", "Neuroscience", "Biomedical Engineering"],
	"Sciences": ["Physics", "Chemistry", "Biology", "Astronomy", "Earth and Planetary Sciences", "Neuroscience"],
	"STEM": ["Sciences", "Engineering", "Tech", "Mathematics"],
	"Environment": ["Environmental Studies", "Environmental Engineering", "Ecology & Evolutionary Biology",
		"Earth and Planetary Sciences"],
	"Social Sciences": ["Anthropology", "Cognitive Science", "Economics", "Ethnicity, Race & Migration", "Global Affairs",
		"Linguistics", "Political Science", "Psychology", "Sociology", "Urban Studies"],
	"Arts": ["Art", "Architecture", "Film and Media Studies", "Music", "Theater & Performance Studies"],
	"Languages": ["Classics", "East Asian Languages & Lits", "French", "German Studies", "Italian Studies",
		"Near Eastern Languages & Civs", "Russ, E Eur & Eurasian Studies", "Spanish"],
	"Area Studies": ["African American Studies", "American Studies", "East Asian Studies", "German Studies", "Italian Studies",
		"Latin American Studies", "Near Eastern Languages & Civs", "Russ, E Eur & Eurasian Studies"],
	"Humanities": ["Humanities", "Languages", "Area Studies", "Literature", "History", "History of Art", "Philosophy",
		"Religious Studies", "Ethnicity, Race & Migration", "Film and Media Studies", "Women'sGender&SexualityStudies"],
};

// Other ways people write a subject, besides its name and card abbreviation.
const ALIASES: Readonly<Record<string, string>> = {
	"African American Studies": "african american, afam, af am, black studies",
	"Anthropology": "anth",
	"Applied Mathematics": "amth",
	"Applied Physics": "aphy",
	"Archaeological Studies": "archaeology, archeology",
	"Architecture": "arch",
	"Astronomy": "astro",
	"Biology": "bio, biological sciences",
	"Biomedical Engineering": "biomed, biomedical, bioengineering, biomedical engineer",
	"Chemical Engineering": "chem e, chem eng",
	"Classics": "classical studies",
	"Cognitive Science": "cogsci",
	"Computer Science": "cs, cpsc, compsci, computing, computers, coding, programming",
	"Computer Science & Econ": "computer science & economics, csec",
	"Computing and the Arts": "cs & art, cs & arts",
	"Computing & Linguistics": "cs & linguistics",
	"Earth and Planetary Sciences": "eps, earth science, geology, geosciences, planetary science",
	"East Asian Languages & Lits": "east asian languages, ealc",
	"Ecology & Evolutionary Biology": "ecology, evolutionary biology",
	"Elec Engineering & Comp Sci": "ee & cs, electrical engineering & computer science",
	"Electrical Engineering": "electrical, elec eng, electrical engineer",
	"Engineering": "engineers, engineer, engr, engineering science",
	"Environment": "env, environmental, environmental science, sustainability",
	"Environmental Engineering": "enve",
	"Environmental Studies": "evst",
	"Ethics,Politics & Economics": "epe, ethics",
	"Ethnicity, Race & Migration": "erm, ethnic studies",
	"Film and Media Studies": "film studies, media studies",
	"German Studies": "german",
	"Global Affairs": "international relations, international affairs",
	"History of Art": "art history",
	"History Science, Medicine & PH": "history of science, history of medicine, history of science medicine & public health, public health",
	"Italian Studies": "italian",
	"Life Sciences": "life science",
	"Languages": "language",
	"Literature": "lit, english lit, english literature",
	"Mathematics": "maths",
	"Mechanical Engineering": "mechanical, mech e, mech eng, mechanical engineer",
	"Molecular Biophysics & Biochem": "mbb, biochemistry, biochem, biophysics, molecular biophysics & biochemistry",
	"Molecular,Cellular,Dev Biology": "molecular biology, cell biology, developmental biology, molecular cellular & developmental biology",
	"Near Eastern Languages & Civs": "near eastern studies, middle eastern studies, nelc",
	"Neuroscience": "neurosci",
	"Political Science": "polisci, politics, government, gov",
	"Religious Studies": "religion",
	"Russ, E Eur & Eurasian Studies": "russian, russian studies, slavic studies",
	"Sciences": "science, hard science, hard sciences, natural science, natural sciences, physical sciences",
	"Social Sciences": "social science, soc sci",
	"Sociology": "soc",
	"Statistics and Data Science": "stats, statistics, data science, sds",
	"Tech": "technology",
	"Arts": "fine arts, creative arts, performing arts",
	"Theater & Performance Studies": "theater, theatre, drama, dance, performance studies, theater studies, theater dance & performance studies",
	"Undeclared": "undecided",
	"Urban Studies": "urban",
	"Women'sGender&SexualityStudies": "women's studies, gender studies, womens studies, women's gender & sexuality studies",
};

// Match the search box's tokens: commas and parentheses separate words.
function normalize(text: string) {
	return text.toLowerCase().replace(/’/g, "'").replace(/[\s,()]+/g, " ").replace(/\.(?= |$)/g, "")
		.replace(/\s*[&+]\s*| and /g, " & ").trim();
}

const names = Object.keys(MAJOR_ABBREVIATIONS);
const aliases = new Map<string, string>();
function name(alias: string, topic: string) {
	const key = normalize(alias);
	if(key !== "?" && !aliases.has(key)) aliases.set(key, topic);
}
// Categories go first, so "humanities majors" finds every humanities major.
for(const topic of [...Object.keys(MAJOR_CATEGORIES), ...names, ...Object.values(MAJOR_SUBJECTS).flat()]) name(topic, topic);
for(const major of names) name(MAJOR_ABBREVIATIONS[major], major);
for(const [topic, others] of Object.entries(ALIASES)) for(const alias of others.split(", ")) name(alias, topic);

const members = new Map<string, string[]>();
function expand(topic: string): string[] {
	const known = members.get(topic);
	if(known) return known;
	const found = new Set(names.filter(major => major === topic || MAJOR_SUBJECTS[major]?.includes(topic)));
	for(const part of MAJOR_CATEGORIES[topic] ?? []) {
		if(part !== topic) for(const major of expand(part)) found.add(major);
	}
	const list = names.filter(major => found.has(major));
	members.set(topic, list);
	return list;
}

export function exactMajor(phrase: string) {
	return aliases.get(normalize(phrase));
}

// Names and aliases long enough to recognize through a typo.
export const SUBJECT_NAMES = Array.from(aliases).filter(([alias]) => alias.length >= 6);

export function isJointMajor(major: string) {
	return major.includes(" & ") && MAJOR_SUBJECTS[major]?.length === 2 && MAJOR_SUBJECTS[major].every(subject => names.includes(subject));
}

const words = (phrase: string) => normalize(phrase).replace(/'/g, "").split(/[\s&-]+/)
	.filter(word => word && !/^(?:of|the|in|and)$/.test(word));
const vocabulary = Array.from(aliases, ([alias, topic]) => ({ topic, terms: words(alias) }));

// 0 for the start of a word, 1 for a typo, 2 for skipped letters as in "cmptr".
function wordMatch(query: string, word: string): number {
	if(word.startsWith(query)) return 0;
	if(query.length < 4 || query[0] !== word[0] || wasRespelled(query, word)) return 3;
	const limit = query.length >= 8 ? 2 : 1;
	if(distance(query, word, limit) <= limit) return 1;
	let index = 0;
	for(const letter of word) if(letter === query[index]) index++;
	return index === query.length ? 2 : 3;
}

// Short unfamiliar words ahead of a major are more likely a name, as in "Matt cs majors".
export function isSubjectWord(word: string) {
	return word.length >= 6 || !!exactMajor(word)
		|| word.length >= 4 && vocabulary.some(({ terms }) => terms.some(term => term.startsWith(word.toLowerCase())));
}

type Respelling = Map<string, string>;

// Each subject that fits the phrase best, with the typos fixed to reach it.
function softTopics(phrase: string) {
	const query = words(phrase);
	let topics = new Map<string, Respelling>();
	if(!query.length || query.some(word => word.length < 2)) return topics;
	let best = 6;
	for(const { topic, terms } of vocabulary) {
		if(terms.length < query.length) continue;
		const unused = [...terms];
		const fixes: Respelling = new Map();
		let worst = 0;
		for(const word of query) {
			const scores = unused.map(term => wordMatch(word, term));
			const score = Math.min(...scores);
			worst = Math.max(worst, score);
			const [term] = unused.splice(scores.indexOf(score), 1);
			if(score) fixes.set(word, term);
		}
		// Prefer names the phrase covers completely.
		const rank = worst * 2 + Number(unused.length > 0);
		if(rank < best) { best = rank; topics = new Map(); }
		if(rank === best && best < 6 && !topics.has(topic)) topics.set(topic, fixes);
	}
	return topics;
}

// Several subjects can fit equally well: "eng" is English and engineering.
// Then the typed phrase stands for all of them.
export function softMajor(phrase: string): { value: string; fixes: Respelling } | undefined {
	const topics = softTopics(phrase);
	if(!topics.size) return;
	const found = Array.from(topics.keys());
	const all = new Set(found.flatMap(expand));
	const one = found.find(topic => expand(topic).length === all.size);
	if(one) return { value: one, fixes: topics.get(one)! };
	const fixes: Respelling = new Map(Array.from(topics.get(found[0])!).filter(([word, term]) =>
		found.every(topic => topics.get(topic)!.get(word) === term)));
	return { value: normalize(phrase).split(" ").map(word => fixes.get(word) ?? word).join(" "), fixes };
}

// A long name with a small typo needs no cue: "cogntive science".
export function nearSubject(phrase: string, alone: boolean) {
	const lower = phrase.toLowerCase();
	const count = lower.split(" ").length;
	if(count === 1 ? !alone || lower.length < 8 : lower.length < 12) return;
	let best = count === 1 ? 2 : 3;
	let match: { value: string; name: string } | undefined;
	for(const [name, value] of SUBJECT_NAMES) {
		if(name.split(" ").length !== count || wasRespelled(lower, name)) continue;
		const score = distance(lower, name, best - 1);
		if(score < best) { best = score; match = { value, name }; }
	}
	return best ? match : undefined;
}

export function majorsFor(value: string): string[] {
	const topic = exactMajor(value);
	const found = new Set((topic ? [topic] : Array.from(softTopics(value).keys())).flatMap(expand));
	return found.size ? names.filter(major => found.has(major)) : [value];
}
