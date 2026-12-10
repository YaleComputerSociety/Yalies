import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createRequire } from "node:module";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);

function card(person, netid, { expanded = false, previewHiddenYaleMoji = false, viewerMissingYaleMoji = false } = {}) {
	function loadComponent(file) {
		const exports = {};
		const source = ts.transpileModule(readFileSync(new URL(`../src/components/${file}.tsx`, import.meta.url), "utf8"), {
			compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
		}).outputText;
		runInNewContext(source, {
			exports,
			require: id => {
				if(id === "./peoplegrid.module.scss") return { yalemoji_status_icon: "yalemoji_status_icon" };
				if(id.endsWith(".scss")) return {};
				if(id === "./NavigationShell") return { useSession: () => ({ netid, viewerMissingYaleMoji }) };
				if(id === "./CardYaleMoji") return loadComponent("CardYaleMoji");
				if(id === "./YaleMojiBackground") return loadComponent("YaleMojiBackground");
				if(id === "@/hooks/useYaleMojiImageFit") return { useYaleMojiImageFit: () => undefined };
				if(id === "@/hooks/expandedYaleMoji") return {
					getExpandedYaleMoji: () => null, subscribeExpandedYaleMoji: () => () => {}, setExpandedYaleMoji: () => {},
				};
				return require(id);
			},
		});
		return exports;
	}
	if(expanded) {
		return renderToStaticMarkup(React.createElement(loadComponent("CardYaleMoji").default, {
			person, expanded: true, showStatusOnly: true, onExpandedChange: () => {},
		}));
	}
	return renderToStaticMarkup(React.createElement(loadComponent("PersonCardShell").default,
		{ person, previewHiddenYaleMoji, onOpen: () => {} }, "Person details"));
}

test("only the viewer's own card shows a default avatar", () => {
	const person = { netid: "me1", first_name: "Me", last_name: "Test" };
	const ownCard = card(person, "me1");
	assert.match(ownCard, /default-avatar\.png/);
	assert.match(ownCard, /data-has-yalemoji="true"/);
	for(const [personNetid, viewerNetid] of [["other1", "me1"], ["me1", undefined], [undefined, undefined]]) {
		const otherCard = card({ ...person, netid: personNetid }, viewerNetid);
		assert.doesNotMatch(otherCard, /default-avatar\.png/);
		assert.match(otherCard, /data-has-yalemoji="false"/);
	}
});

test("personal avatars still render for both the viewer and other people", () => {
	const person = { netid: "other1", first_name: "Other", last_name: "Test", yalemoji: {
		png_url: "https://example.com/avatar.png", background_url: "https://example.com/bg.svg",
	} };
	for(const viewerNetid of ["me1", "other1"]) {
		const html = card(person, viewerNetid);
		assert.match(html, /https:\/\/example\.com\/avatar\.png/);
		assert.match(html, /background-image:url\(&quot;https:\/\/example\.com\/bg\.svg&quot;\)/);
		assert.doesNotMatch(html, /default-avatar\.png/);
		assert.match(html, /data-has-yalemoji="true"/);
	}
});

test("private Yalemojis show their status icon and background", () => {
	for(const backgroundUrl of [undefined, "https://example.com/bg.svg"]) {
		const person = { netid: "hidden1", first_name: "Hidden", last_name: "Test", yalemoji: null, yalemoji_background_url: backgroundUrl,
			user_profile: { netid: "hidden1", show_yalemoji: false } };
		for(const viewer of ["hidden1", "other1", undefined]) {
			const html = card(person, viewer);
			assert.doesNotMatch(html, /avatar\.png|Expand .*Yalemoji/);
			if(backgroundUrl) {
				assert.match(html, /background-image:url\(&quot;https:\/\/example\.com\/bg\.svg&quot;\)/);
				assert.match(html, /class="yalemoji_status_icon"/);
				assert.match(html, /aria-expanded="false"/);
				assert.match(html, /role="tooltip"[^>]*>Has a Yalemoji<\/span>/);
				assert.match(html, /aria-hidden="true">Hidden has a Yalemoji/);
				assert.match(html, /data-has-yalemoji="true"/);
			} else {
				assert.doesNotMatch(html, /Yalemoji status|yalemoji_status_icon|bg\.svg/);
				assert.match(html, /data-has-yalemoji="false"/);
			}
			assert.match(html, /Person details/);
		}
	}
});

test("expanded status describes the Yalemoji and keeps the background visible", () => {
	const html = card({ first_name: "Alex", last_name: "Morgan",
		yalemoji: { png_url: "https://example.com/avatar.png", background_url: "https://example.com/bg.svg" } },
		undefined, { expanded: true });
	assert.match(html, /aria-expanded="true"/);
	assert.match(html, /<use href="\/icons\/yalemoji\.svg\?v=2#mark"/);
	assert.match(html, /<use href="\/icons\/yalemoji\.svg\?v=2#eyes"/);
	assert.match(html, /aria-describedby="[^"]+"/);
	assert.match(html, /aria-hidden="false">Alex has a Yalemoji/);
	assert.doesNotMatch(html, /role="tooltip"/);
	assert.doesNotMatch(html, /You should too!/);
	assert.match(html, /bg\.svg/);
	assert.doesNotMatch(html, /avatar\.png/);
});

test("the status invites viewers with a confirmed missing Yalemoji", () => {
	const person = { netid: "other1", first_name: "Alex", last_name: "Morgan",
		yalemoji: { png_url: "https://example.com/avatar.png" }, user_profile: { show_yalemoji: false } };
	assert.match(card(person, "me1", { viewerMissingYaleMoji: true }), /Alex has a Yalemoji\. You should too!/);
	assert.doesNotMatch(card(person, "other1", { viewerMissingYaleMoji: true }), /You should too!/);
});

test("local preview can simulate the status on a card with no avatar data", () => {
	const html = card({ netid: "demo1", first_name: "Alex", last_name: "Morgan" }, undefined, { previewHiddenYaleMoji: true });
	assert.match(html, /class="yalemoji_status_icon"/);
	assert.match(html, /Alex has a Yalemoji/);
	assert.doesNotMatch(html, /default-avatar\.png/);
});
