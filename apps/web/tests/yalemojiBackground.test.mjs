import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, mock, test } from "node:test";
import ts from "typescript";

const source = ts.transpileModule(readFileSync(new URL("../src/app/api/yalemoji/background/route.ts", import.meta.url), "utf8"), {
	compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { GET } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
const asset = "https://storage.googleapis.com/yalemoji-avatars/avatars/public-id/3/background.svg";
const request = url => new Request(`http://localhost/api/yalemoji/background?url=${encodeURIComponent(url)}`);
const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${body}</svg>`;
const rect = fill => `<rect width="100" height="100" fill="${fill}"/>`;
afterEach(() => mock.restoreAll());

test("only versioned public Yalemoji backgrounds are fetched", async () => {
	const fetch = mock.method(globalThis, "fetch", async () => { throw Error("Unexpected fetch"); });
	for(const url of ["", "http://127.0.0.1/private", asset.replace("yalemoji-avatars", "private-bucket"), asset.replace("background.svg", "avatar.png"), asset + "?token=secret"]) {
		assert.equal((await GET(request(url))).status, 400);
	}
	assert.equal(fetch.mock.callCount(), 0);
});

test("only a plain white background counts as white", async () => {
	let body;
	mock.method(globalThis, "fetch", async () => new Response(body));
	for(const [content, white] of [
		[rect("#FFFFFF"), true], [rect("#DDEEFF"), false], [rect("#FFF8EE"), false],
		[rect("#FFFFFF") + rect("#AFD4F2"), false],
		[`<defs><linearGradient id="g"><stop stop-color="#FFFFFF"/></linearGradient></defs>${rect("url(#g)")}`, false],
	]) {
		body = svg(content);
		assert.deepEqual(await (await GET(request(asset))).json(), { white }, content);
	}
});

test("failures are not cached", async () => {
	mock.method(globalThis, "fetch", async () => new Response("missing", { status: 404 }));
	const response = await GET(request(asset));
	assert.equal(response.status, 502);
	assert.equal(response.headers.get("cache-control"), null);
});
