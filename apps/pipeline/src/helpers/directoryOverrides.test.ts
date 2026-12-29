import assert from "node:assert/strict";
import { test } from "node:test";
import { blankReviewNames, formatHometown, type DbRow } from "yalies-shared";
import { applyDirectoryOverrides, directoryLocation } from "./directoryOverrides.js";

test("approval requires nonblank submitted names but accepts partial and optional edits", () => {
	assert.deepEqual(blankReviewNames({ address: null, address_state: null, last_name: "Jones" }), []);
	assert.deepEqual(blankReviewNames({ first_name: "  ", last_name: null }).map(field => field.key), ["first_name", "last_name"]);
});

test("applying corrections only replaces selected fields and never imports an invalid major", () => {
	const row: DbRow = { id: 1, first_name: "New", last_name: "Roster", school: "Yale College", school_code: "YC",
		address: "New Haven, CT", address_state: "CT", address_country: "United States", major: "Physics" };
	applyDirectoryOverrides(row, { last_name: "Approved", address: "Paris, France" });
	assert.deepEqual([row.first_name, row.last_name, row.major], ["New", "Approved", "Physics"]);
	assert.deepEqual([row.address_state, row.address_country], [undefined, "France"]);
	applyDirectoryOverrides(row, { address: null, major: "Art" });
	assert.deepEqual([row.address, row.address_country, row.major], [undefined, undefined, "Art"]);
	assert.throws(() => applyDirectoryOverrides(row, { major: "Invented" }), /major/);
});

test("location computation respects independent corrections and clears", () => {
	assert.deepEqual(directoryLocation("New Haven, CT, United States", {}), { address_state: "CT", address_country: "United States" });
	assert.deepEqual(directoryLocation("Boston, MA", { address_state: null }), { address_state: null, address_country: "United States" });
	assert.deepEqual(directoryLocation("Boston, MA", { address_country: "Canada" }), { address_state: null, address_country: "Canada" });
	assert.deepEqual(directoryLocation("Toronto, ON, Canada", {}), { address_state: null, address_country: "Canada" });
	assert.deepEqual(directoryLocation("Paris, France", { address_state: "RI", address_country: null }), { address_state: "RI", address_country: null });
	assert.deepEqual(directoryLocation("Paris, France", { address_state: "RI" }), { address_state: "RI", address_country: "United States" });
});

test("a city-only override retains the roster state and country through recomputation and imports", () => {
	const row: DbRow = { id: 1, first_name: "Test", last_name: "Student", school: "Yale College", school_code: "YC",
		address: "Hartford, CT", address_state: "CT", address_country: "United States" };
	const fields = { address: "New Haven" };
	applyDirectoryOverrides(row, fields);
	assert.equal(row.address, "New Haven");
	assert.deepEqual(directoryLocation(row.address, fields, row), { address_state: "CT", address_country: "United States" });
	assert.deepEqual(directoryLocation(row.address, { ...fields, address_state: null }, row),
		{ address_state: null, address_country: "United States" });
	assert.deepEqual(directoryLocation(row.address, { ...fields, address_country: "Canada" }, row),
		{ address_state: null, address_country: "Canada" });
});

test("profile and directory hometowns display the corrected state and country once", () => {
	assert.equal(formatHometown({ address: "New Haven, CT, United States", address_state: "CT", address_country: "United States" }), "New Haven, CT");
	assert.equal(formatHometown({ address: "Old line\nPortland, OR 97201", address_state: "ME", address_country: "United States" }), "Portland, ME");
	assert.equal(formatHometown({ address: "Paris, France", address_country: "Canada" }), "Paris, Canada");
	assert.equal(formatHometown({ address_state: "VT", address_country: "United States" }), "VT");
	assert.equal(formatHometown({ address: "Boston", address_country: "United States" }), "Boston");
	assert.equal(formatHometown({ address: "Boston, MA, US", address_state: "MA", address_country: "US" }), "Boston, MA");
	assert.equal(formatHometown({ address_country: "United States" }), "United States");
	assert.equal(formatHometown({ address: "United States", address_country: "United States" }), "United States");
	assert.equal(formatHometown({ address: "New York", address_state: "NY", address_country: "United States" }), "New York, NY");
	assert.equal(formatHometown({}), "");
});
