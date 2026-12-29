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

const { naturalSearch, addTags } = loadHelper("naturalSearch", {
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
