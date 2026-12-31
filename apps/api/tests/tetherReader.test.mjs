import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { QueryTypes, Sequelize } from "sequelize";
import { createReader } from "../build/helpers/tether/reader.js";

const url = process.env.TETHER_TEST_DATABASE_URL || process.env.OIDC_TEST_DATABASE_URL;
if(!url) throw new Error("Set TETHER_TEST_DATABASE_URL to a disposable PostgreSQL database");
const schema = "tether_reader_" + randomBytes(8).toString("hex");
const db = new Sequelize(url, { logging: false, dialectOptions: { options: "-c search_path=" + schema } });
const key = "tether_" + randomBytes(32).toString("base64url");
const friends = [{ netId: "cd34", name: "C D" }];

// A small stand-in for Tether: deliveries by student, one live token each.
let students, codes, calls, failToken, limited, server, origin;
function enable(netId, scopes = ["coursetable/friends"]) {
	const id = Math.max(0, ...[...students.values()].map(s => s.id), enable.last ?? 0) + 1;
	enable.last = id;
	students.set(netId, { id, scopes, token: undefined });
}
function answer(req, body) {
	if(req.headers.authorization !== "Bearer " + key) return [401, { error: "INVALID_API_KEY" }];
	if(limited) return [429, { error: "RATE_LIMITED" }];
	const student = [...students].find(([, s]) => s.token && s.token === req.headers["tether-user-token"]);
	if(req.url === "/connections") {
		const rows = [...students].filter(([, s]) => s.id > body.after).sort((a, b) => a[1].id - b[1].id).slice(0, 20);
		return [200, { more: rows.length === 20, next: rows.at(-1)?.[1].id ?? body.after, codes: rows.map(([netId, s]) => {
			const code = randomBytes(8).toString("hex");
			codes.set(code, netId);
			return { id: s.id, code };
		}) }];
	}
	if(req.url === "/token") {
		const netId = codes.get(body.code);
		codes.delete(body.code);
		if(!students.has(netId) || netId === failToken) return [400, { error: "INVALID_CODE" }];
		const token = "user_" + randomBytes(16).toString("hex");
		students.get(netId).token = token;
		return [200, { netId, token, scope: "" }];
	}
	if(!student) return [401, { error: "INVALID_USER_TOKEN" }];
	if(req.url === "/connection") return [200, { netId: student[0], scopes: student[1].scopes }];
	if(!student[1].scopes.includes("coursetable/friends")) return [403, { error: "FORBIDDEN" }];
	return [200, { friends }];
}
const rows = () => db.query("SELECT netid,token FROM tether_token ORDER BY netid", { type: QueryTypes.SELECT });
const cursor = async () => Number((await db.query("SELECT cursor FROM tether_sync", { type: QueryTypes.SELECT }))[0].cursor);
let reader;

before(async () => {
	await db.query("CREATE SCHEMA " + schema);
	const sql = await readFile(new URL("../migrations/20261231_tether_tokens.sql", import.meta.url), "utf8");
	await db.query(sql);
	await db.query(sql);
	server = createServer(async (req, res) => {
		let text = "";
		for await (const chunk of req) text += chunk;
		calls.push(req.url);
		const [status, body] = answer(req, text && JSON.parse(text));
		res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
	});
	await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
	origin = "http://127.0.0.1:" + server.address().port;
	reader = createReader(db, origin, key);
});
beforeEach(async () => {
	students = new Map(); codes = new Map(); calls = []; failToken = undefined; limited = false; enable.last = 0;
	await db.query("DELETE FROM tether_token");
	await db.query("UPDATE tether_sync SET cursor=0,lease=NULL,lease_until='-infinity',checked='-infinity'");
});
after(async () => {
	server?.close();
	await db.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
	await db.close();
});

test("a student's first visit collects their token, which is stored encrypted", async () => {
	enable("ab12");
	assert.deepEqual(await reader.status("ab12"), { participating: true, friends: "available" });
	assert.deepEqual(await reader.friends("ab12"), { status: "available", data: { friends } });
	const [row] = await rows();
	assert.ok(!row.token.includes(students.get("ab12").token));
	assert.equal(calls.filter(c => c === "/token").length, 1);
});

test("students who have not connected, or turned friends off, read as disabled", async () => {
	assert.deepEqual(await reader.status("ab12"), { participating: false, friends: "disabled" });
	enable("ab12", ["coursetable/worksheet"]);
	await reader.sync(0);
	assert.deepEqual(await reader.status("ab12"), { participating: true, friends: "disabled" });
	assert.deepEqual(await reader.friends("ab12"), { status: "disabled" });
});

test("a student who connects just after another check is still found", async () => {
	await reader.sync(0);
	enable("ab12");
	assert.equal((await reader.friends("ab12")).status, "available");
});

test("revocation removes the token and reconnecting works without a replay", async () => {
	enable("ab12");
	await reader.sync(0);
	students.delete("ab12");
	assert.deepEqual(await reader.friends("ab12"), { status: "revoked" });
	assert.deepEqual(await rows(), []);
	enable("ab12");
	assert.equal((await reader.friends("ab12")).status, "available");
	students.delete("ab12");
	enable("ab12");
	assert.equal((await reader.friends("ab12")).status, "available");
});

test("lost, unreadable and swapped tokens recover for that student only", async () => {
	enable("ab12"); enable("cd34");
	await reader.sync(0);
	const other = students.get("cd34").token;
	students.get("ab12").token = "changed";
	assert.equal((await reader.friends("ab12")).status, "available");
	await db.query("UPDATE tether_token SET token=(SELECT token FROM tether_token WHERE netid='cd34') WHERE netid='ab12'");
	assert.equal((await reader.friends("ab12")).status, "available");
	assert.equal(students.get("cd34").token, other);
});

test("a page that fails partway is collected again before the cursor moves", async () => {
	enable("ab12"); enable("cd34");
	failToken = "cd34";
	await assert.rejects(reader.sync(0));
	assert.equal(await cursor(), 0);
	failToken = undefined;
	await reader.sync(0);
	assert.equal(await cursor(), 2);
	assert.equal((await rows()).length, 2);
});

test("one worker collects at a time, 20 students a page, and a 429 pauses it", async () => {
	for(let i = 0; i < 25; i++) enable("ab" + i);
	const ran = await Promise.all([reader.sync(0), createReader(db, origin, key).sync(0), reader.sync(0)]);
	assert.equal(ran.filter(Boolean).length, 1);
	assert.equal((await rows()).length, 20);
	await reader.sync(0);
	assert.equal((await rows()).length, 25);
	limited = true;
	await assert.rejects(reader.sync(0));
	limited = false;
	assert.equal(await reader.sync(0), false);
});

test("a 429 reads as limited, including while collection is paused", async () => {
	enable("ab12"); enable("cd34");
	await reader.sync(0);
	limited = true;
	assert.deepEqual(await reader.friends("ab12"), { status: "limited" });
	assert.deepEqual(await reader.status("ab12"), { participating: false, friends: "limited" });
	assert.deepEqual(await reader.friends("ef56"), { status: "limited" });
	limited = false;
	assert.deepEqual(await reader.friends("ef56"), { status: "limited" }, "Not disabled while paused");
	students.get("cd34").token = "changed";
	assert.deepEqual(await reader.friends("cd34"), { status: "limited" });
	assert.equal((await rows()).length, 2);
	assert.equal((await reader.friends("ab12")).status, "available");
	await db.query("UPDATE tether_sync SET lease_until='-infinity',checked='-infinity'");
	assert.deepEqual(await reader.friends("ef56"), { status: "disabled" });
});

test("a wrong API key or an outage is an error, never a disabled choice", async () => {
	await assert.rejects(createReader(db, origin, "wrong").friends("ab12"));
	await assert.rejects(createReader(db, "http://127.0.0.1:1", key).status("ab12"));
});
