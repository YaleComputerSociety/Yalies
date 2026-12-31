import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";

const source = ts.transpileModule(readFileSync(new URL("../src/helpers/tetherApproval.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { approvedWithin, rememberApproval, PAGE_LOAD_GRACE_MS, SEARCH_GRACE_MS } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("an approval holds the popup for an hour, or two minutes after a friend search, for that student only", () => {
	const store = new Map();
	globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
	assert.equal(approvedWithin("ab12", PAGE_LOAD_GRACE_MS), false);
	rememberApproval("ab12", 1000);
	for(const [grace, minutes] of [[PAGE_LOAD_GRACE_MS, 60], [SEARCH_GRACE_MS, 2]]) {
		assert.equal(approvedWithin("ab12", grace, 1000 + minutes * 60_000 - 1), true);
		assert.equal(approvedWithin("ab12", grace, 1000 + minutes * 60_000), false);
	}
	assert.equal(approvedWithin("cd34", PAGE_LOAD_GRACE_MS, 1001), false);
	assert.equal(approvedWithin("ab12", PAGE_LOAD_GRACE_MS, 0), false, "A clock moved back does not extend it");
	for(const bad of ["{", "null", "{}", '{"netid":"ab12"}']) {
		store.set("yalies-tether-approved", bad);
		assert.equal(approvedWithin("ab12", PAGE_LOAD_GRACE_MS), false);
	}
});
