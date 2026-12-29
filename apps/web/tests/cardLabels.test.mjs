import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

function load(path, imports = {}) {
	const exports = {};
	const source = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
		compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
	}).outputText;
	runInNewContext(source, { exports, require: name => {
		if(name in imports) return imports[name];
		throw new Error(`Unexpected import: ${name}`);
	} });
	return exports;
}

const { MAJOR_ABBREVIATIONS, COLLEGE_SHORT_NAMES, cardNameLayout, formatCardCollegeYear, formatCardMajor } = load("../src/helpers/cardLabels.ts");
const { ALLOWED_MAJORS } = load("../../../packages/shared/majors.ts");
const { getMajorIconKind } = load("../src/helpers/majorIconKind.ts");
const { choice, searchChoices, searchMajors } = load("../src/helpers/majorSearch.ts", {
	"yalies-shared": { ALLOWED_MAJORS }, "./cardLabels": { MAJOR_ABBREVIATIONS },
});

test("location searches accept codes and names but only return listed values", () => {
	const states = [choice("CA", "California"), choice("CT", "Connecticut")];
	assert.equal(searchChoices("ct", states)[0], "CT");
	assert.equal(searchChoices("connect", states)[0], "CT");
	const countries = [choice("United States", "USA", "US"), choice("Canada")];
	assert.equal(searchChoices("usa", countries)[0], "United States");
	assert.equal(searchChoices("can", countries)[0], "Canada");
	assert.equal(searchChoices("Atlantis", countries).length, 0);
});

test("major search ranks known names, abbreviations and partial spellings", () => {
	assert.deepEqual(searchMajors(""), ALLOWED_MAJORS);
	for(const major of ALLOWED_MAJORS) assert.equal(searchMajors(major)[0], major);
	for(const [query, major] of Object.entries({
		"CS": "Computer Science", "comp sci": "Computer Science", "cs math": "Computer Science & Mathematics",
		"s&ds": "Statistics and Data Science", "pHYsics": "Physics", "MCDB": "Molecular,Cellular,Dev Biology",
	})) assert.equal(searchMajors(query)[0], major);
	assert.ok(searchMajors("cmputr").includes("Computer Science"));
	assert.equal(searchMajors("no such major").length, 0);
});

test("every approved major has an editable nonempty card acronym", () => {
	assert.equal(ALLOWED_MAJORS.length, 86);
	assert.deepEqual(Object.keys(MAJOR_ABBREVIATIONS).sort(), Array.from(ALLOWED_MAJORS).sort());
	for(const major of ALLOWED_MAJORS) assert.ok(MAJOR_ABBREVIATIONS[major].trim(), major);
});

test("college names use short display names, with graduation years intact", () => {
	assert.equal(Object.keys(COLLEGE_SHORT_NAMES).length, 14);
	assert.equal(formatCardCollegeYear({ college: "Benjamin Franklin College", year: 2029 }), "Franklin '29");
	assert.equal(formatCardCollegeYear({ college: "Berkeley College", college_code: "BK", year: 2028 }), "Berkeley '28");
	assert.equal(formatCardCollegeYear({ college: "Morse College" }), "Morse");
	assert.equal(formatCardCollegeYear({ college: "Pauli Murray College" }), "Murray");
	assert.equal(formatCardCollegeYear({ college_code: "bf" }), "Franklin");
	assert.equal(formatCardCollegeYear({ college: "Grace Hopper College", college_code: "GH", year: 2029 }), "Hopper '29");
	assert.equal(formatCardCollegeYear({ college: "Grace Hopper College" }), "Hopper");
});

test("unrecognized majors and college names stay readable instead of disappearing", () => {
	assert.equal(formatCardMajor("A future major"), "A future major");
	assert.equal(formatCardCollegeYear({ college: "Visiting Scholar" }), "Visiting Scholar");
	assert.equal(formatCardCollegeYear({ year: 2030 }), "'30");
	assert.equal(formatCardCollegeYear({}), "");
});

test("major icons follow their subject, including combined and intensive majors", () => {
	const groups = {
		computer: ["Computer Science", "Computer Science & Psychology", "Computer Science & Econ", "Elec Engineering & Comp Sci"],
		palette: ["Art", "History of Art", "Computing and the Arts", "Film and Media Studies", "Film and Media Studies (Int.)", "TheaterDancePerformanceStudies", "Theater & Performance Studies"],
		city: ["Architecture", "Urban Studies"],
		music: ["Music", "Music (Int.)"],
		flask: ["Chemical Engineering", "Chemistry (Int.)", "Engineering Science-Chemical"],
		planet: ["Astronomy", "Astrophysics", "Earth and Planetary Sciences"],
		brain: ["Cognitive Science", "Psychology", "Neuroscience"],
		dna: ["Biomedical Engineering", "Ecology & Evolutionary Biology", "Molecular Biophysics & Biochem", "Molecular,Cellular,DevBio(Int)"],
		bars: ["Mathematics", "Applied Mathematics", "Computer Science & Mathematics", "Economics & Mathematics", "Mathematics & Philosophy", "Mathematics (Int.)", "Mathematics & Physics", "Statistics and Data Science"],
		bolt: ["Electrical Engineering", "Engineering Science-Electrical"],
		line: ["Economics"],
		globe: ["Global Affairs"],
		tree: ["Environmental Studies"],
		government: ["Political Science (Int.)", "Ethics,Politics & Economics"],
		drafting: ["Mechanical Engineering", "Engineering Sci-Environmental", "Physics (Int.)", "Applied Physics"],
		book: ["Humanities", "English", "History", "A future major"],
	};
	for(const [kind, majors] of Object.entries(groups)) {
		for(const major of majors) assert.equal(getMajorIconKind(major), kind, major);
	}
});

test("ID card names shrink to fit and the Yalemoji follows the longer line", () => {
	assert.equal(cardNameLayout("Jo", "Park").size, 11);
	assert.ok(cardNameLayout("Maximiliana", "Featherstonehaugh").size < 11);
	assert.equal(cardNameLayout("Christopher", "Lee").yalemojiLine, "first");
	assert.equal(cardNameLayout("Sam", "Example").yalemojiLine, "last");
	assert.equal(cardNameLayout("Alex", "Alex").yalemojiLine, "last");
});

test("every month has its own gemstone and every college has a tone", () => {
	const { BIRTHSTONES, COLLEGE_TONES } = load("../src/helpers/chipColors.ts");
	const { COLLEGE_ABBREVIATIONS } = load("../src/helpers/cardLabels.ts");
	assert.equal(BIRTHSTONES.length, 12);
	assert.equal(new Set(BIRTHSTONES.map(gem => gem.tone)).size, 12);
	assert.deepEqual(Object.keys(COLLEGE_TONES).sort(), Object.values(COLLEGE_ABBREVIATIONS).sort());
});

test("chips reorder to save lines, then to fill the first line, with the least movement", () => {
	const { chipOrder } = load("../src/helpers/chipOrder.ts");
	// Widths are college, major, hometown, birthday in a row 100 wide with gaps of 2.
	const order = (...widths) => Array.from(chipOrder(widths, 100, 2)).join("");
	assert.equal(order(50, 40, 45, 30), "0123", "two full lines stay put");
	assert.equal(order(20, 40, 60, 20), "0123", "two lines stay put even if three chips could share one");
	assert.equal(order(34, 99, 90, 34), "0312", "birthday joins college past two long chips");
	assert.equal(order(45, 60, 50, 34), "0213", "one swap packs three lines into two");
	assert.equal(order(50, 99, 45, 60), "0213", "hometown joins college past a long major");
	assert.equal(order(50, 99, 40, 34), "0213", "still three lines, but the first is fuller");
	assert.equal(order(50, 99, 60, 34), "0312", "birthday fills the first line when hometown cannot");
	assert.equal(order(50, 99, 40), "021", "the first line fills on two-line cards too");
	assert.equal(order(70, 99, 90, 40), "0123", "nothing can share a line");
	assert.equal(order(), "");
});
