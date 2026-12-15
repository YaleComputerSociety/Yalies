import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { startYaleMojiSync, getYaleMojiAvatar, getYaleMojiAvatars, withYaleMojiAvatars } from "../build/helpers/yalemojiAvatar.js";

const originalEnv = { ...process.env };
const avatar = {
  version: 3,
  png_url: "https://storage.googleapis.com/assets/opaque/3/avatar.png",
  svg_url: "https://storage.googleapis.com/assets/opaque/3/avatar.svg",
  background_url: "https://storage.googleapis.com/assets/opaque/3/background.svg",
};
afterEach(() => {
  mock.restoreAll();
  process.env = { ...originalEnv };
});
function respond(body, status = 200) {
  process.env.YALEMOJI_API_KEY = "test-server-only-key";
  delete process.env.YALEMOJI_API_URL;
  mock.method(console, "warn", () => {});
  return mock.method(globalThis, "fetch", async () => Response.json(body, { status }));
}

test("looks up the signed-in NetID using a server-only bearer key and returns only asset fields", async () => {
  const fetch = respond({ netid: "abc123", avatar: { ...avatar, private_data: "hidden" } });
  assert.deepEqual(await getYaleMojiAvatar("ABC123"), avatar);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://www.yalemoji.com/api/v1/users/abc123");
  assert.deepEqual(options.headers, { Authorization: "Bearer test-server-only-key" });
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
});

test("no configured key or invalid NetID skips the lookup", async () => {
  const fetch = respond({ avatar });
  assert.equal(await getYaleMojiAvatar("../someone"), undefined);
  delete process.env.YALEMOJI_API_KEY;
  assert.equal(await getYaleMojiAvatar("abc123"), undefined);
  assert.equal(fetch.mock.callCount(), 0);
});

test("missing avatars fall back and a later saved avatar can be discovered", async () => {
  const fetch = respond({ error: "not_found" }, 404);
  assert.equal(await getYaleMojiAvatar("abc123"), null);
  fetch.mock.mockImplementation(async () => Response.json({ avatar }));
  assert.deepEqual(await getYaleMojiAvatar("abc123"), avatar);
});

test("auth errors, rate limits and service failures do not break the profile", async () => {
  const fetch = respond({});
  for (const status of [401, 429, 503]) {
    fetch.mock.mockImplementation(async () => Response.json({ error: "unavailable" }, { status }));
    assert.equal(await getYaleMojiAvatar("abc123"), undefined);
  }
  fetch.mock.mockImplementation(async () => { throw new DOMException("Timed out", "TimeoutError"); });
  assert.equal(await getYaleMojiAvatar("abc123"), undefined);
});

test("rejects malformed avatars and unsafe asset URLs", async () => {
  const fetch = respond({});
  for (const invalid of [null, {}, { ...avatar, version: 0 }, { ...avatar, png_url: "javascript:alert(1)" }, { ...avatar, background_url: "http://cdn/background.svg" }]) {
    fetch.mock.mockImplementation(async () => Response.json({ avatar: invalid }));
    assert.equal(await getYaleMojiAvatar("abc123"), undefined);
  }
});

test("permits a local Yalemoji server in development and refuses insecure remote endpoints", async () => {
  const fetch = respond({ avatar });
  process.env.NODE_ENV = "development";
  process.env.YALEMOJI_API_URL = "http://localhost:3002";
  assert.deepEqual(await getYaleMojiAvatar("abc123"), avatar);
  assert.equal(String(fetch.mock.calls[0].arguments[0]), "http://localhost:3002/api/v1/users/abc123");
  process.env.YALEMOJI_API_URL = "http://yalemoji.com";
  assert.equal(await getYaleMojiAvatar("abc123"), undefined);
  process.env.NODE_ENV = "production";
  process.env.YALEMOJI_API_URL = "http://localhost:3002";
  assert.equal(await getYaleMojiAvatar("abc123"), undefined);
  assert.equal(fetch.mock.callCount(), 1);
});


test("batch lookup deduplicates valid NetIDs and returns only requested public assets", async () => {
  const fetch = respond({ users: { abc123: { ...avatar, private_data: "hidden" }, zz99: null, other: avatar } });
  const result = await getYaleMojiAvatars(["ABC123", " abc123 ", "zz99", "../someone"]);
  assert.deepEqual([...result], [["abc123", avatar], ["zz99", null]]);
  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(String(url), "https://www.yalemoji.com/api/v1/lookup");
  assert.equal(options.method, "POST");
  assert.equal(options.headers.Authorization, "Bearer test-server-only-key");
  assert.equal(options.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(options.body), { netids: ["abc123", "zz99"] });
  assert.equal(options.redirect, "error");
  assert.ok(options.signal instanceof AbortSignal);
});

test("batch lookup respects the 100-NetID limit and skips empty or unconfigured lookups", async () => {
  const fetch = respond({ users: {} });
  await getYaleMojiAvatars([]);
  await getYaleMojiAvatars(["invalid!"]);
  assert.equal(fetch.mock.callCount(), 0);
  await getYaleMojiAvatars(Array.from({ length: 101 }, (_, i) => `u${i}`));
  assert.deepEqual(fetch.mock.calls.map(call => JSON.parse(call.arguments[1].body).netids.length), [100, 1]);
  delete process.env.YALEMOJI_API_KEY;
  await getYaleMojiAvatars(["abc123"]);
  assert.equal(fetch.mock.callCount(), 2);
});

test("batch errors, timeouts, omitted users and malformed assets leave the lookup incomplete", async () => {
  const fetch = respond({ users: {} });
  for (const body of [{}, { users: null }, { users: [] }, { users: {} }, { users: { abc123: { ...avatar, png_url: "javascript:alert(1)" } } }]) {
    fetch.mock.mockImplementation(async () => Response.json(body));
    assert.equal((await getYaleMojiAvatars(["abc123"])).size, 0);
  }
  for (const status of [401, 429, 503]) {
    fetch.mock.mockImplementation(async () => Response.json({}, { status }));
    assert.equal((await getYaleMojiAvatars(["abc123"])).size, 0);
  }
  fetch.mock.mockImplementation(async () => { throw new DOMException("Timed out", "TimeoutError"); });
  assert.equal((await getYaleMojiAvatars(["abc123"])).size, 0);
  fetch.mock.mockImplementation(async () => Response.json({ users: { abc123: avatar } }));
  assert.deepEqual((await getYaleMojiAvatars(["abc123"])).get("abc123"), avatar);
});

test("enriches every search result, from the snapshot and refreshes reused rows", async () => {
  const people = [
    { netid: "ABC123", first_name: "Alex", last_name: "Morgan" },
    { netid: "zz99", first_name: "Sam", last_name: "Rivera", image: "https://photo.example/s.jpg" },
    { first_name: "Taylor", last_name: "Patel" },
  ];
  const sql = { query: mock.fn(async () => [{ netid: "abc123", avatar }]) };
  assert.deepEqual(await withYaleMojiAvatars(people, sql), [
    { ...people[0], yalemoji: avatar }, { ...people[1], yalemoji: null }, { ...people[2], yalemoji: null },
  ]);
  sql.query.mock.mockImplementation(async () => [{ netid: "zz99", avatar }]);
  assert.deepEqual(await withYaleMojiAvatars(people, sql), [
    { ...people[0], yalemoji: null }, { ...people[1], yalemoji: avatar }, { ...people[2], yalemoji: null },
  ]);
  assert.equal(sql.query.mock.callCount(), 2);
  assert.ok(people.every(person => person.yalemoji === undefined));
});

test("sync hides only confirmed hairless avatars after a complete lookup", async () => {
  const users = { a1: avatar, b2: avatar, c3: null, d4: avatar, e5: avatar };
  const fetch = respond({ users, has_hair: { a1: false, b2: true, c3: false, e5: "false", extra: false } });
  const writes = [];
  const sql = {
    transaction(callback) { return this.done = callback({}); },
    async query(query, options) {
      if (query.includes("SELECT id FROM yalemoji_sync")) return [{ id: 1 }];
      if (query.includes("FROM person")) return Object.keys(users).map(netid => ({ netid }));
      if (query.includes("INSERT INTO user_profile")) writes.push(options.bind.netids);
    },
  };
  mock.method(globalThis, "setInterval", () => ({ unref() {} }));
  startYaleMojiSync(sql);
  await sql.done;
  assert.equal(JSON.parse(fetch.mock.calls[0].arguments[1].body).include_hair, true);
  assert.deepEqual(writes, [["a1"]]);
  fetch.mock.mockImplementation(async () => Response.json({ users: { a1: avatar }, has_hair: { a1: false } }));
  startYaleMojiSync(sql);
  await sql.done;
  assert.equal(writes.length, 1);
});
