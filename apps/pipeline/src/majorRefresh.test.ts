import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { QueryTypes, Sequelize } from "sequelize";
import { loadToDatabase } from "./loadDb.js";
import type { EnrichedStudent } from "./types.js";

test("full imports keep selected majors by NetID and refresh majors without a choice", {
	skip: !process.env.SEARCH_TEST_DATABASE_URL,
}, async () => {
	const url = new URL(process.env.SEARCH_TEST_DATABASE_URL!);
	const admin = new Sequelize(url.href, { logging: false });
	const schema = "major_refresh_" + randomUUID().replaceAll("-", "");
	url.searchParams.set("options", "-c search_path=" + schema);
	const db = new Sequelize(url.href, { logging: false });
	function student(netid: string, major?: string): EnrichedStudent {
		return { netid, major, full_name: netid, first_name: netid, last_name: "Test", year: "",
			pronouns: "", college: "", photo_id: "0", details_raw: "" };
	}
	async function load(students: EnrichedStudent[]) {
		const { planToken } = await loadToDatabase(students, url.href);
		await loadToDatabase(students, url.href, { dryRun: false, confirmationToken: planToken });
	}
	const majors = () => db.query("SELECT netid, major FROM person ORDER BY netid", { type: QueryTypes.SELECT });
	try {
		await admin.query(`CREATE SCHEMA "${schema}"`);
		const [active] = await db.query<{ name: string }>("SELECT current_schema() AS name", { type: QueryTypes.SELECT });
		assert.equal(active.name, schema);
		await db.query(`CREATE TABLE person (id integer PRIMARY KEY, netid text, first_name text, last_name text,
			school text, school_code text, major text, image text);
			CREATE TABLE user_profile (netid text PRIMARY KEY)`);
		// A roster and profiles created before choices were recorded are still importable.
		await load([student("picked", "History"), student("unpicked", "Physics")]);
		await db.query(`ALTER TABLE user_profile ADD COLUMN selected_major text;
			INSERT INTO user_profile VALUES ('picked', 'History'), ('unpicked', NULL)`);
		await load([student("PICKED", "English"), student("unpicked", "Chemistry")]);
		assert.deepEqual(await majors(), [
			{ netid: "picked", major: "History" }, { netid: "unpicked", major: "Chemistry" },
		]);

		await load([student("new", "Music"), student("unpicked", "Economics")]);
		assert.deepEqual(await majors(), [
			{ netid: "new", major: "Music" }, { netid: "unpicked", major: "Economics" },
		]);
		await load([student("picked"), student("unpicked")]);
		assert.deepEqual(await majors(), [
			{ netid: "picked", major: "History" }, { netid: "unpicked", major: null },
		]);
	} finally {
		await db.close();
		try { await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
		finally { await admin.close(); }
	}
});
