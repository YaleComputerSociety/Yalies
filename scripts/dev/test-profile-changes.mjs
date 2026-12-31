// Build the API and pipeline first. Uses a disposable schema in local or CI PostgreSQL.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseEnv } from "node:util";
import { test } from "node:test";
import { directoryVisibilitySql } from "../../apps/api/build/helpers/directoryVisibility.js";
import { DIRECTORY_REVISION_SQL, readDirectoryRevision } from "../../apps/api/build/helpers/directoryRevision.js";
import { RECENTS_SETUP_SQL } from "../../apps/api/build/helpers/db.js";
import { YALEMOJI_SYNC_SETUP_SQL } from "../../apps/api/build/helpers/yalemojiAvatar.js";
import PeopleRouter from "../../apps/api/build/helpers/routes/peopleRouter.js";
import FiltersRouter from "../../apps/api/build/helpers/routes/filtersRouter.js";
import DiscoveryProfile from "../../apps/api/build/helpers/models/DiscoveryProfileModel.js";
import ProfileLike from "../../apps/api/build/helpers/models/ProfileLikeModel.js";
import SavedContact from "../../apps/api/build/helpers/models/SavedContactModel.js";
import SavedListMember from "../../apps/api/build/helpers/models/SavedListMemberModel.js";
import Person from "../../apps/api/build/helpers/models/PersonModel.js";
import ChangeRequest from "../../apps/api/build/helpers/models/DataChangeRequestModel.js";
import UserProfileRouter from "../../apps/api/build/helpers/routes/userProfileRouter.js";
import UserProfile from "../../apps/api/build/helpers/models/UserProfileModel.js";
import { DIRECTORY_OVERRIDE_SCHEMA_SQL, NOTIFICATION_SCHEMA_SQL } from "../../packages/shared/dist/index.js";
import { loadToDatabase } from "../../apps/pipeline/build/loadDb.js";
import DatabaseRouter from "../../apps/pipeline/build/routes/DatabaseRouter.js";

const require = createRequire(new URL("../../apps/api/package.json", import.meta.url));
const { Sequelize } = require("sequelize");
const express = require("express");

test("profile submissions and admin review stay separate", async t => {
  const target = new URL(process.env.PROFILE_TEST_DATABASE_URL ??
    parseEnv(readFileSync(new URL("../../.config/local/backend.env", import.meta.url), "utf8")).DATABASE_URL);
  assert.ok(["postgres:", "postgresql:"].includes(target.protocol));
  assert.equal(target.hostname, "127.0.0.1");
  assert.ok((target.port === "55432" && target.pathname === "/yalies_dev") ||
    /^\/yalies_test(_[a-f0-9]{12})?$/.test(target.pathname), "Expected local demo or CI test database");
  assert.equal(target.search, "");
  const schema = "test_profile_" + randomBytes(8).toString("hex");
  // Fail closed on loopback even if an older build ignores the injected fake.
  process.env.STORAGE_EMULATOR_HOST = "http://127.0.0.1:1";
  delete process.env.YALEMOJI_API_KEY;
  process.env.DATABASE_URL = target.href;
  process.env.PGOPTIONS = "-c search_path=" + schema;
  const sql = new Sequelize(target.href, { logging: false });
  t.after(async () => sql.close());
  await sql.query(`CREATE SCHEMA ${schema}`);
  try {
    assert.equal((await sql.query("SELECT current_schema() AS name"))[0][0].name, schema);
    for (const model of [Person, ChangeRequest, UserProfile, DiscoveryProfile, ProfileLike, SavedContact, SavedListMember]) {
      model.initModel(sql);
      await model.schema(schema).sync();
    }
    await sql.query(RECENTS_SETUP_SQL);
    await sql.query(YALEMOJI_SYNC_SETUP_SQL);
    await sql.query("CREATE FUNCTION first_last_name(text, text) RETURNS text LANGUAGE SQL IMMUTABLE AS $$ SELECT concat_ws(' ', $1, $2) $$");
    await sql.query("ALTER TABLE person ALTER COLUMN address_state TYPE VARCHAR(10)");
    await sql.query(DIRECTORY_OVERRIDE_SCHEMA_SQL);
    await sql.query(DIRECTORY_OVERRIDE_SCHEMA_SQL);
    const [width] = await sql.query("SELECT character_maximum_length FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'person' AND column_name = 'address_state'");
    assert.equal(width[0].character_maximum_length, 255);
    await sql.query(NOTIFICATION_SCHEMA_SQL);
    await sql.query(DIRECTORY_REVISION_SQL);
    await sql.query(directoryVisibilitySql());
    const overrides = async netid => (await sql.query("SELECT fields FROM directory_override WHERE netid = :netid",
      { replacements: { netid } }))[0][0]?.fields;
    await Person.bulkCreate(["me1", "other2"].map((netid, id) => ({
      id, netid, first_name: "Test", last_name: "Student", school: "Yale College", school_code: "YC", major: "History",
    })));
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.isAuthenticated = () => true;
      req.user = { netId: "me1" };
      req.netid = "admin1";
      next();
    });
    app.use("/profile", new UserProfileRouter().getRouter());
    app.use("/filters", new FiltersRouter().getRouter());
    app.use("/people", (req, _res, next) => {
      req.user = { netId: "other2" };
      next();
    }, new PeopleRouter().getRouter());
    const copied = [], removed = [];
    const storage = { bucket: () => ({ file: name => ({
      name, copy: async dest => copied.push([name, dest.name]), delete: async () => removed.push(name),
    }) }) };
    app.use(new DatabaseRouter(storage).getRouter());
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve, reject) => { server.once("listening", resolve); server.once("error", reject); });
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}`;
    const send = (path, method, body) => fetch(base + path, {
      method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const submit = requested_changes => send("/profile/me/change-request", "POST", { requested_changes });
    const resolve = (id, modified_changes) => send("/change-requests/" + id, "PUT", { status: "approved", modified_changes });
    const list = async query => (await fetch(base + "/change-requests?" + query)).json();
    const me = () => Person.findByPk(0);
    const request = requested_changes => ChangeRequest.create({ requester_netid: "me1", target_netid: "me1", requested_changes });

    await t.test("directory API credentials cannot submit student profile changes", async () => {
      const result = await fetch(base + "/profile/me/change-request", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer fixture" },
        body: JSON.stringify({ requested_changes: { first_name: "Ignored", major: "Physics" } }),
      });
      assert.equal(result.status, 403);
      assert.equal((await me()).major, "History");
      assert.equal(await overrides("me1"), undefined);
      assert.equal(await ChangeRequest.count(), 0);
    });

    await t.test("invalid and empty submissions write nothing", async () => {
      for (const changes of [{}, { address: "  " },
        { address: "New Haven" }, { address_state: "CT" }, { address_country: "United States" },
        { address_country: "USA", address: "Boston", major: "Physics" },
        { address: "New Haven", address_state: "XX" }, { address: "New Haven", address_state: "Connecticut" },
        { address_country: "Atlantis" }, { address_country: "Canada", address: "Toronto" },
        { address_country: "Canada", address_state: "NY" }, { major: "Unknown", first_name: "Ada" },
        { major: "Physics", netid: "other2" }, { image: "url" }, { year: 2026 }, { address: 5 }, { last_name: null }]) {
        assert.equal((await submit(changes)).status, 400);
      }
      assert.equal(await ChangeRequest.count(), 0);
      assert.equal((await me()).major, "History");
    });

    await t.test("major only publishes for the session owner without a request", async () => {
      const before = await readDirectoryRevision();
      const result = await submit({ major: "Physics", last_name: " " });
      const after = await readDirectoryRevision();
      assert.equal(after.roster, before.roster);
      assert.notEqual(after.majors, before.majors);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { published_major: "Physics", request_id: null });
      assert.equal((await me()).major, "Physics");
      assert.equal((await Person.findByPk(1)).major, "History");
      assert.equal(await ChangeRequest.count(), 0);
    });

    await t.test("a failed request insertion rolls back the major", async t => {
      const log = t.mock.method(console, "error", () => {});
      const before = await readDirectoryRevision();
      ChangeRequest.beforeCreate("fail", () => { throw new Error("test insert failure"); });
      try {
        assert.equal((await submit({ major: "English", first_name: "Ada" })).status, 500);
        assert.match(log.mock.calls[0].arguments[0].message, /test insert failure/);
      } finally {
        ChangeRequest.removeHook("beforeCreate", "fail");
      }
      assert.deepEqual(await readDirectoryRevision(), before);
      assert.equal((await me()).major, "Physics");
      assert.equal(await ChangeRequest.count(), 0);
    });

    assert.deepEqual(await overrides("me1"), { major: "Physics" });

    await t.test("text and mixed requests contain only trimmed reviewable fields", async () => {
      const text = await submit({ first_name: " Ada ", address_country: " " });
      assert.equal(text.status, 201);
      const result = await text.json();
      assert.equal(result.published_major, null);
      assert.deepEqual((await ChangeRequest.findByPk(result.request_id)).requested_changes, { first_name: "Ada" });
      const mixed = await submit({ major: "Art", address_state: " CT ", address: " New Haven " });
      assert.equal(mixed.status, 201);
      const { request_id, published_major } = await mixed.json();
      assert.equal(published_major, "Art");
      assert.equal((await me()).major, "Art");
      assert.equal((await me()).first_name, "Test");
      assert.deepEqual((await ChangeRequest.findByPk(request_id)).requested_changes, { published_major: "Art", address: "New Haven", address_state: "CT", address_country: "United States" });
      const pending = (await list("status=pending")).requests.find(row => row.id === request_id);
      assert.equal(pending.published_major, "Art");
      assert.deepEqual(pending.requested_changes, { address: "New Haven", address_state: "CT", address_country: "United States" });
      assert.equal((await resolve(request_id, {})).status, 400);
      assert.equal((await resolve(request_id, { first_name: "Unrequested" })).status, 400);
      assert.equal((await resolve(request_id, { major: "History" })).status, 400);
      assert.equal((await resolve(request_id)).status, 200);
      assert.equal((await me()).address_state, "CT");
      assert.equal((await me()).address_country, "United States");
    });

    await t.test("legacy values stay in storage but cannot be reviewed, counted or applied", async () => {
      const original = { major: "Music", email: "old@example.test", address: "Boston" };
      const mixed = await request(original);
      const retired = await request({ major: "History", year: 2026, last_name: "  " });
      const photo = await request({ image: "https://example.test/photo" });
      const first = await list("pageSize=1");
      assert.equal(first.total, 3);
      assert.equal(first.pendingCount, 3);
      assert.equal(first.requests[0].id, photo.id);
      const second = await list("pageSize=1&page=2");
      assert.deepEqual(second.requests[0].requested_changes, { address: "Boston" });
      assert.equal((await resolve(retired.id)).status, 404);
      assert.equal((await resolve(mixed.id, { email: "new@example.test" })).status, 400);
      const approved = await resolve(mixed.id, { address: "Cambridge" });
      assert.equal(approved.status, 200);
      assert.deepEqual((await approved.json()).requested_changes, { address: "Boston" });
      assert.equal((await me()).address, "Cambridge");
      assert.equal((await me()).major, "Art");
      assert.deepEqual((await mixed.reload()).requested_changes, original);
      assert.equal((await list("status=approved")).pendingCount, 2);
    });

    const other = () => Person.findOne({ where: { netid: "other2" } });
    const otherRequest = requested_changes => ChangeRequest.create({
      requester_netid: "other2", target_netid: "other2", requested_changes,
    });
    const edit = (id, changes) => send("/students/" + id, "PUT", changes);
    const recompute = async () => {
      const response = await send("/compute-locations", "POST", {});
      const events = await response.text();
      assert.match(events, /"type":"complete"/);
      assert.doesNotMatch(events, /"type":"error"/);
    };

    await t.test("direct admin edits cannot clear a required name or partially save the other fields", async () => {
      for (const name of ["first_name", "last_name"]) {
        for (const value of [null, "", "  \t"]) {
          assert.equal((await edit(1, { [name]: value, address: "Wrong" })).status, 400);
        }
      }
      const row = await other();
      assert.deepEqual([row.first_name, row.last_name, row.address], ["Test", "Student", null]);
      assert.equal(await overrides("other2"), undefined);
    });

    await t.test("blank names stay pending, corrections can be partial, and a second decision is rejected", async () => {
      const item = await otherRequest({ first_name: "Sam", last_name: "Omitted", address_state: "NJ" });
      for (const name of ["first_name", "last_name"]) {
        for (const blank of [null, "", "  \t"]) {
          assert.equal((await resolve(item.id, { [name]: blank, address_state: "Wrong" })).status, 400);
          assert.equal((await item.reload()).status, "pending");
        }
      }
      assert.equal(await overrides("other2"), undefined);
      assert.equal((await resolve(item.id, { first_name: " Pat ", address_state: "NY" })).status, 200);
      assert.equal((await resolve(item.id, { first_name: "Late" })).status, 409);
      assert.equal((await other()).last_name, "Student");
      assert.deepEqual((await item.reload()).requested_changes, { first_name: "Sam", last_name: "Omitted", address_state: "NJ" });
      assert.deepEqual(await overrides("other2"), { first_name: "Pat", address_state: "NY" });
      const denied = await otherRequest({ last_name: "Denied" });
      assert.equal((await send("/change-requests/" + denied.id, "PUT", { status: "denied" })).status, 200);
      assert.equal((await other()).last_name, "Student");
    });

    await t.test("photo review copies the pending upload, sends its own notification and leaves text alone", async () => {
      const before = await overrides("other2");
      const pending = "pending-profile-photos/other2/test.jpg";
      const photo = await otherRequest({ image: "https://storage.googleapis.com/yalies-photos/" + pending, first_name: "Ignore" });
      assert.equal((await resolve(photo.id, { last_name: "Ignore" })).status, 400);
      assert.equal((await resolve(photo.id, { image: "https://example.test/substitute" })).status, 400);
      assert.equal((await photo.reload()).status, "pending");
      assert.deepEqual(copied, []);
      assert.deepEqual(removed, []);
      const response = await send("/change-requests/" + photo.id, "PUT", { status: "approved", admin_notes: "Great photo" });
      assert.equal(response.status, 200);
      const approved = "profile-photos/other2/" + photo.id + ".jpg";
      assert.deepEqual(copied, [[pending, approved]]);
      assert.deepEqual(removed, [pending]);
      assert.equal((await other()).first_name, "Pat");
      assert.ok((await other()).image.endsWith(approved));
      assert.deepEqual(await overrides("other2"), before);
      const [notifications] = await sql.query('SELECT "to", message FROM notification');
      assert.deepEqual(notifications, [{ to: "other2", message: "Great photo" }]);
    });

    await t.test("photo denial removes only the pending upload and leaves the approved picture in place", async () => {
      const before = (await other()).image;
      const pending = "pending-profile-photos/other2/denied.png";
      const photo = await otherRequest({ image: "https://storage.googleapis.com/yalies-photos/" + pending });
      const response = await send("/change-requests/" + photo.id, "PUT", { status: "denied" });
      assert.equal(response.status, 200);
      assert.equal((await other()).image, before);
      assert.equal(copied.length, 1);
      assert.deepEqual(removed.slice(1), [pending]);
      assert.equal((await sql.query("SELECT * FROM notification"))[0].length, 1);
    });

    const roster = [
      { netid: "ME1", upi: 101, first_name: "Imported", last_name: "New", address: "Seattle, WA", major: "English" },
      { netid: "other2", upi: 202, first_name: "Old", last_name: "Fresh", address: "Austin, TX", major: "Music" },
    ];
    const sync = students => loadToDatabase(students, target.href, { dryRun: false, requireConfirmation: false, force: true });
    const owner = () => Person.findOne({ where: { netid: "me1" } });
    await t.test("later admin corrections invalidate a preview and only applied fields survive imports", async () => {
      const preview = await loadToDatabase(roster, target.href);
      assert.equal((await edit(1, { first_name: "Robin", last_name: "Student", major: "History" })).status, 200);
      assert.deepEqual(await overrides("other2"), { first_name: "Robin", address_state: "NY" });
      await assert.rejects(loadToDatabase(roster, target.href, { dryRun: false, confirmationToken: preview.planToken }), /stale/);
      assert.equal((await other()).first_name, "Robin");
      const fresh = await loadToDatabase(roster, target.href);
      await loadToDatabase(roster, target.href, { dryRun: false, confirmationToken: fresh.planToken });
      const a = await owner(), b = await other();
      assert.deepEqual([a.major, a.first_name, a.last_name, a.address, a.address_state, a.address_country],
        ["Art", "Imported", "New", "Cambridge", "CT", "United States"]);
      assert.deepEqual([b.major, b.first_name, b.last_name, b.address, b.address_state, b.address_country],
        ["Music", "Robin", "Fresh", "Austin, TX", "NY", "United States"]);
      assert.ok(b.image.includes("/profile-photos/other2/"));
    });

    await t.test("city changes recalculate inferred fields and recomputation preserves corrections and clears", async () => {
      const city = await request({ address: "Paris, France" });
      assert.equal((await resolve(city.id)).status, 200);
      assert.equal((await owner()).address_state, "CT");
      assert.equal((await owner()).address_country, "United States");
      const clear = await request({ address_state: "CA", address_country: "Canada" });
      assert.equal((await resolve(clear.id, { address_state: null, address_country: "Mexico" })).status, 200);
      assert.equal((await edit(202, { address: "Boston, MA" })).status, 200);
      assert.equal((await other()).address_state, "NY");
      await recompute();
      assert.deepEqual([(await owner()).address_state, (await owner()).address_country], [null, "Mexico"]);
      assert.equal((await other()).address_state, "NY");
      assert.equal((await edit(202, { address_state: "VT" })).status, 200);
      await sync(roster);
      assert.equal((await owner()).address_state, null);
      assert.equal((await other()).address_state, "VT");
    });

    await t.test("the former DELETE route cannot remove a profile", async () => {
      const path = "/profile/me";
      assert.equal((await send(path, "PUT", { show_yalemoji: false })).status, 200);
      assert.equal((await send(path, "DELETE", {})).status, 404);
      const profile = await fetch(base + path);
      assert.equal(profile.status, 200);
      assert.equal((await profile.json()).show_yalemoji, false);
    });

    await t.test("the Tether popup knows who connected and keeps the first Not Now", async () => {
      const tether = async () => (await (await fetch(base + "/profile/me/full")).json()).profile.tether;
      const declinedAt = async () => (await UserProfile.findByPk("me1")).tether_declined_at;
      assert.equal(await tether(), undefined, "Tether is off");
      Object.assign(process.env, { TETHER_ENABLED: "true", TETHER_API_KEY: "fixture" });
      try {
        assert.equal(await tether(), undefined, "The token table is missing");
        await sql.query("CREATE TABLE tether_token (netid text PRIMARY KEY, delivery bigint NOT NULL, token text NOT NULL)");
        assert.deepEqual(await tether(), { connected: false, declined: false });
        assert.equal((await send("/profile/me/tether-declined", "PUT", {})).status, 204);
        assert.deepEqual(await tether(), { connected: false, declined: true });
        const first = await declinedAt();
        assert.ok(Math.abs(Date.now() - first) < 60000);
        assert.equal((await send("/profile/me/tether-declined", "PUT", {})).status, 204);
        assert.equal((await send("/profile/me", "PUT", { show_yalemoji: false })).status, 200);
        assert.deepEqual(await declinedAt(), first);
        await sql.query("INSERT INTO tether_token VALUES ('me1', 1, 'fixture')");
        assert.deepEqual(await tether(), { connected: true, declined: true });
        const shared = await (await fetch(base + "/profile/me1")).json();
        assert.equal("tether" in shared || "tether_declined_at" in shared, false);
      } finally {
        delete process.env.TETHER_ENABLED;
        delete process.env.TETHER_API_KEY;
      }
    });

    await t.test("a missing roster cycle does not lose overrides", async () => {
      await sync([roster[1]]);
      assert.equal(await owner(), null);
      await sync(roster);
      const row = await owner();
      assert.deepEqual([row.major, row.address, row.address_state, row.address_country], ["Art", "Paris, France", null, "Mexico"]);
    });

    await t.test("a second viewer sees edits across approval, import and recomputation without extra discoveries", async t => {
      const localFetch = globalThis.fetch;
      process.env.YALEMOJI_API_KEY = "test-key";
      t.after(() => { delete process.env.YALEMOJI_API_KEY; });
      t.mock.method(globalThis, "fetch", async (input, options) => {
        const url = new URL(input);
        if (url.origin === base) return localFetch(input, options);
        assert.equal(url.pathname, "/api/v1/users/me1");
        const asset = "https://example.org/avatar.png";
        return Response.json({ avatar: { version: 1, png_url: asset, svg_url: asset, background_url: asset } });
      });
      await DiscoveryProfile.create({ netid: "me1", gender: "Other", religion: "None", sexuality: "Other", race: ["Other"] });
      const getJson = async response => {
        assert.equal(response.status, 200);
        return response.json();
      };
      const search = async body => getJson(await send("/people", "POST", body));
      const stats = async () => getJson(await fetch(base + "/profile/me/discovery/stats"));
      const majors = async () => (await getJson(await fetch(base + "/filters"))).major;
      const byName = { query: "New", searchMode: "last_name", filters: { school: ["Yale College"], major: ["Art", "Economics"] } };
      const include = { filters: { major: ["Economics"] } };
      const exclude = { exclude_filters: { major: ["Economics"] } };
      assert.deepEqual(await majors(), ["Art", "Music"]);
      assert.deepEqual(await search(include), []);
      assert.equal((await search(exclude)).length, 2);
      assert.equal((await search(byName))[0].major, "Art");
      assert.deepEqual(await stats(), { searches_this_week: 1, unique_searchers: 1 });

      // International options come from visible directory filters.
      assert.equal((await submit({ address_country: "Canada" })).status, 400);
      await Person.update({ address_country: "Canada" }, { where: { netid: "other2" } });
      assert.ok((await getJson(await fetch(base + "/filters"))).address_country.includes("Canada"));
      const result = await submit({ major: "Economics", first_name: "Alex", address_country: "Canada" });
      assert.equal(result.status, 201);
      const { request_id } = await result.json();
      assert.deepEqual((await ChangeRequest.findByPk(request_id)).requested_changes,
        { first_name: "Alex", address_country: "Canada", published_major: "Economics" });
      assert.deepEqual(await majors(), ["Economics", "Music"]);
      assert.deepEqual((await search(include)).map(row => row.netid), ["me1"]);
      assert.deepEqual((await search(exclude)).map(row => row.netid), ["other2"]);
      const [pending] = await search(byName);
      assert.deepEqual([pending.major, pending.first_name, pending.address_country], ["Economics", "Imported", "Mexico"]);
      assert.equal((await resolve(request_id, { first_name: "Alexis", address_country: "Canada" })).status, 200);
      assert.equal((await search(byName))[0].first_name, "Alexis");
      assert.equal((await edit(101, { first_name: "Avery" })).status, 200);
      await sync(roster);
      await recompute();
      const [current] = await search(byName);
      assert.deepEqual([current.first_name, current.last_name, current.major, current.address_country],
        ["Avery", "New", "Economics", "Canada"]);
      assert.deepEqual(await stats(), { searches_this_week: 1, unique_searchers: 1 });
      assert.deepEqual(await majors(), ["Economics", "Music"]);
      await search({ ...byName, filters: { major: ["Economics", "Art"], school: ["Yale College"] } });
      assert.deepEqual(await stats(), { searches_this_week: 1, unique_searchers: 1 }, "reordering the same filters must not add a discovery");
    });

    await t.test("only owners can toggle fields, and filters and cached results respect privacy", async () => {
      const path = "/profile/me/visibility";
      const ownerProfile = async () => (await fetch(base + "/profile/me/full")).json();
      const update = async (field, visible) => {
        const result = await send(path, "PUT", { field, visible });
        assert.equal(result.status, 200);
        assert.equal((await result.json())[field], visible);
      };
      const search = async body => {
        const result = await send("/people", "POST", body);
        assert.equal(result.status, 200);
        return (await result.json()).find(person => person.netid === "me1");
      };
      const filters = async () => (await fetch(base + "/filters")).json();
      const majorMatches = async () => (await send("/people/list-matches", "POST", { filters: { major: ["Economics"] } })).json();
      const token = await fetch(base + path, { method: "PUT", headers: {
        "Content-Type": "application/json", Authorization: "Bearer test",
      }, body: JSON.stringify({ field: "school", visible: false }) });
      assert.equal(token.status, 403);
      for (const body of [{ field: "school", visible: true }, { field: "school", visible: false },
        { field: "college", visible: false }, { field: "year", visible: false },
        { field: "major", visible: "false" }, { field: "location", netid: "other2", visible: false }]) {
        assert.equal((await send(path, "PUT", body)).status, 400);
      }
      const initial = await ownerProfile();
      assert.deepEqual(initial.profile.directory_visibility, { major: true, location: true });
      const original = await search({});
      assert.equal(original.major, "Economics");
      assert.deepEqual(await majorMatches(), { count: 1, netids: ["me1"] });
      assert.ok((await filters()).major.includes("Economics"));
      await update("major", false);
      const partial = await search({});
      assert.equal(partial.major, undefined);
      assert.deepEqual(await majorMatches(), { count: 0, netids: [] });
      assert.equal(partial.address_country, "Canada");
      assert.equal(partial.school, original.school);
      assert.equal(await search({ query: "Economics" }), undefined);
      assert.equal(await search({ filters: { major: ["Economics"] } }), undefined);
      assert.ok(await search({ exclude_filters: { major: ["Economics"] } }));
      assert.ok(!(await filters()).major.includes("Economics"));
      await update("location", false);
      await sync(roster);
      const hidden = await search({});
      for (const field of ["major", "address", "address_state", "address_country"]) {
        assert.equal(Object.hasOwn(hidden, field), false);
      }
      for (const field of ["college", "year", "school", "school_code"]) assert.equal(hidden[field], original[field]);
      assert.ok(await search({ filters: { school: "Yale College" } }));
      assert.ok(await search({ filters: { school_code: "YC" } }));
      assert.equal(await search({ filters: { address_country: ["Canada"] } }), undefined);
      const suggested = await (await fetch(base + "/people/suggest?q=me1")).json();
      assert.equal(suggested[0].netid, "me1");
      assert.equal(suggested[0].school, original.school);
      const privateData = await ownerProfile();
      assert.deepEqual(privateData.profile.directory_visibility, { location: false, major: false });
      assert.equal(privateData.person.major, original.major);
      assert.equal(privateData.person.school, original.school);
      assert.equal(privateData.person.address_country, original.address_country);
      for (const field of ["location", "major"]) await update(field, true);
      assert.equal((await search({})).major, original.major);
      assert.ok((await filters()).major.includes(original.major));
    });

    await t.test("invitation samples visible avatars in bulk without exposing directory identities", async () => {
      const path = "/profile/me/yalemoji/portraits";
      await sql.query(`UPDATE person SET year = 2029, preferred_name = 'Frank', last_name = 'Lee' WHERE netid = 'me1'`);
      await sql.query(`UPDATE person SET year = 2030 WHERE netid = 'other2'`);
      await sql.query(`INSERT INTO yalemoji_avatar (netid, avatar) VALUES
        ('me1', '{"png_url":"https://example.test/visible.png"}'),
        ('other2', '{"png_url":"https://example.test/hidden.png"}')`);
      await UserProfile.upsert({ netid: "me1", show_yalemoji: true });
      await UserProfile.upsert({ netid: "other2", show_yalemoji: false });
      const result = await fetch(base + path);
      assert.equal(result.status, 200);
      assert.match(result.headers.get("cache-control"), /no-store/);
      assert.deepEqual(await result.json(), [{ src: "https://example.test/visible.png", label: "FL ’29" }]);
      await UserProfile.update({ show_yalemoji: false }, { where: { netid: "me1" } });
      assert.deepEqual(await (await fetch(base + path)).json(), []);
      await UserProfile.update({ show_yalemoji: true }, { where: { netid: "other2" } });
      assert.equal((await (await fetch(base + path)).json()).length, 1);
      await sql.query("DELETE FROM yalemoji_avatar WHERE netid = 'other2'");
      assert.deepEqual(await (await fetch(base + path)).json(), []);
    });

    await t.test("approval applies all requested text without reverting a newer major", async () => {
      const fields = { first_name: "Pat", last_name: "Lee", address: "New Haven", address_state: "CT", address_country: "United States" };
      const { request_id } = await (await submit({ ...fields, major: "Physics" })).json();
      assert.equal((await owner()).major, "Physics");
      assert.equal((await submit({ major: "Music" })).status, 200);
      const approval = await resolve(request_id);
      assert.equal(approval.status, 200);
      assert.equal((await approval.json()).published_major, "Physics");
      const expected = { ...fields, major: "Music" };
      const student = await owner();
      for (const [key, value] of Object.entries(expected)) assert.equal(student[key], value);
      assert.deepEqual(await overrides("me1"), expected);
    });

    await t.test("simultaneous admin decisions apply exactly one correction and preserve the original request", async () => {
      const item = await request({ last_name: "Original" });
      const names = ["Lee", "Chen"];
      const results = await Promise.all(names.map(last_name => resolve(item.id, { last_name })));
      assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
      const applied = names[results.findIndex(result => result.ok)];
      assert.equal((await owner()).last_name, applied);
      assert.equal((await overrides("me1")).last_name, applied);
      assert.deepEqual((await item.reload()).requested_changes, { last_name: "Original" });
      await sync(roster);
      assert.equal((await owner()).last_name, applied);
    });
  } finally {
    await sql.query(`DROP SCHEMA ${schema} CASCADE`);
  }
});
