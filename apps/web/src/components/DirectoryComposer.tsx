"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { COLLEGE_SHIELDS } from "@/consts";
import { COLLEGE_ABBREVIATIONS } from "@/helpers/cardLabels";
import { naturalSearch } from "@/helpers/naturalSearch";
import styles from "./directorycomposer.module.scss";

const examples = ["People in Berkeley", "People I might know", "People with a Yalemoji",
	"People not in Franklin", "September birthdays", "No Mar", "CS majors in BK"];
// Accent swatches from the bundled college shields, with darker gold for contrast.
const colors: Record<string, string> = {
	BF: "#e7141f", BK: "#ed1b2e", BR: "#00538d", DC: "#515961", ES: "#c4a200",
	GH: "#01549c", JE: "#00a47a", MC: "#ed1b2e", MY: "#00549d", PC: "#cba500",
	SM: "#009e6d", SY: "#00538d", TC: "#545861", TD: "#ed1b2e",
};

// Use text offsets, not DOM node references, so inserting a crest or removing
// a decoration does not move the caret. Decorations contain no editable text.
function decorate(box: HTMLElement, text: string) {
	const selection = window.getSelection();
	const editing = document.activeElement === box && selection && box.contains(selection.anchorNode);
	function offset(node: Node | null, index: number) {
		const range = document.createRange();
		range.selectNodeContents(box);
		if(node && box.contains(node)) range.setEnd(node, index);
		return Math.min(text.length, range.toString().length);
	}
	const anchor = editing ? offset(selection.anchorNode, selection.anchorOffset) : 0;
	const focus = editing ? offset(selection.focusNode, selection.focusOffset) : 0;
	const previous = new Set(Array.from(box.querySelectorAll("span"), span => span.dataset.key));
	const fragment = document.createDocumentFragment();
	let cursor = 0;
	for(const mark of naturalSearch(text).marks) {
		if(mark.start > cursor) fragment.append(text.slice(cursor, mark.start));
		const span = document.createElement("span");
		span.dataset.field = mark.field;
		span.dataset.key = [mark.start, mark.field, mark.excluded, mark.field === "name" ? "" : mark.value].join(":");
		if(!previous.has(span.dataset.key)) span.dataset.enter = "";
		if(mark.excluded) span.dataset.excluded = "";
		const code = mark.field === "college" ? COLLEGE_ABBREVIATIONS[mark.value] : null;
		if(code && COLLEGE_SHIELDS[code]) {
			span.style.setProperty("--accent", colors[code]);
			span.style.setProperty("--crest", `url("${COLLEGE_SHIELDS[code]}")`);
		}
		span.title = (mark.excluded ? "Exclude " : "") + (mark.value === "true" ? mark.field.replace(/_/g, " ") : mark.value);
		span.textContent = text.slice(mark.start, mark.end);
		fragment.append(span);
		cursor = mark.end;
	}
	if(cursor < text.length) fragment.append(text.slice(cursor));
	box.replaceChildren(fragment);
	function point(target: number): [Node, number] {
		const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
		for(let node = walker.nextNode(); node; node = walker.nextNode()) {
			const length = node.textContent!.length;
			if(target <= length) return [node, target];
			target -= length;
		}
		return [box, box.childNodes.length];
	}
	if(editing) selection.setBaseAndExtent(...point(anchor), ...point(focus));
}

export default function DirectoryComposer({ value, change, submit, busy, children }: {
	value: string;
	change: (text: string) => void;
	submit: (text: string) => void;
	busy: boolean;
	children: ReactNode;
}) {
	const input = useRef<HTMLDivElement>(null);
	const menu = useRef<HTMLDetailsElement>(null);
	const composing = useRef(false);
	const [example, setExample] = useState(0);
	const [focused, setFocused] = useState(false);
	useLayoutEffect(() => {
		if(!composing.current) decorate(input.current!, value);
	}, [value]);
	useEffect(() => {
		if(value || focused || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const timer = setInterval(() => setExample(i => (i + 1) % examples.length), 3500);
		return () => clearInterval(timer);
	}, [value, focused]);
	useEffect(() => {
		const shortcut = (event: KeyboardEvent) => {
			if(event.key === "Escape" && menu.current && !menu.current.querySelector("dialog[open]")) menu.current.open = false;
			if(!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
			event.preventDefault();
			input.current?.focus();
			if(input.current) window.getSelection()?.selectAllChildren(input.current);
		};
		const outside = (event: Event) => {
			if(menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
		};
		document.addEventListener("pointerdown", outside);
		window.addEventListener("keydown", shortcut);
		return () => {
			document.removeEventListener("pointerdown", outside);
			window.removeEventListener("keydown", shortcut);
		};
	}, []);
	function edit() {
		if(composing.current) return;
		const text = (input.current?.textContent ?? "").replace(/[\r\n\u00a0]/g, " ").slice(0, 200);
		if(text === value) decorate(input.current!, text);
		else change(text);
	}
	return <div className={styles.composer} role="search" aria-busy={busy}>
		<button type="button" aria-label="Search" className={styles.search} onClick={() => submit(value)}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
				<circle cx="10" cy="10" r="7" /><path d="m15.5 15.5 5 5" />
			</svg>
		</button>
		<div className={styles.body}>
			{!value && <span aria-hidden="true" key={example} className={styles.hint}>{examples[example]}</span>}
			<div className={styles.editor} ref={input} role="searchbox" aria-label="Search Yalies"
				aria-keyshortcuts="Control+K Meta+K" contentEditable="plaintext-only" spellCheck={false}
				autoCapitalize="off" autoCorrect="off" onInput={edit}
				onCompositionStart={() => { composing.current = true; }}
				onCompositionEnd={() => { composing.current = false; edit(); }}
				onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
				onKeyDown={event => {
					if(composing.current || event.nativeEvent.isComposing) return;
					if(event.key === "Enter") {
						event.preventDefault();
						submit(value);
						input.current?.blur();
					} else if(event.key === "Tab" && !event.shiftKey && !value) {
						event.preventDefault();
						change(examples[example]);
						requestAnimationFrame(() => {
							if(input.current) window.getSelection()?.collapse(input.current, input.current.childNodes.length);
						});
					}
				}} />
		</div>
		{value && <button className={styles.clear} aria-label="Clear search" onClick={() => {
			submit("");
			input.current?.focus();
		}}>×</button>}
		<details ref={menu} className={styles.options}>
			<summary aria-label="Directory options">•••</summary>
			<div className={styles.menu} onClick={event => {
				if((event.target as Element).closest("a, button:not([aria-expanded])") && !menu.current?.querySelector("dialog[open]")) {
					menu.current!.open = false;
				}
			}}>{children}</div>
		</details>
	</div>;
}
