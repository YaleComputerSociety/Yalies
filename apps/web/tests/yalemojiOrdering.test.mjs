import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = ts.transpileModule(readFileSync(new URL("../src/helpers/yalemojiOrdering.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
runInNewContext(source, { exports });
const { appendPeopleBatch } = exports;

function person(netid, year = 2029, avatar = false) {
	return { netid, year, first_name: netid, last_name: "Test", yalemoji: avatar ? { png_url: `${netid}.png` } : null };
}
const ids = people => Array.from(people, person => person.netid);

test("search preserves the API ranking within a batch", () => {
	const people = [person("a"), person("b", 2029, true), person("c"), person("d", 2029, true),
		person("e", 2028), person("f", 2028, true), person("g", 2030)];
	const original = [...people];
	assert.deepEqual(ids(appendPeopleBatch([], people)), ["a", "b", "c", "d", "e", "f", "g"]);
	assert.deepEqual(people, original);
});

test("later search batches keep API order without repeating earlier cards", () => {
	const first = appendPeopleBatch([], [person("a"), person("b", 2029, true)]);
	const second = [person("d", 2028), person("c", 2029, true), person("a", 2029, true), person("e", 2028, true)];
	assert.deepEqual(ids(appendPeopleBatch(first, second)), ["a", "b", "d", "c", "e"]);
	assert.deepEqual(ids(first), ["a", "b"]);
});
