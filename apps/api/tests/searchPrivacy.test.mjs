import { test } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { searchKeys } from "../build/helpers/searchPrivacy.js";

test("search envelopes use fresh nonces and separate stable per-key request identifiers", () => {
  const root = randomBytes(32);
  const keys = searchKeys(root.toString("hex"));
  const term = "Zoë Smith";
  const sealed = keys.seal(term);
  assert.notEqual(sealed, keys.seal(term));
  assert.ok(!sealed.includes(term));
  const bytes = Buffer.from(sealed.slice(3), "base64");
  const key = Buffer.from(hkdfSync("sha256", root, "yalies-search-v1", "query", 32));
  const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(-16));
  assert.equal(Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString(), term);
  assert.equal(keys.requestHash(term), searchKeys(root.toString("hex")).requestHash(term));
  assert.notEqual(keys.requestHash(term), searchKeys(randomBytes(32).toString("hex")).requestHash(term));
  assert.throws(() => searchKeys("short"));
});

test("history terms are authenticated for one account only", () => {
  const keys = searchKeys(randomBytes(32).toString("hex"));
  const term = keys.seal("Alex BK", "viewer");
  assert.equal(keys.openHistory(term, "viewer"), "Alex BK");
  assert.equal(keys.openHistory(term, "other"), null);
  assert.equal(keys.openHistory("legacy", "viewer"), null);
  assert.equal(keys.openHistory(keys.seal("Alex"), "viewer"), null);
  assert.equal(keys.openHistory(term.slice(0, -5), "viewer"), null);
});
