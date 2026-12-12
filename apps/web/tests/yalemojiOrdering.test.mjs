import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const exports = {};
const source = ts.transpileModule(readFileSync(new URL("../src/helpers/yalemojiOrdering.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const images = [];
class TestImage {
	set src(url) { this.url = url; images.push(this); }
	removeAttribute() { this.url = undefined; }
}
runInNewContext(source, { exports, Image: TestImage, setTimeout, clearTimeout });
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

test("failed photos sink within each tier as more results arrive", () => {
	const failed = new Set(["broken.png"]);
	const tiers = [{ yalemoji: { png_url: "public.png" } }, { yalemoji_background_url: "private.png" }, {}];
	const cards = tiers.flatMap((tier, i) => ["broken.png", "first.png", "next.png", null].map((image, j) =>
		({ ...person(String(i * 4 + j)), ...tier, image })));
	const ordered = exports.orderByPhoto(cards, failed);
	assert.deepEqual(ids(ordered), ["1", "2", "0", "3", "5", "6", "4", "7", "9", "10", "8", "11"]);
	assert.equal(cards[0].netid, "0");
	const more = appendPeopleBatch(cards, [{ ...person("12"), image: "new.png" }]);
	assert.deepEqual(ids(exports.orderByPhoto(more, failed)).slice(-5), ["9", "10", "12", "8", "11"]);
});

test("results wait for photos and assign entrance delays in final order", async () => {
	const batch = ["bad", "good", "good", undefined].map((image, i) => ({ ...person(String(i)), image }));
	const ready = exports.prepareResults(batch);
	assert.equal(images.length, 2);
	images[1].onload();
	images[0].onerror();
	const results = await ready;
	assert.deepEqual(ids(results), ["1", "2", "0", "3"]);
	assert.deepEqual(Array.from(results, p => p.revealIndex), [0, 1, 2, 3]);
	assert.equal(results[2].image, undefined);
	assert.equal(batch[0].image, "bad");
	const loading = exports.prepareResults([{ ...person("4"), image: "later" }]);
	images.at(-1).onload();
	const next = await loading;
	assert.deepEqual(ids(exports.orderByPhoto(appendPeopleBatch(results, next))), ["1", "2", "4", "0", "3"]);
});

test("canceling a search detaches pending photo checks", async () => {
	const controller = new AbortController();
	const loading = exports.prepareResults([{ ...person("a"), image: "pending" }], controller.signal);
	const image = images.at(-1);
	controller.abort();
	await loading;
	assert.equal(image.url, undefined);
	assert.equal(image.onerror, null);
});

test("a slow photo cannot block results indefinitely or reorder them later", async () => {
	const loading = exports.prepareResults([{ ...person("a"), image: "slow" }, person("b")]);
	const image = images.at(-1);
	const results = await loading;
	assert.equal(image.onerror, null);
	assert.equal(results[0].image, "slow");
	assert.deepEqual(ids(results), ["a", "b"]);
});
