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
