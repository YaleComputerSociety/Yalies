import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import ts from "typescript";
const cardLabels = {};
loadHelper("cardLabels", cardLabels);
const locations = {};
runInNewContext(ts.transpileModule(readFileSync(new URL("../../../packages/shared/location.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: locations });
const exports = {};
runInNewContext(ts.transpileModule(readFileSync(new URL("../src/helpers/quiz.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports, require: name => name === "yalies-shared" ? locations : cardLabels });
const { acceptsAnswer, eligiblePeople, makeQuestions } = exports;
const people = [
	{ netid: "a1", first_name: "José", preferred_name: "Jo", last_name: "O’Brien", image: "a.jpg", birth_month: 2, birth_day: 29 },
	{ netid: "b1", first_name: "Sam", last_name: "Lee", image: "b.jpg", birth_month: 2, birth_day: 29 },
	{ netid: "c1", first_name: "Alex", last_name: "Li", birth_month: 3, birth_day: 2 },
	{ netid: "d1", first_name: "Jamie", last_name: "Chen", image: "d.jpg" },
];
test("typed answers accept full preferred and given names with punctuation and accent normalization", () => {
	assert.ok(acceptsAnswer([people[0]], " Jose O'Brien "));
	assert.ok(acceptsAnswer([people[0]], "JO OBRIEN"));
	assert.equal(acceptsAnswer([people[0]], "Jo"), false);
	assert.equal(acceptsAnswer([people[0]], ""), false);
});
test("missing clues, duplicate people, and invalid birthdays are excluded", () => {
	assert.equal(eligiblePeople([...people, people[0]], ["name"]).length, 4);
	assert.equal(eligiblePeople(people, ["picture"]).length, 3);
	assert.equal(eligiblePeople([...people, { ...people[0], netid: "invalid", birth_day: 30 }], ["birthday"]).length, 3);
});
test("shared birthday answers are accepted and never appear as distractors", () => {
	const questions = makeQuestions(people, ["birthday"], 10);
	assert.equal(questions.length, 3);
	for(const q of questions) {
		assert.equal(q.choices.filter(c => acceptsAnswer(q.accepted, c)).length, 1);
		if(q.person.birth_month === 2) {
			assert.equal(q.accepted.length, 2);
			assert.ok(acceptsAnswer(q.accepted, "Sam Lee"));
		}
	}
});
test("questions sample without repeats, cap to available people, and leave the pool unchanged", () => {
	const before = JSON.stringify(people);
	const questions = makeQuestions(people, ["name"], 50);
	assert.equal(new Set(questions.map(q => q.person.netid)).size, 4);
	for(const q of questions) {
		assert.equal(new Set(q.choices).size, 4);
		assert.equal(q.choices.filter(c => acceptsAnswer(q.accepted, c)).length, 1);
	}
	assert.equal(JSON.stringify(people), before);
	assert.equal(makeQuestions([], ["name"], 10).length, 0);
});

const filterExports = {};
function loadHelper(name, exports, require) {
	runInNewContext(ts.transpileModule(readFileSync(new URL(`../src/helpers/${name}.ts`, import.meta.url), "utf8"), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
	}).outputText, { exports, require });
}
loadHelper("filterSelection", filterExports);
const searchExports = {};
loadHelper("searchQuery", searchExports, () => filterExports);
test("quiz shorthand selects college and year from the first token and preserves name searches", () => {
	for(const query of ["BK '29", "bk ’29", "2029 BK"]) {
		const parsed = searchExports.parseQuizSearch(query, "full_name", { school: ["Yale College"] });
		assert.equal(parsed.queryActual, "");
		assert.equal(parsed.filterObject.college[0], "Berkeley College");
		assert.equal(parsed.filterObject.year[0], "2029");
		assert.equal(parsed.selected.college[0], "Berkeley College");
	}
	const parsed = searchExports.parseQuizSearch("Sam BK '29", "full_name", { exclude_college: ["Berkeley College"], major: ["Music"] });
	assert.equal(parsed.queryActual, "Sam");
	assert.equal(parsed.filterObject.major[0], "Music");
	assert.equal(parsed.excludedFilterObject.college, undefined);
	assert.equal(searchExports.parseQuizSearch("abc12", "full_name", {}).filterObject.netid[0], "abc12");
});

test("applying a replacement search removes previous typed filters while preserving dropdown filters", () => {
	const first = searchExports.applyQuizSearch("BK '29", "full_name", { major: ["Music"] });
	assert.equal(first.filters.year[0], "2029");
	const next = searchExports.applyQuizSearch("BK", "full_name", first.filters, first.typedFields);
	assert.equal(next.filters.year, undefined);
	assert.equal(next.filters.college[0], "Berkeley College");
	assert.equal(next.filters.major[0], "Music");
	const cleared = searchExports.applyQuizSearch("", "full_name", next.filters, next.typedFields);
	assert.equal(cleared.filters.college, undefined);
	assert.equal(cleared.filters.major[0], "Music");
	const netid = searchExports.applyQuizSearch("abc12", "full_name", {});
	assert.equal(netid.filters.netid[0], "abc12");
	assert.equal(searchExports.applyQuizSearch("BK", "full_name", netid.filters, netid.typedFields).filters.netid, undefined);
});

test("adaptive progress promotes after two correct answers to the same target and resets on an error", () => {
	const { updateAdaptiveStreak, adaptiveFormat, targetKey } = exports;
	let streaks = {};
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "mcq");
	streaks = updateAdaptiveStreak(streaks, people[0], true);
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "mcq");
	streaks = updateAdaptiveStreak(streaks, people[1], true);
	streaks = updateAdaptiveStreak(streaks, people[0], true);
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "frq");
	assert.equal(adaptiveFormat(streaks[targetKey(people[1])]), "mcq");
	streaks = updateAdaptiveStreak(streaks, people[0], false);
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "mcq");
	streaks = updateAdaptiveStreak(streaks, people[0], true);
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "mcq");
	streaks = updateAdaptiveStreak(streaks, people[0], true);
	assert.equal(adaptiveFormat(streaks[targetKey(people[0])]), "frq");
});

test("selected clues combine to disambiguate people and omit unavailable-only targets", () => {
	const group = [
		{ ...people[0], college: "Berkeley College", year: 2029 },
		{ ...people[1], college: "Berkeley College", year: 2028 },
		{ ...people[2], college: "Berkeley College", year: 2029 },
	];
	for(const question of makeQuestions(group, ["college"], 3)) assert.equal(question.accepted.length, 3);
	const questions = makeQuestions(group, ["college", "year"], 3);
	for(const question of questions) assert.equal(question.accepted.length, question.person.year === 2029 ? 2 : 1);
	assert.equal(eligiblePeople(group, []).length, 0);
	assert.equal(eligiblePeople(group, ["state"]).length, 0);
	assert.equal(eligiblePeople(group, ["state", "college"]).length, 3);
	assert.equal(exports.clueValue({ ...people[0], year: 2029 }, "college"), "");
	assert.equal(exports.clueValue({ ...people[0], address_state: "Ohio" }, "state"), "Ohio");
});

test("three-state fields cycle and MCQ replaces the previous quiz target", () => {
	let states = { name: "quizzed" };
	states = exports.cycleField(states, "year", false);
	assert.equal(states.year, "given");
	states = exports.cycleField(states, "year", false);
	assert.equal(states.year, "quizzed");
	assert.equal(states.name, "excluded");
	states = exports.cycleField(states, "year", false);
	assert.equal(states.year, "excluded");
	assert.equal(exports.cycleField({ name: "quizzed", year: "given" }, "year", true).name, "quizzed");
});

test("multi-field stages reveal only prior targets and retain every field once per person", () => {
	const group = people.map((p, i) => ({ ...p, year: 2026 + i, image: `${i}.jpg` }));
	const stages = exports.makeStages(group, { name: "quizzed", picture: "given", year: "quizzed" });
	assert.equal(stages.length, group.length * 2);
	for(let i = 0; i < stages.length; i += 2) {
		const first = stages[i], second = stages[i + 1];
		assert.equal(first.person, second.person);
		assert.equal(first.stage, 1); assert.equal(second.stage, 2);
		assert.equal(first.visible.join(), "picture");
		assert.equal(first.visible.includes(first.target), false);
		assert.equal(first.visible.includes(second.target), false);
		assert.ok(second.visible.includes(first.target));
		assert.equal(second.visible.includes(second.target), false);
		assert.notEqual(first.target, second.target);
		for(const q of [first, second]) assert.ok(exports.acceptsFieldAnswer(q.accepted, q.target, exports.clueValue(q.person, q.target)));
	}
});

test("target values, missing target data, and ambiguous clues are handled", () => {
	const group = people.map((p, i) => ({ ...p, college: "Berkeley College", college_code: "BK", year: i === 0 ? undefined : 2029 }));
	const stages = exports.makeStages(group, { college: "given", year: "quizzed" });
	assert.equal(stages.length, 3);
	assert.ok(stages.every(q => q.choices.length === 1));
	assert.ok(exports.acceptsFieldAnswer(group, "college", "BK"));
	assert.ok(exports.acceptsFieldAnswer(group, "college", "Berkeley"));
	assert.ok(exports.acceptsFieldAnswer([people[0]], "birthday", "February 29"));
	assert.ok(exports.acceptsFieldAnswer([people[0]], "picture", "a.jpg"));
	assert.equal(exports.makeStages(group, { year: "quizzed" }).length, 0);
});

test("FRQ accepts case-insensitive birthday spellings, abbreviations, ordinals and numeric dates", () => {
	const person = { ...people[0], birth_month: 9, birth_day: 9 };
	for(const value of ["september 9", "sep. 9", "SEP 9", "Sept. 9th", "9 September", "09/09", "9-9", " september 09 "]) {
		assert.ok(exports.acceptsFieldAnswer([person], "birthday", value), value);
	}
	for(const value of ["Sep 19", "September", "9", "October 9", "September 9 2029"]) assert.equal(exports.acceptsFieldAnswer([person], "birthday", value), false, value);
	assert.equal(exports.acceptsFieldAnswer([{ ...person, birth_month: 1, birth_day: 12 }], "birthday", "11/2"), false);
});

test("college shorthands work without college_code and other fields accept established aliases", () => {
	const person = { ...people[0], college: "Berkeley College", year: 2029, major: "Computer Science", address_state: "Connecticut", address_country: "United States" };
	for(const value of ["BK", "bk", "Bk", "berkeley", "BERKELEY COLLEGE"]) assert.ok(exports.acceptsFieldAnswer([person], "college", value), value);
	for(const [field, values] of Object.entries({ year: ["2029", "29", "'29", "’29"], major: ["CS", "cs", "comp sci", "COMPUTER SCIENCE"], state: ["ct", "CT", "connecticut"], country: ["US", "usa", "U.S.A.", "united states"] })) {
		for(const value of values) assert.ok(exports.acceptsFieldAnswer([person], field, value), `${field}: ${value}`);
	}
	assert.equal(exports.acceptsFieldAnswer([person], "college", "BR"), false);
	assert.equal(exports.acceptsFieldAnswer([person], "major", "Computer Science & Mathematics"), false);
	assert.equal(exports.acceptsFieldAnswer([person], "year", "28"), false);
	assert.ok(exports.acceptsFieldAnswer([{ ...person, address_state: "CT" }], "state", "Connecticut"));
});
