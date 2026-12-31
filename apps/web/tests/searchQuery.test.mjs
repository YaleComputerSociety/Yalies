import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function loadHelper(name, imports = {}) {
	const exports = {};
	const path = new URL(`../src/helpers/${name}.ts`, import.meta.url);
	const source = ts.transpileModule(readFileSync(path, "utf8"), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
	}).outputText;
	runInNewContext(source, { exports, require: id => imports[id] });
	return exports;
}

const { parseSearch } = loadHelper("searchQuery", { "./filterSelection": loadHelper("filterSelection") });

test("college and year shortcuts preserve name words on both sides", () => {
	for (const query of ["Alex BK Chen ’28", "Alex '28 Chen BK", "Alex Chen BK 28"]) {
		const result = parseSearch(query, "full_name", { school: ["Yale College"], exclude_major: ["History"] });
		assert.equal(result.queryActual, "Alex Chen", query);
		assert.equal(result.filterObject.college[0], "Berkeley College");
		assert.equal(result.filterObject.year[0], "2028");
		assert.equal(result.filterObject.school[0], "Yale College");
		assert.equal(result.excludedFilterObject.major[0], "History");
	}
});

test("only exact uppercase college codes after the first word act as filters", () => {
	assert.equal(parseSearch("BK", "full_name", {}).resolvedSearchMode, "initials");
	assert.equal(parseSearch("BK Chen", "full_name", {}).queryActual, "BK Chen");
	assert.equal(parseSearch("Alex bk Chen", "full_name", {}).queryActual, "Alex bk Chen");
	const result = parseSearch("Alex BK Chen", "full_name", {});
	assert.equal(result.queryActual, "Alex Chen");
	assert.equal(result.filterObject.college[0], "Berkeley College");
});

const cardLabels = loadHelper("cardLabels");
const editDistance = loadHelper("editDistance");
const typos = loadHelper("typos");
const majorTopics = loadHelper("majorTopics", { "./cardLabels": cardLabels, "./editDistance": editDistance, "./typos": typos });
const { majorsFor, MAJOR_SUBJECTS, MAJOR_CATEGORIES } = majorTopics;
const location = loadHelper("../../../../packages/shared/location");
const natural = loadHelper("naturalSearch", {
	"./cardLabels": cardLabels, "./editDistance": editDistance, "./majorTopics": majorTopics, "./typos": typos, "yalies-shared": location,
});
const { naturalSearch, promptForCard, addTags, carryPhrases, editAnnotation, committedPhrases, replacePhrase, fixTypos } = natural;
const { searchExamples } = loadHelper("searchExamples", {
	"./cardLabels": cardLabels, "./majorTopics": majorTopics, "./naturalSearch": natural, "yalies-shared": location,
});
// Expectations name subjects. A search sends every major in them.
const expandMajors = filters => Object.fromEntries(Object.entries(filters).map(([field, values]) =>
	[field, /major$/.test(field) ? Array.from(new Set(values.flatMap(value => Array.from(majorsFor(value))))) : values]));
test("natural queries resolve to real directory filters and retain name fragments", () => {
	for(const [input, name, expected] of [
		["CS Majors in BK", "", { major: ["Computer Science"], college: ["Berkeley College"] }],
		["alex studying computer science in berkeley college from New York ’29", "alex",
			{ major: ["Computer Science"], college: ["Berkeley College"], address_state: ["NY"], year: ["2029"] }],
		["Econ majors in TD from Canada", "", { major: ["Economics"], college: ["Timothy Dwight College"], address_country: ["Canada"] }],
		["Jordan Franklin", "Jordan Franklin", {}],
		["Alex Chen", "Alex Chen", {}],
		["find people named Alex Chen", "Alex Chen", {}],
		["cs sophomores in bk", "", { major: ["Computer Science"], year: ["2029"], college: ["Berkeley College"] }],
		["people from IN", "", { address_state: ["IN"] }],
		["students named Ana in JE class of 2028", "Ana", { college: ["Jonathan Edwards College"], year: ["2028"] }],
		["sophomores majoring in cognitive science", "", { year: ["2029"], major: ["Cognitive Science"] }],
	]) {
		const result = naturalSearch(input, new Date(2026, 11, 29));
		assert.equal(result.text, name, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(expected), input);
	}
});

test("composer uses the original ranges and drops unsupported attributes", () => {
	const phrase = "Girls in berekely";
	const parsed = naturalSearch(phrase);
	assert.equal(parsed.text, "");
	assert.equal(parsed.history, "in berekely");
	assert.equal(parsed.marks.length, 1);
	assert.equal(parsed.marks[0].value, "Berkeley College");
	assert.equal(phrase.slice(parsed.marks[0].start, parsed.marks[0].end), "berekely");
});

test("natural prompts, dates, negative scope and explicit names", () => {
	for(const [input, text, mode, filters] of [
		["People in Berkeley", "", "full_name", {college:["Berkeley College"]}],
		["People I might know", "", "full_name", {suggested:["true"]}],
		["People with a Yalemoji", "", "full_name", {has_yalemoji:["true"]}],
		["People not in Franklin", "", "full_name", {exclude_college:["Benjamin Franklin College"]}],
		["September birthdays", "", "full_name", {birth_date:["9"]}],
		["No Mar", "", "full_name", {exclude_birth_date:["3"]}],
		["No March birthdays in BK", "", "full_name", {exclude_birth_date:["3"],college:["Berkeley College"]}],
		["CS majors without a yalemoji", "", "full_name", {major:["Computer Science"],exclude_has_yalemoji:["true"]}],
		["named Franklin", "Franklin", "full_name", {}],
		["May first name", "May", "first_name", {}],
		["last name Chen in JE", "Chen", "last_name", {college:["Jonathan Edwards College"]}],
		["intials BK", "BK", "initials", {}],
		["A.L. initials", "A.L", "initials", {}],
		["people born Feb 29", "", "full_name", {birth_date:["2-29"]}],
		["people in BK or JE not from Michigan", "", "full_name",
			{college:["Berkeley College","Jonathan Edwards College"],exclude_address_state:["MI"]}],
		["girls", "", "full_name", {}],
		["No girls in Berkeley", "", "full_name", {college:["Berkeley College"]}],
		["girls in berkeley named alice", "alice", "full_name", {college:["Berkeley College"]}],
		["first name Alex last name Smith", "Alex Smith", "full_name", {}],
		["Students from the UK", "", "full_name", {address_country:["United Kingdom"]}],
		["initials JD in BK", "JD", "initials", {college:["Berkeley College"]}],
		["JD initials in Berkeley", "JD", "initials", {college:["Berkeley College"]}],
		["not in BK and JE", "", "full_name", {exclude_college:["Berkeley College","Jonathan Edwards College"]}],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, text, input);
		assert.equal(result.mode, mode, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
		assert.ok(result.marks.every((mark, i) => mark.start >= (result.marks[i-1]?.end ?? 0) && mark.end <= input.length));
	}
});

test("card taps keep date and exclusion context but release the name", () => {
	const prompt = promptForCard("Alex studying CS without a YaleMoji no Mar", {field:"college", value:"Berkeley College"});
	const result = naturalSearch(prompt);
	assert.equal(result.text, "");
	assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors({
		major: ["Computer Science"], exclude_has_yalemoji: ["true"], exclude_birth_date: ["3"], college: ["Berkeley College"],
	}));
});

test("abbreviations resolve by context, with or without the type spelled out", () => {
	for(const [prompt, accepted, field, value] of [
		["td", "td college", "college", "Timothy Dwight College"],
		["td ", "td college", "college", "Timothy Dwight College"],
		["td init", "td initials", "initials", "td"],
		["td initials", "td initials", "initials", "td"],
		["T.D.", "T.D.", "initials", "T.D"],
		["MI", "MI initials", "initials", "MI"],
		["yav", "yav name", "name", "yav"],
		["Holland", "Holland home country", "address_country", "Netherlands"],
		["Holland name", "Holland name", "name", "Holland"],
		["Michigan", "Michigan home state", "address_state", "MI"],
		["holland mi", "holland mi hometown", "city_state", "Holland, MI"],
		["grand rapids Michigan", "grand rapids Michigan hometown", "city_state", "Grand Rapids, MI"],
		["New York, NY", "New York, NY hometown", "city_state", "New York, NY"],
		["CS", "CS initials", "initials", "CS"],
		["CS Majors in BK", "CS Majors in BK", "college", "Berkeley College"],
	]) {
		for(const text of [prompt, accepted]) {
			const mark = naturalSearch(text).marks.at(-1);
			assert.equal(mark.field, field, text);
			assert.equal(mark.value, value, text);
		}
	}
});

test("cities require a state and don't consume a separate name or filter", () => {
	for(const [prompt, name, filters] of [
		["from Holland", "", {address_country:["Netherlands"]}],
		["from Michigan", "", {address_state:["MI"]}],
		["from Holland, MI in TD", "", {city_state:["Holland, MI"],college:["Timothy Dwight College"]}],
		["Alex from Grand Rapids MI", "Alex", {city_state:["Grand Rapids, MI"]}],
		["not from new haven ct", "", {exclude_city_state:["New Haven, CT"]}],
		["kent county mi", "", {city_state:["Kent County, MI"]}],
		["people from Canada", "", {address_country:["Canada"]}],
		["not initials TD", "", {exclude_initials:["TD"]}],
		["not named Alex Chen", "", {exclude_name:["Alex Chen"]}],
	]) {
		const result = naturalSearch(prompt);
		assert.equal(result.text, name, prompt);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), prompt);
	}
});

test("editing a filter preserves the remaining constraints", () => {
	for(const [phrase, field, expected] of [
		["td college", "college", "Timothy Dwight College"],
		["CS majors in BK", "major", "Computer Science"],
		["holland mi hometown", "city_state", "Holland, MI"],
		["Holland home country", "address_country", "Netherlands"],
		["td initials", "initials", "td"],
		["yav name", "name", "yav"],
		["no Mar", "birth_date", "3"],
		["not in BK or JE", "college", "Berkeley College"],
		["People without a yalemoji", "has_yalemoji", "true"],
	]) {
		const original = naturalSearch(phrase).marks;
		const mark = original[0];
		const flip = naturalSearch(editAnnotation(phrase, mark, "invert")).marks;
		assert.equal(flip[0].field, field, phrase);
		assert.equal(flip[0].value, expected, phrase);
		assert.equal(!!flip[0].excluded, !mark.excluded, phrase);
		assert.deepEqual(flip.slice(1).map(m => m.value), original.slice(1).map(m => m.value));
		assert.deepEqual(naturalSearch(editAnnotation(phrase, mark, "remove")).marks.map(m => m.value), original.slice(1).map(m => m.value));
	}
});

test("names and initials support alternatives, alone or mixed", () => {
	for(const [prompt, field, values] of [
		["Alex Chen or Sam Lee", "name", ["Alex Chen", "Sam Lee"]],
		["Alex, Sam", "name", ["Alex", "Sam"]],
		["td or bk initials", "initials", ["td", "bk"]],
		["initials JD, YF in BK", "initials", ["JD", "YF"]],
		["T.D. or J.D.", "initials", ["T.D", "J.D"]],
		["YF JD", "initials", ["YF", "JD"]],
	]) {
		const parsed = naturalSearch(prompt);
		assert.equal(parsed.issue, null, prompt);
		assert.equal(parsed.text, "", prompt);
		assert.deepEqual(Array.from(addTags({}, parsed.tags)[field]), values, prompt);
		assert.deepEqual(naturalSearch(parsed.history).tags, parsed.tags, prompt);
	}
	for(const [prompt, name, initials] of [
		["Alex or TD initials", ["Alex"], ["TD"]], ["T.D. and Sam", ["Sam"], ["T.D"]], ["Alex, YF", ["Alex"], ["YF"]], ["ana JD", ["ana"], ["JD"]],
		["yav name and JD initials", ["yav"], ["JD"]], ["jd initials or ana", ["ana"], ["jd"]], ["Ana or JD or Bob Lee", ["Ana", "Bob Lee"], ["JD"]],
	]) {
		const parsed = naturalSearch(prompt);
		assert.deepEqual([parsed.issue, parsed.text, parsed.mode], [null, "", "full_name"], prompt);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, parsed.tags))), { name, initials }, prompt);
	}
	// Without "or", initials that fit the name describe the same person.
	for(const [prompt, text, mode] of [
		["ana with the initials AR", "ana", "full_name"], ["AR initials named ana", "ana", "full_name"], ["last name Chen initials AC", "Chen", "last_name"],
	]) {
		const parsed = naturalSearch(prompt);
		assert.deepEqual([parsed.text, parsed.mode, parsed.tags.length, parsed.tags[0].field], [text, mode, 1, "initials"], prompt);
	}
	for(const [prompt, text] of [["TJ Smith", "TJ Smith"], ["J.D. Vance", "J.D. Vance"], ["ana not AR initials", "ana"]]) {
		const parsed = naturalSearch(prompt);
		assert.deepEqual([parsed.text, parsed.mode], [text, "full_name"], prompt);
	}
	assert.ok(naturalSearch("ana, bob, cal, dan, eve, fay, gus, hal, ida, jon, kim").issue);
});

test("a college separates name phrases without splitting full names", () => {
	const input = "alex chen berkeley Bro";
	const result = naturalSearch(input);
	assert.equal(result.issue, null);
	assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), {
		college: ["Berkeley College"], name: ["alex chen", "Bro"],
	});
	assert.deepEqual(Array.from(result.marks, m => m.field), ["name", "college", "name"]);
});

test("near misses on people don't turn into a name filter", () => {
	for(const word of ["peopel", "peple", "peoplle", "pepole", "eople", "peopke"]) {
		const result = naturalSearch(word + " in Berkeley");
		assert.equal(result.text, "");
		assert.equal(result.marks.length, 1);
		assert.equal(result.marks[0].value, "Berkeley College");
		assert.equal(naturalSearch("named " + word).text, word);
		assert.equal(naturalSearch(word + " name").text, word);
	}
});

test("a Yale email finds that person, and never becomes a name", () => {
	for(const [input, filters] of [
		["Alex.Lee@yale.edu", { email: ["alex.lee@yale.edu"] }],
		["email alex.lee@yale.edu.", { email: ["alex.lee@yale.edu"] }],
		["mailto:alex.lee@aya.yale.edu", { email: ["alex.lee@aya.yale.edu"] }],
		["a.b@yale.edu, <sam@yale.edu>", { email: ["a.b@yale.edu", "sam@yale.edu"] }],
		["CS majors not alex.lee@yale.edu", { major: ["Computer Science"], exclude_email: ["alex.lee@yale.edu"] }],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.issue, null, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
	assert.ok(naturalSearch("alex@yale.edu.example.com").tags.every(tag => tag.field !== "email"));
	assert.equal(promptForCard("alex.lee@yale.edu", { field: "year", value: "2029" }), "class of 2029");
});

test("typing keeps untouched filters in place and releases the edited one", () => {
	const before = "CS majors in BK";
	const marks = committedPhrases(before);
	const carried = after => Array.from(carryPhrases(marks, before, after), m => after.slice(m.from, m.to) + "|" + after.slice(m.valueStart, m.valueEnd));
	assert.deepEqual(carried(before), ["CS majors|CS", "in BK|BK"]);
	assert.deepEqual(carried("CS majors in BK from Canada"), ["CS majors|CS", "in BK|BK"]);
	assert.deepEqual(carried("Alex CS majors in BK"), ["CS majors|CS", "in BK|BK"]);
	assert.deepEqual(carried("CS majors or not in BK"), ["CS majors|CS", "in BK|BK"]);
	assert.deepEqual(carried("CS majors in BKx"), ["CS majors|CS"]);
	assert.deepEqual(carried("xCS majors in BK"), ["in BK|BK"]);
	assert.deepEqual(carried("CS majors in B"), ["CS majors|CS"]);
	assert.deepEqual(carried(""), []);
	assert.equal(carryPhrases([], "", "td college").length, 0);
});

test("type and negation stay within a single decoration around the original value", () => {
	for(const [input, whole, core] of [
		["people without cs major", "without cs major", "cs"],
		["people with a yalemoji", "with a yalemoji", ""],
		["berkeley college", "berkeley college", "berkeley"],
		["people not in Berkeley", "not in Berkeley", "Berkeley"],
		["grand rapids mi hometown", "grand rapids mi hometown", "grand rapids mi"],
		["yavin name exclude", "yavin name exclude", "yavin"],
		["exclude name Yavin", "exclude name Yavin", "Yavin"],
		["no march birthdays", "no march birthdays", "march"],
	]) {
		const [mark] = committedPhrases(input);
		assert.equal(input.slice(mark.from, mark.to), whole, input);
		assert.equal(input.slice(mark.valueStart, mark.valueEnd), core, input);
	}
	const prompt = "people without cs major in BK";
	assert.equal(replacePhrase(prompt, committedPhrases(prompt)[0], "econ major"), "people econ major in BK");
});

test("inversion retains cue order, wording, case and other filters", () => {
	for(const [positive, negative] of [
		["name Yavin", "exclude name Yavin"],
		["yavin name", "yavin name exclude"],
		["people in Berkeley", "people not in Berkeley"],
		["cs major in BK", "cs major exclude in BK"],
		["td initials", "td initials exclude"],
		["berkeley college", "berkeley college exclude"],
		["holland mi hometown", "holland mi hometown exclude"],
	]) {
		const flip = input => editAnnotation(input, naturalSearch(input).marks[0], "invert");
		assert.equal(flip(positive), negative, positive);
		assert.equal(naturalSearch(negative).marks[0].excluded, true, negative);
		assert.equal(flip(negative), positive, negative);
	}
	for(const word of ["without", "no", "not", "except", "excluding", "minus"]) {
		const input = "people " + word + " cs major";
		assert.equal(editAnnotation(input, naturalSearch(input).marks[0], "invert"), "people cs major");
	}
});

test("neighboring exclusions keep independent scopes", () => {
	const input = "cs major exclude in BK";
	const both = editAnnotation(input, naturalSearch(input).marks[1], "invert");
	assert.equal(both, "cs major exclude not in BK");
	assert.ok(naturalSearch(both).marks.every(m => m.excluded));
	assert.equal(editAnnotation(both, naturalSearch(both).marks[1], "invert"), input);
	const avatar = "people without a yalemoji";
	assert.equal(editAnnotation(avatar, naturalSearch(avatar).marks[0], "invert"), "people with a yalemoji");
});

test("exclusions reach names, initials and everyone-but phrasing", () => {
	for(const [input, text, mode, filters] of [
		["not JD", "", "initials", {exclude_initials:["JD"]}],
		["not JD or AB", "", "initials", {exclude_initials:["JD","AB"]}],
		["not Ana in Berkeley", "", "full_name", {exclude_name:["Ana"],college:["Berkeley College"]}],
		["not Ana Silva in Berkeley", "", "full_name", {exclude_name:["Ana Silva"],college:["Berkeley College"]}],
		["not Ana, Bob and Sam", "", "full_name", {exclude_name:["Ana","Bob","Sam"]}],
		["not named Ana, Bob and Sam", "", "full_name", {exclude_name:["Ana","Bob","Sam"]}],
		["Ana but not Silva", "Ana", "full_name", {exclude_name:["Silva"]}],
		["everyone but Ana", "", "full_name", {exclude_name:["Ana"]}],
		["everybody but cs majors", "", "full_name", {exclude_major:["Computer Science"]}],
		["everyone but JD", "", "initials", {exclude_initials:["JD"]}],
		["everyone except for Ana or Bob", "", "full_name", {exclude_name:["Ana","Bob"]}],
		["everyone in BK but Ana", "", "full_name", {college:["Berkeley College"],exclude_name:["Ana"]}],
		["everyone other than seniors named Ana", "Ana", "full_name", {exclude_year:["2027"]}],
		["everyone except last name Chen", "", "last_name", {exclude_name:["Chen"]}],
		["cs majors but in BK", "", "full_name", {major:["Computer Science"],college:["Berkeley College"]}],
		["not in BK Ana or Bob", "", "full_name", {exclude_college:["Berkeley College"],name:["Ana","Bob"]}],
		["not interested in cs", "", "full_name", {exclude_major:["Computer Science"]}],
	]) {
		const result = naturalSearch(input, new Date(2026, 11, 29));
		assert.equal(result.issue, null, input);
		assert.equal(result.text, text, input);
		assert.equal(result.mode, mode, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
	const input = "everyone but Ana";
	const flipped = editAnnotation(input, naturalSearch(input).marks[0], "invert");
	assert.equal(flipped, "everyone Ana");
	assert.equal(naturalSearch(flipped).text, "Ana");
});

test("first and last name lists keep their mode, and majors share a trailing cue", () => {
	for(const [input, mode, filters] of [
		["first name Ana or Bob", "first_name", {name:["Ana","Bob"]}],
		["last name Morse or Chen in BK", "last_name", {name:["Morse","Chen"],college:["Berkeley College"]}],
		["last names Chen, Lee and May", "last_name", {name:["Chen","Lee","May"]}],
		["name Morse or JE", "full_name", {name:["Morse","JE"]}],
		["cs or econ majors in BK", "full_name", {major:["Computer Science","Economics"],college:["Berkeley College"]}],
		["cs, math or econ majors", "full_name", {major:["Computer Science","Mathematics","Economics"]}],
		["not cs or econ majors", "full_name", {exclude_major:["Computer Science","Economics"]}],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, "", input);
		assert.equal(result.mode, mode, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
});

test("subjects and categories find every major that includes them", () => {
	const names = Object.keys(cardLabels.MAJOR_ABBREVIATIONS);
	for(const [topic, included, left] of [
		["math", ["Mathematics", "Computer Science & Mathematics", "Applied Mathematics"], ["Computer Science"]],
		["biology", ["Molecular,Cellular,Dev Biology", "Ecology & Evolutionary Biology", "Molecular Biophysics & Biochem"], ["Neuroscience"]],
		["engineering", ["Mechanical Engineering", "Elec Engineering & Comp Sci", "Engineering Sci-Environmental"], ["Computer Science"]],
		["stem", ["Physics", "Computer Science", "Biomedical Engineering", "Mathematics"], ["Economics", "History"]],
		["social sciences", ["Economics", "Political Science (Int.)"], ["Physics"]],
	]) {
		for(const major of included) assert.ok(majorsFor(topic).includes(major), topic + ": " + major);
		for(const major of left) assert.ok(!majorsFor(topic).includes(major), topic + ": " + major);
	}
	for(const major of Object.keys(MAJOR_SUBJECTS)) assert.ok(names.includes(major), major);
	for(const topic of [...Object.values(MAJOR_SUBJECTS), ...Object.values(MAJOR_CATEGORIES)].flat()) {
		assert.ok(majorsFor(topic).every(major => names.includes(major)), topic);
	}
	// A tapped card finds its own major, whatever punctuation the name has.
	for(const major of names) {
		const filters = addTags({}, naturalSearch(promptForCard("", { field: "major", value: major })).tags);
		assert.deepEqual(Object.keys(filters), ["major"], major);
		assert.ok(filters.major.includes(major), major);
	}
});

test("a major cue allows shortened and misspelled subjects, and nothing else does", () => {
	for(const [input, text, filters] of [
		["com sci majors", "", {major:["Computer Science"]}],
		["studying com sci", "", {major:["Computer Science"]}],
		["people studying in cmptr sci", "", {major:["Computer Science"]}],
		["studying physcs or chem in BK", "", {major:["Physics","Chemistry"],college:["Berkeley College"]}],
		["com sci or econ majors", "", {major:["Computer Science","Economics"]}],
		["eng majors", "", {major:["eng"]}],
		["people studying engineering", "", {major:["Engineering"]}],
		["cs and math majors", "", {major:["Computer Science","Mathematics"]}],
		["cs+math majors", "", {major:["Computer Science & Mathematics"]}],
		["stem majors not cs", "", {major:["STEM"],exclude_major:["Computer Science"]}],
		["Phil studying history", "Phil", {major:["History"]}],
		["Anthony studying cs", "Anthony", {major:["Computer Science"]}],
		["cs majors Phil", "Phil", {major:["Computer Science"]}],
		["Dan or math majors", "Dan", {major:["Mathematics"]}],
		["cs majors in texas", "", {major:["Computer Science"],address_state:["TX"]}],
		["Ana com sci", "Ana com sci", {}],
		["Matt cs majors", "Matt", {major:["Computer Science"]}],
		["mech engineering majors", "", {major:["Mechanical Engineering"]}],
		["enviromental engineering majors", "", {major:["Environmental Engineering"]}],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, text, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
	assert.ok(majorsFor("eng").includes("English") && majorsFor("eng").includes("Mechanical Engineering"));
});

test("an unknown place after from or in is a city, and the closest known value otherwise", () => {
	for(const [input, text, filters] of [
		["someone from BK", "", {college:["Berkeley College"]}],
		["someone from CS", "", {major:["Computer Science"]}],
		["from dallas", "", {city:["Dallas"]}],
		["cs majors in dallas", "", {major:["Computer Science"],city:["Dallas"]}],
		["from dallas cs majors", "", {city:["Dallas"],major:["Computer Science"]}],
		["from Dallas, Houston or Austin in BK", "", {city:["Dallas","Houston","Austin"],college:["Berkeley College"]}],
		["not from Dallas or Houston", "", {exclude_city:["Dallas","Houston"]}],
		["people from grand rapids named Ana", "Ana", {city:["Grand Rapids"]}],
		["from Conneticut", "", {address_state:["CT"]}],
		["from Untied States", "", {address_country:["United States"]}],
		["from Portland", "", {city:["Portland"]}],
		["from Columbia", "", {city:["Columbia"]}],
		["from St. Louis", "", {city:["St Louis"]}],
		["from Virginia Beach", "", {city:["Virginia Beach"]}],
		["from Rhode Island", "", {address_state:["RI"]}],
		["from LA", "", {address_state:["LA"]}],
		["from La Jolla", "", {city:["La Jolla"]}],
		["from Berlin, Germany", "", {city:["Berlin"]}],
		["Holland city", "", {city:["Holland"]}],
		["from mexico city", "", {city:["Mexico City"]}],
		["from salt lake city seniors", "", {city:["Salt Lake"],year:["2027"]}],
		["the city of dallas", "", {city:["Dallas"]}],
		["from new york", "", {address_state:["NY"]}],
		["from new york city", "", {city_state:["New York, NY"]}],
		["from Texas Ana", "Ana", {address_state:["TX"]}],
		["Dallas", "Dallas", {}],
		["named Dallas city", "Dallas city", {}],
		["majoring in business", "", {}],
	]) {
		const result = naturalSearch(input, new Date(2026, 11, 29));
		assert.equal(result.text, text, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
	for(const input of ["from dallas", "from dallas or houston", "Holland city", "from mexico city"]) {
		const mark = naturalSearch(input).marks[0];
		const flip = naturalSearch(editAnnotation(input, mark, "invert")).marks[0];
		assert.equal(flip.value, mark.value, input);
		assert.equal(flip.excluded, true, input);
	}
});

test("business, pre-med and pre-law drop out without touching other filters", () => {
	for(const [input, text, filters] of [
		["business majors", "", {}], ["pre-med", "", {}], ["pre law students", "", {}],
		["cs or business majors", "", {major:["Computer Science"]}],
		["not business majors in BK", "", {college:["Berkeley College"]}],
		["everyone but the pre-meds in BK", "", {college:["Berkeley College"]}],
		["Ana business", "Ana", {}],
		["named Business", "Business", {}],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, text, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
});

test("SF and NYC mean one city in one state, and LA is Louisiana", () => {
	for(const [input, field, value] of [
		["from LA", "address_state", "LA"], ["from la", "address_state", "LA"], ["from los angeles", "city", "Los Angeles"], ["in SF", "city_state", "San Francisco, CA"],
		["from NYC", "city_state", "New York, NY"], ["NYC", "city_state", "New York, NY"],
		["from la jolla", "city", "La Jolla"], ["from LA state", "address_state", "LA"], ["LA", "initials", "LA"],
	]) {
		const [mark] = naturalSearch(input).marks;
		assert.equal(mark.field, field, input);
		assert.equal(mark.value, value, input);
	}
});

test("typos of trusted words are fixed once, and typing one again keeps it", () => {
	for(const [input, fixed] of [
		["Girls in berekely", "Girls in berkeley"],
		["Peopel in BK", "People in BK"],
		["cmptr sci majors", "computer sci majors"],
		["people studying cogntive science", "people studying cognitive science"],
		["people with a yalemogi", "people with a yalemoji"],
		["from Untied States", "from United States"],
		["septmeber birthdays", "september birthdays"],
		["psycology", "psychology"],
	]) {
		const before = naturalSearch(input);
		assert.equal(fixTypos(input), fixed);
		assert.deepEqual(naturalSearch(fixed).tags, before.tags, input);
		assert.equal(fixTypos(input), input, "again: " + input);
	}
	assert.equal(naturalSearch("in berekely").tags[0].value, "Berekely");
	// Shortened words aren't typos, and other words and names are never touched.
	for(const input of ["com sci majors", "eng majors", "kinda cs majors", "sorta", "paramount", "Jordon Franklyn", "Colleen", "Ana Mayor", "Marc Chin"]) {
		assert.equal(fixTypos(input), input);
	}
});

test("unknown words are names at the start or with a sign of a name, and ignored otherwise", () => {
	for(const [input, text, filters] of [
		["like", "like", {}],
		["ana silva in BK", "ana silva", {college:["Berkeley College"]}],
		["show me ana", "ana", {}],
		["who is ana", "ana", {}],
		["i am looking for ana silva", "ana silva", {}],
		["is there anyone named luke", "luke", {}],
		["BK ana", "ana", {college:["Berkeley College"]}],
		["people kinda studying cs", "", {major:["Computer Science"]}],
		["people studying like cs or econ majors", "", {major:["Computer Science","Economics"]}],
		["cs majors in BK paramount", "", {major:["Computer Science"],college:["Berkeley College"]}],
		["cs majors who enjoy hiking", "", {major:["Computer Science"]}],
		["not really studying cs", "", {exclude_major:["Computer Science"]}],
		["cs majors in BK Ana", "Ana", {major:["Computer Science"],college:["Berkeley College"]}],
		["cs majors in BK named like", "like", {major:["Computer Science"],college:["Berkeley College"]}],
		["cs majors in BK called by ana", "ana", {major:["Computer Science"],college:["Berkeley College"]}],
		["someone in BK whose name is ana", "ana", {college:["Berkeley College"]}],
		["someone in BK referred to as ana", "ana", {college:["Berkeley College"]}],
		["someone in BK who goes by ana", "ana", {college:["Berkeley College"]}],
		["everyone in BK but ana", "", {college:["Berkeley College"],exclude_name:["ana"]}],
		["ana or bob", "", {name:["ana","bob"]}],
		["ana, bob, sam", "", {name:["ana","bob","sam"]}],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, text, input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(filters), input);
	}
});

test("birthday ranges read as one inclusive filter", () => {
	for(const [input, value] of [
		["birthdays between jan 1 and jan 11", "1-1..1-11"], ["birthdays jan 1-11", "1-1..1-11"],
		["Jan 1 – Feb 3 birthdays", "1-1..2-3"], ["born between january 1st and 11th", "1-1..1-11"],
		["dec 20 to jan 5 birthdays", "12-20..1-5"], ["birthdays from 1/1-1/11", "1-1..1-11"],
		["jan-mar birthdays", "1-1..3-31"], ["birthdays from march to may", "3-1..5-31"],
		["birthdays between januray 1 and 11", "1-1..1-11"], ["jan 11-1", "1-1..1-11"], ["jan 1-1", "1-1"],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.text, "", input);
		assert.deepEqual(Array.from(result.tags, tag => [tag.field, tag.value]), [["birth_date", value]], input);
	}
	assert.deepEqual(Array.from(naturalSearch("jan 1 and jan 11 birthdays").tags, tag => tag.value), ["1-1", "1-11"]);
	assert.equal(naturalSearch("birthdays between feb 30 and mar 2").text, "");
	assert.equal(naturalSearch("people named Jan in BK").text, "Jan");
	const mixed = naturalSearch("from dallas not born between jan 1 and 11 in bk").tags;
	assert.deepEqual(Array.from(mixed, tag => [tag.value, !!tag.excluded]), [["Dallas", false], ["1-1..1-11", true], ["Berkeley College", false]]);
	for(const input of ["birthdays between jan 1 and jan 11 in bk", "dec 20 to jan 5 birthdays"]) {
		const [mark] = naturalSearch(input).marks;
		const inverted = naturalSearch(editAnnotation(input, mark, "invert")).marks[0];
		assert.deepEqual([inverted.value, inverted.excluded], [mark.value, true], input);
	}
	const card = promptForCard("jan 1-11 birthdays", { field: "college", value: "Berkeley College" });
	assert.equal(naturalSearch(card).tags[0].value, "1-1..1-11");
});

test("example searches use only what is known about the viewer", () => {
	const now = new Date(2026, 11, 29);
	const person = { first_name: "Alex", last_name: "Rivera", college: "Berkeley College", year: 2029, major: "Computer Science",
		address: "Dallas, TX", address_state: "TX", address_country: "United States", birth_month: 1, birth_day: 2 };
	const examples = Array.from(searchExamples(person, Infinity, now));
	for(const expected of ["Alex Rivera", "AR '29", "AR initials", "People named Alex", "Berkeley sophomores", "Sophomores from Dallas", "People from Dallas", "People from Dallas, TX",
		"Comp Sci majors in BK", "Comp Sci majors not in BK", "People majoring in Comp Sci with a birthday in January", "Birthdays between Dec 30 and Jan 5",
		"People not in Franklin", "People with a Yalemoji"]) assert.ok(examples.includes(expected), expected);
	assert.ok(!examples.some(text => /(?:first|last) name/.test(text)));
	// Every kind of search, including a hometown, comes up within the first round.
	for(let i = 0; i < 20; i++) {
		const round = Array.from(searchExamples(person, Infinity, now)).slice(0, 6);
		assert.ok(round.some(text => /from (?:Dallas|Texas)/.test(text)) && round.some(text => /^(?:Alex|AR|People named)/.test(text)), round.join(" | "));
	}
	assert.ok(Array.from(searchExamples(person, 30, now)).every(text => text.length <= 30));
	assert.ok(Array.from(searchExamples({ ...person, address: "London", address_state: null, address_country: "United Kingdom" }, Infinity, now))
		.includes("People from the United Kingdom"));
	assert.ok(!Array.from(searchExamples({ ...person, address: "Mumbai, India", address_state: null, address_country: "India" }, Infinity, now)).some(text => /Mumbai/.test(text)));
	// Missing facts leave no gaps, and an unusual name is never misread.
	assert.deepEqual(Array.from(searchExamples({}, Infinity, now)), []);
	for(const last_name of ["Berkeley", "Texas", "May", "De La Cruz", "Major", "O’Neil"]) {
		for(const text of searchExamples({ first_name: "Li", last_name }, Infinity, now)) {
			if(/Franklin|Yalemoji/.test(text)) continue;
			const { text: name, tags } = naturalSearch(text, now);
			assert.ok(["Li", "Li " + last_name, "L" + last_name[0]].includes(name) && !tags.length, text);
		}
	}
});

test("spelled-out colleges, their codes and majors apply without a cue, except beside a name", () => {
	const now = new Date(2026, 11, 29);
	const [BK, JE, TD, MY] = ["Berkeley College", "Jonathan Edwards College", "Timothy Dwight College", "Pauli Murray College"];
	for(const [input, name, expected] of [
		["first-years berkeley", "", { year: ["2030"], college: [BK] }], ["first-years berkley", "", { year: ["2030"], college: [BK] }],
		["frosh", "", { year: ["2030"] }], ["Frosh in berkeley", "", { year: ["2030"], college: [BK] }], ["cs frosh", "", { major: ["Computer Science"], year: ["2030"] }],
		["seniors je", "", { year: ["2027"], college: [JE] }], ["cs majors td", "", { major: ["Computer Science"], college: [TD] }],
		["ana berkeley", "ana", { college: [BK] }], ["ana td", "ana", { college: [TD] }], ["29 berkeley", "", { year: ["2029"], college: [BK] }],
		["seniors murray", "", { year: ["2027"], college: [MY] }], ["alex murray", "alex murray", {}], ["murray lee", "murray lee", {}],
		["find murray", "murray", {}], ["jordan franklin", "jordan franklin", {}], ["named hopper", "hopper", {}],
		["franklin studying history", "franklin", { major: ["History"] }], ["juniors hooper", "hooper", { year: ["2028"] }],
		["cs and econ in berkeley", "", { major: ["Computer Science", "Economics"], college: [BK] }],
		["econ and cs", "", { major: ["Economics", "Computer Science"] }], ["cs berkeley", "", { major: ["Computer Science"], college: [BK] }],
		["people cs", "", { major: ["Computer Science"] }], ["history berkeley", "", { major: ["History"], college: [BK] }],
		["econ bk 29", "", { major: ["Economics"], college: [BK], year: ["2029"] }], ["art lee", "art lee", {}], ["named cs", "cs", {}],
	]) {
		const result = naturalSearch(input, now);
		assert.equal(result.text, name, input);
		assert.notEqual(result.mode, "initials", input);
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expandMajors(expected), input);
	}
});

test("short lookups and an explicit cue search initials", () => {
	for(const [input, initials, tags] of [
		["cs", "cs", []], ["CS", "CS", []], ["cs 29", "cs", ["2029"]], ["cs '29", "cs", ["2029"]], ["cs bk 29", "cs", ["Berkeley College", "2029"]],
		["cs bk ’29", "cs", ["Berkeley College", "2029"]], ["jd bk 29", "jd", ["Berkeley College", "2029"]],
		["bf", "bf", []], ["BF", "BF", []], ["bf 29", "bf", ["2029"]], ["BF '29", "BF", ["2029"]], ["bf 2029", "bf", ["2029"]],
		["bk", "bk", []], ["yf", "yf", []], ["li 29", "li", ["2029"]], ["je initials", "je", []], ["my initials", "my", []], ["initials my", "my", []], ["my initials in berkeley", "my", ["Berkeley College"]],
	]) {
		const result = naturalSearch(input);
		assert.equal(result.mode, "initials", input);
		assert.equal(result.text, initials, input);
		assert.deepEqual(Array.from(result.tags, tag => tag.value), tags, input);
	}
	assert.equal(naturalSearch("people with my initials").text, "");
	// JE and TD go by those letters, "li" alone is a last name, and a cue always decides.
	for(const [input, name, college] of [["je 29", "", "Jonathan Edwards College"], ["td", "", "Timothy Dwight College"], ["li", "li"], ["bf name", "bf"],
		["bf college", "", "Benjamin Franklin College"], ["seniors bf", "", "Benjamin Franklin College"], ["in bf", "", "Benjamin Franklin College"]]) {
		const result = naturalSearch(input);
		assert.deepEqual([result.mode, result.text, result.tags.find(tag => tag.field === "college")?.value], ["full_name", name, college], input);
	}
	// "JE '29" would find the college, so it is never suggested as someone's initials.
	assert.ok(!Array.from(searchExamples({ first_name: "Jo", last_name: "Em", year: 2029 })).includes("JE '29"));
});

test("month names beside a name are part of it", () => {
	for(const [input, name, date] of [
		["april lee", "april lee"], ["April Lee 29", "April Lee"], ["theresa may", "theresa may"], ["june kim in berkeley", "june kim"],
		["april", "", "4"], ["april or june", "", "4"], ["april 5", "", "4-5"], ["april berkeley", "", "4"], ["cs april", "", "4"],
		["people born in april", "", "4"], ["ana april birthdays", "ana", "4"],
	]) {
		const { text, tags } = naturalSearch(input);
		assert.deepEqual([text, tags.find(tag => tag.field === "birth_date")?.value], [name, date], input);
	}
});

test("private CourseTable filter composes with ordinary directory filters", () => {
	for(const [input, field] of [["my CourseTable friends"], ["coursetable"], ["CourseTable"], ["course table"], ["my coursetable"], ["friends"],
		["course table friends"], ["friends on coursetable"], ["coursetable in Berkeley", "college"], ["my friends in Berkeley", "college"],
		["friends studying computer science", "major"], ["my friends graduating in 2029", "year"]]) {
		const parsed = natural.naturalSearch(input);
		assert.equal(parsed.text, "", input);
		assert.equal(parsed.tags.filter(t => t.field === "friends").length, 1, input);
		if(field) assert.ok(parsed.tags.some(t => t.field === field), input);
	}
});
