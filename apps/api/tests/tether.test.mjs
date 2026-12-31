import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import express from "express";
import session from "express-session";
import passport from "passport";
import { SignJWT } from "jose";
import { Sequelize } from "sequelize";
import { configuration, hash, random } from "../build/helpers/tether/config.js";
import { mountTether } from "../build/helpers/tether/index.js";
import { consumer, friendsFor } from "../build/helpers/tether/consumer.js";
import { provider } from "../build/helpers/tether/provider.js";
import { DIRECTORY_REVISION_SQL } from "../build/helpers/directoryRevision.js";
import { directoryVisibilitySql } from "../build/helpers/directoryVisibility.js";
import Person from "../build/helpers/models/PersonModel.js";
import Profile from "../build/helpers/models/UserProfileModel.js";
import Like from "../build/helpers/models/ProfileLikeModel.js";
import Saved from "../build/helpers/models/SavedContactModel.js";
import Member from "../build/helpers/models/SavedListMemberModel.js";

const url = process.env.TETHER_TEST_DATABASE_URL || process.env.OIDC_TEST_DATABASE_URL;
if(!url) throw new Error("Set TETHER_TEST_DATABASE_URL to a disposable PostgreSQL database");
const schema = "tether_test_" + randomBytes(8).toString("hex");
const db = new Sequelize(url, { logging: false, dialectOptions: { options: "-c search_path=" + schema } });
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const secret = random(), verifier = random();
let base, server, callback, cookie;

// Test double for decisions made by Tether. No application code stores these switches.
const ecosystem = { yalies: false, coursetable: false, friends: false };
let lastOwner, outage = false;
const reader = {
	async status(owner) {
		lastOwner = owner;
		return { participating: ecosystem.yalies, friends: ecosystem.yalies && ecosystem.coursetable && ecosystem.friends ? "available" : "disabled" };
	},
	async friends(owner) {
		if(outage) throw new Error("offline");
		const { friends } = await this.status(owner);
		if(friends !== "available") return { status: friends };
		return { status: "available", data: { friends: [{ netId: "cd34", name: "C D" }, { netId: "ef56", name: null }] } };
	},
	async worksheet(owner, season) {
		return owner === "ab12" && ecosystem.yalies && ecosystem.coursetable
			? { status: "available", data: { season, crns: [1] } } : { status: "disabled" };
	},
};
const listen = app => new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
const request = (path, options = {}) => fetch(base + path, { redirect: "manual", ...options });
const location = res => res.headers.get("location");
const proof = res => res.headers.getSetCookie().at(-1).split(";")[0];
const signed = path => request("/v3/tether/" + path, { headers: { cookie } });
const authorize = (state = random(), uri = callback) => "/v3/tether/authorize?" + new URLSearchParams({
	client_id: "tether", redirect_uri: uri, state, code_challenge: hash(verifier), code_challenge_method: "S256",
});
const exchange = (code, key = secret, pkce = verifier) => request("/v3/tether/exchange", {
	method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json", origin: "https://evil.test" },
	body: JSON.stringify({ client_id: "tether", redirect_uri: callback, code, code_verifier: pkce }),
});

before(async () => {
	await db.query("CREATE SCHEMA " + schema);
	await db.query(await readFile(new URL("../migrations/20261230_tether.sql", import.meta.url), "utf8"));
	for(const model of [Person, Profile, Like, Saved, Member]) {
		model.initModel(db);
		await model.sync();
	}
	await db.query(DIRECTORY_REVISION_SQL);
	await db.query(directoryVisibilitySql());
	await db.query("CREATE TABLE yalemoji_avatar(netid text, avatar jsonb)");
	await db.query("INSERT INTO person(id,netid,first_name,last_name,year,major) VALUES (1,'ab12','A','B',2029,'Math'),(2,'cd34','C','D',2029,'Math'),(3,'ef56','E','F',2029,'Math')");
	await db.query("INSERT INTO directory_visibility(netid,major) VALUES ('cd34',false)");
	const origin = "http://127.0.0.1:4000";
	callback = origin + "/auth/yalies/callback";
	Object.assign(process.env, {
		NODE_ENV: "development", AUTH_MODE: "cas", TETHER_ENABLED: "true", TETHER_PUBLIC_URL: origin,
		TETHER_CALLBACK_URL: callback, FRONTEND_URL: "http://localhost:3000", YALIES_TETHER_CLIENT_SECRET: secret,
		TETHER_PROVIDER_GRANTS: "demo:academic",
		TETHER_PUBLIC_KEY: publicKey.export({ type: "spki", format: "der" }).toString("base64"),
	});
	passport.use("cas", { authenticate(req) {
		if(!req.query.ticket) return this.redirect("https://cas.test/login");
		if(req.query.ticket === "deny") return this.fail();
		this.success({ netId: req.query.ticket === "other" ? "xy45" : "ab12" });
	} });
	passport.serializeUser((user, done) => done(null, user));
	passport.deserializeUser((user, done) => done(null, user));
	const app = express();
	const sessions = [session({ secret: random(), resave: false, saveUninitialized: false }), passport.initialize(), passport.session()];
	app.get("/seed", ...sessions, (req, res) => { req.session.seed = true; res.end(); });
	app.use("/disabled", provider("", ""));
	app.use("/missing", consumer(sessions));
	mountTether(app, db, sessions, reader);
	server = await listen(app);
	base = "http://127.0.0.1:" + server.address().port;
});
after(async () => {
	server?.close();
	await db.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
	await db.close();
});

test("configuration, redirect and PKCE format fail closed", async () => {
	assert.throws(() => configuration({ ...process.env, NODE_ENV: "production" }));
	for(const path of [authorize(random(), callback + "/"), authorize("bad"), authorize().replace("S256", "plain"), authorize() + "&state=x"]) {
		const res = await request(path);
		assert.equal(res.status, 400);
		assert.equal(location(res), null);
	}
});

async function signIn() {
	const old = proof(await request("/seed"));
	const state = random();
	const a = await request(authorize(state)), b = await request(authorize());
	const path = location(a);
	assert.equal((await request(path, { headers: { cookie: proof(b) } })).status, 400);
	const headers = { cookie: old + "; " + proof(a) };
	assert.equal(location(await request(path, { headers })), "https://cas.test/login");
	const denied = await request(location(b) + "?ticket=deny", { headers: { cookie: proof(b) } });
	assert.equal(new URL(location(denied)).searchParams.get("error"), "access_denied");
	const res = await request(path + "?ticket=ok", { headers });
	assert.equal(new URL(location(res)).searchParams.get("state"), state);
	assert.equal((await request(path + "?ticket=ok", { headers })).status, 400);
	assert.notEqual(proof(res), old);
	return proof(res);
}

test("CAS continuations isolate tabs across Passport regeneration and reject replay", async () => {
	const active = await signIn();
	const pending = await request(authorize());
	const res = await request(location(pending) + "?ticket=other", { headers: { cookie: active + "; " + proof(pending) } });
	assert.equal(new URL(location(res)).searchParams.get("error"), "access_denied");
});

test("signed-in handoff, expired and malformed codes, secret, verifier and atomic redemption", async () => {
	const headers = { cookie: await signIn() };
	const issue = async () => {
		const res = await request(authorize(), { headers });
		const target = new URL(location(res));
		assert.equal(target.origin + target.pathname, callback);
		assert.equal(target.searchParams.size, 2);
		return target.searchParams.get("code");
	};
	const expired = await issue();
	await db.query("UPDATE tether_code SET expires=now()");
	assert.equal((await exchange(expired)).status, 400);
	assert.equal((await exchange("bad")).status, 400);
	const code = await issue();
	assert.equal((await exchange(code, random())).status, 401);
	assert.equal((await exchange(code, secret, random())).status, 400);
	const results = await Promise.all([exchange(code), exchange(code)]);
	assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
	const success = results.find(r => r.ok);
	assert.deepEqual(await success.json(), { netId: "ab12" });
	assert.equal(success.headers.get("access-control-allow-origin"), null);
	assert.equal(success.headers.get("referrer-policy"), "no-referrer");
	assert.match(success.headers.get("cache-control"), /no-store/);
	assert.equal((await exchange(code)).status, 400);
});

const search = filters => request("/v3/tether/friends", { method: "POST", headers: { cookie, "content-type": "application/json" },
	body: JSON.stringify({ filters, random_seed: 1, netId: "ef56" }) });

test("identity works without sharing, obsolete routes are absent and missing SDK fails closed", async () => {
	cookie = await signIn();
	const code = new URL(location(await request(authorize(), { headers: { cookie } }))).searchParams.get("code");
	assert.deepEqual(await (await exchange(code)).json(), { netId: "ab12" });
	for(const path of ["connect", "callback"]) assert.equal((await signed(path)).status, 404);
	assert.equal((await request("/missing/status", { headers: { cookie } })).status, 503);
	assert.equal((await request("/missing/friends", { method: "POST", body: "{}", headers: { cookie, "content-type": "application/json" } })).status, 503);
	assert.deepEqual(await friendsFor(undefined, "ab12"), { status: "unavailable" });
	assert.equal((await search({})).status, 403);
	// A disabled product receives no assertion from Tether. Neither session nor app key suffices.
	for(const headers of [{ cookie }, { authorization: "Bearer ordinary-key" }]) {
		assert.equal((await request("/api/tether/academic", { headers })).status, 401);
	}
});

test("central selections enable masked friends automatically for the session owner only", async () => {
	cookie = await signIn();
	Object.assign(ecosystem, { yalies: true, coursetable: true, friends: true });
	assert.equal((await request("/v3/tether/friends", { method: "POST" })).status, 401);
	assert.equal((await request("/v3/tether/status", { headers: { cookie, origin: "https://evil.test" } })).status, 403);
	assert.equal((await request("/v3/tether/status", { headers: { cookie, authorization: "Bearer key" } })).status, 403);
	assert.deepEqual(await (await signed("status")).json(), { participating: true, friends: "available" });
	const results = await (await search({ year: ["2029"] })).json();
	assert.equal(lastOwner, "ab12");
	assert.deepEqual(results.map(p => p.netid), ["cd34"]);
	assert.equal(results[0].major, undefined);
	assert.deepEqual(await (await search({ major: ["Math"] })).json(), []);
});

test("every read checks current Tether decisions including background access, revocation and outage", async () => {
	cookie = await signIn();
	Object.assign(ecosystem, { yalies: true, coursetable: true, friends: true });
	for(const product of ["yalies", "coursetable", "friends"]) {
		assert.deepEqual(await friendsFor(reader, "ab12"), { status: "available", data: ["cd34"] });
		ecosystem[product] = false;
		assert.equal((await search({})).status, 403);
		assert.deepEqual(await friendsFor(reader, "ab12"), { status: "disabled" });
		if(product === "friends") assert.equal((await reader.worksheet("ab12", "202601")).status, "available");
		ecosystem[product] = true;
	}
	assert.deepEqual(await friendsFor({ friends: async () => ({ status: "revoked" }) }, "ab12"), { status: "revoked" });
	assert.deepEqual(await friendsFor({ friends: async () => ({ status: "available", data: { friends: [] } }) }, "ab12"), { status: "available", data: [] });
	const { friends } = reader;
	reader.friends = async () => ({ status: "limited" });
	const limited = await search({});
	reader.friends = friends;
	assert.equal(limited.status, 429);
	assert.equal(limited.headers.get("retry-after"), "60");
	outage = true;
	assert.equal((await search({})).status, 503);
	outage = false;
});

test("provider requires registration, signed subject, path, app, audience and current expiry", async () => {
	assert.equal((await request("/disabled/academic")).status, 404);
	const path = "/api/tether/academic";
	const call = async (changes, suffix = "", key = privateKey) => {
		const jwt = await new SignJWT({ iss: "tether", aud: "yalies", sub: "cd34", app: "demo", path,
			exp: Math.floor(Date.now()/1000) + 60, ...changes }).setProtectedHeader({ alg: "EdDSA", typ: "JWT" }).setIssuedAt().sign(key);
		return request(path + suffix, { headers: { authorization: "Bearer " + jwt } });
	};
	for(const change of [{ aud: "other" }, { app: "other" }, { path: "/other" }, { sub: "" }, { exp: 1 }, { iss: "other" }]) {
		assert.equal((await call(change)).status, 401);
	}
	assert.equal((await call({}, "?a=1")).status, 401);
	assert.equal((await call({}, "", generateKeyPairSync("ed25519").privateKey)).status, 401);
	assert.deepEqual(await (await call({})).json(), { year: 2029 });
});

test("the site can read a rate limit, and preflights do not count toward it", async () => {
	const headers = { origin: "http://localhost:3000" };
	const preflight = () => request("/v3/tether/status", { method: "OPTIONS", headers: { ...headers, "access-control-request-method": "GET" } });
	for(let i = 0; i < 125; i++) assert.equal((await preflight()).status, 204);
	let res;
	// Twice the limit, in case the minute turns over partway.
	for(let i = 0; i < 245 && res?.status !== 429; i++) res = await request("/v3/tether/status", { headers });
	assert.equal(res.status, 429);
	assert.equal(res.headers.get("access-control-allow-origin"), headers.origin);
	assert.equal(res.headers.get("access-control-allow-credentials"), "true");
	assert.equal((await preflight()).status, 204);
});
