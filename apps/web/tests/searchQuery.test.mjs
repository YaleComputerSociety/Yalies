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

const { naturalSearch, promptForCard, addTags, acceptPrediction, prediction, editAnnotation, committedPhrases, replacePhrase } = loadHelper("naturalSearch", {
	"./cardLabels": loadHelper("cardLabels"),
	"yalies-shared": loadHelper("../../../../packages/shared/location"),
});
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
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), expected, input);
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
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), filters, input);
		assert.ok(result.marks.every((mark, i) => mark.start >= (result.marks[i-1]?.end ?? 0) && mark.end <= input.length));
	}
});

test("card taps keep date and exclusion context but release the name", () => {
	const prompt = promptForCard("Alex studying CS without a YaleMoji no Mar", {field:"college", value:"Berkeley College"});
	const result = naturalSearch(prompt);
	assert.equal(result.text, "");
	assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), {
		major: ["Computer Science"], exclude_has_yalemoji: ["true"], exclude_birth_date: ["3"], college: ["Berkeley College"],
	});
});

test("abbreviations resolve by context and predictions preserve the submitted meaning", () => {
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
		["CS", "CS major", "major", "Computer Science"],
		["CS Majors in BK", "CS Majors in BK", "college", "Berkeley College"],
	]) {
		assert.equal(acceptPrediction(prompt), accepted, prompt);
		assert.equal(acceptPrediction(accepted), accepted, "idempotent " + prompt);
		const mark = naturalSearch(accepted).marks.at(-1);
		assert.equal(mark.field, field, prompt);
		assert.equal(mark.value, value, prompt);
	}
	assert.equal(prediction("td "), "college");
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
		assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), filters, prompt);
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

test("names and initials support alternatives but never mix", () => {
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
	for(const phrase of ["Alex or TD initials", "T.D. and Sam", "YF Alex", "yav name and JD initials"]) {
		assert.ok(naturalSearch(phrase).issue, phrase);
	}
});

test("a college separates name phrases without splitting full names", () => {
	const input = "alex chen berkeley bro";
	const result = naturalSearch(input);
	assert.equal(result.issue, null);
	assert.deepEqual(JSON.parse(JSON.stringify(addTags({}, result.tags))), {
		college: ["Berkeley College"], name: ["alex chen", "bro"],
	});
	assert.deepEqual(Array.from(result.marks, m => m.field), ["name", "college", "name"]);
	assert.deepEqual(naturalSearch(acceptPrediction(input)).tags, result.tags);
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

test("feedback waits for a boundary, but guesses stay live", () => {
	assert.equal(prediction("yavin"), "name");
	for(const word of ["p", "peo", "people", "td", "berkeley", "yavin", "cs"]) {
		assert.equal(committedPhrases(word, false).length, 0);
	}
	assert.equal(committedPhrases("td ", false)[0].field, "college");
	assert.equal(committedPhrases("td i", false)[0].field, "college");
	assert.equal(committedPhrases("td initials ", false)[0].field, "initials");
	assert.equal(committedPhrases("td initials", true)[0].field, "initials");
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
		const [mark] = committedPhrases(input, true);
		assert.equal(input.slice(mark.from, mark.to), whole, input);
		assert.equal(input.slice(mark.valueStart, mark.valueEnd), core, input);
	}
	const prompt = "people without cs major in BK";
	assert.equal(replacePhrase(prompt, committedPhrases(prompt, true)[0], "econ major"), "people econ major in BK");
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
