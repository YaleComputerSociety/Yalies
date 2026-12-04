import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryTypes, Sequelize } from "sequelize";
import UserProfileRouter from "../build/helpers/routes/userProfileRouter.js";
import { MAJOR_REVISION_SETUP_SQL } from "../build/helpers/majorRevision.js";
import PersonModel from "../build/helpers/models/PersonModel.js";
import UserProfileModel from "../build/helpers/models/UserProfileModel.js";
import DataChangeRequestModel from "../build/helpers/models/DataChangeRequestModel.js";

test("profile edits save only the owner's approved major and queue only review fields", {
	skip: !process.env.SEARCH_TEST_DATABASE_URL,
}, async () => {
	// One connection keeps the fixtures and all writes inside session-local tables.
	const db = new Sequelize(process.env.SEARCH_TEST_DATABASE_URL, {
		logging: false, pool: { max: 1 }, dialectOptions: { options: "-c search_path=pg_temp" },
	});
	try {
		await db.query(`CREATE TEMP TABLE person (netid text PRIMARY KEY, major text);
			INSERT INTO person VALUES ('owner', 'History'), ('other', 'English');
			CREATE TEMP TABLE user_profile (
				netid text PRIMARY KEY, selected_major text, show_yalemoji boolean DEFAULT true,
				description text, interests text[], linkedin_url text, instagram_url text, classes text[], updated_at timestamp
			);
			INSERT INTO user_profile (netid, show_yalemoji) VALUES ('owner', false);
			CREATE TEMP TABLE data_change_request (
				id serial PRIMARY KEY, requester_netid text, target_netid text, status text,
				requested_changes jsonb NOT NULL, admin_notes text, created_at timestamp,
				resolved_at timestamp, resolved_by text
			)`);
		PersonModel.initModel(db);
		await db.query(MAJOR_REVISION_SETUP_SQL);
		UserProfileModel.initModel(db);
		DataChangeRequestModel.initModel(db);
		const router = new UserProfileRouter();
		async function submit(changes, netid = "owner") {
			const response = {
				status(code) { this.code = code; return this; },
				json(body) { this.body = body; }, send(body) { this.body = body; },
			};
			await router.submitChangeRequest({ netid, body: { requested_changes: changes } }, response);
			return response;
		}
		const select = sql => db.query(sql, { type: QueryTypes.SELECT });
		const ownerMajor = async () => (await select("SELECT major FROM person WHERE netid = 'owner'"))[0].major;
		const majorOnly = await submit({ major: "Chemistry", address_state: "   " });
		assert.equal(majorOnly.code, 200);
		assert.deepEqual(majorOnly.body, { updated_major: "Chemistry" });
		assert.equal(await ownerMajor(), "Chemistry");
		assert.deepEqual(await select("SELECT netid, selected_major, show_yalemoji FROM user_profile"),
			[{ netid: "owner", selected_major: "Chemistry", show_yalemoji: false }]);
		assert.deepEqual(await select("SELECT id FROM data_change_request"), []);

		const mixed = await submit({ major: "Astronomy", address_state: "CT" });
		assert.equal(mixed.code, 201);
		assert.equal(mixed.body.updated_major, "Astronomy");
		assert.deepEqual(mixed.body.requested_changes, { address_state: "CT" });
		assert.equal(await ownerMajor(), "Astronomy");

		const location = await submit({ address_country: "Canada" });
		assert.equal(location.code, 201);
		assert.deepEqual(await select("SELECT selected_major FROM user_profile"), [{ selected_major: "Astronomy" }]);
		assert.equal(location.body.updated_major, undefined);
		assert.equal((await submit({ major: "Unknown", address_state: "NY" })).code, 400);
		assert.equal((await submit({ major: "History", address_state: "NY" }, "missing")).code, 404);
		assert.deepEqual(await select("SELECT requested_changes, target_netid, status FROM data_change_request ORDER BY id"), [
			{ requested_changes: { address_state: "CT" }, target_netid: "owner", status: "pending" },
			{ requested_changes: { address_country: "Canada" }, target_netid: "owner", status: "pending" },
		]);
		assert.equal(await ownerMajor(), "Astronomy");
		assert.deepEqual(await select("SELECT major FROM person WHERE netid = 'other'"), [{ major: "English" }]);
	} finally {
		await db.close();
	}
});
