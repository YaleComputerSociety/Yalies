"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { COLLEGE_SHIELDS } from "@/consts";
import { COLLEGE_ABBREVIATIONS } from "@/helpers/cardLabels";
import { acceptPrediction, committedPhrases, editAnnotation, naturalSearch, prediction, replacePhrase, type Annotation, type Phrase } from "@/helpers/naturalSearch";
import { createPortal } from "react-dom";
import { US_STATES } from "yalies-shared";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faHouse, faCakeCandles, faGraduationCap, faBookmark, faUsers, faIdCard } from "@fortawesome/free-solid-svg-icons";
import MajorIcon, { majorColor } from "./MajorIcon";
import { usePopoverPosition } from "@/hooks/usePopoverPosition";
import styles from "./directorycomposer.module.scss";

const examples = ["People in Berkeley", "People I might know", "People with a Yalemoji",
	"People not in Franklin", "September birthdays", "No Mar", "CS majors in BK"];
// Accent swatches from the bundled college shields, with darker gold for contrast.
const colors: Record<string, string> = {
	BF: "#e7141f", BK: "#ed1b2e", BR: "#00538d", DC: "#515961", ES: "#c4a200",
	GH: "#01549c", JE: "#00a47a", MC: "#ed1b2e", MY: "#00549d", PC: "#cba500",
	SM: "#009e6d", SY: "#00538d", TC: "#545861", TD: "#ed1b2e",
};

const labels = {
	college: "college", major: "major", year: "class year", address_country: "home country",
	address_state: "home state", city_state: "city, state", birth_date: "birthday", name: "name",
	initials: "initials", netid: "NetID", upi: "UPI", is_saved: "saved contacts",
	has_yalemoji: "people with a YaleMoji", suggested: "people you might know",
};

function filterLabel({ field, value }: Annotation) {
	if(value === "true") return labels[field];
	if(field === "address_state") value = US_STATES[value] ?? value;
	if(field === "birth_date") {
		const [month, day] = value.split("-").map(Number);
		value = new Date(2000, month - 1, day || 1).toLocaleDateString("en-US", { month: "long", day: day ? "numeric" : undefined });
	}
	return labels[field] + " “" + value + "”";
}

function FilterIcon({ mark }: { mark: Annotation }) {
	if(mark.field === "name" || mark.field === "initials") return <b aria-hidden="true">{mark.field === "name" ? "Aa" : "AA"}</b>;
	if(mark.field === "has_yalemoji") return <i aria-hidden="true" className={styles.yalemoji} />;
	if(mark.field === "major") return <MajorIcon major={mark.value} />;
	if(mark.field === "college") return <img alt="" src={COLLEGE_SHIELDS[COLLEGE_ABBREVIATIONS[mark.value]]} />;
	const icon = { city_state: faHouse, address_state: faHouse, address_country: faHouse, year: faGraduationCap,
		birth_date: faCakeCandles, is_saved: faBookmark, suggested: faUsers,
		netid: faIdCard, upi: faIdCard }[mark.field];
	return <FontAwesomeIcon icon={icon} />;
}

// Use text offsets, not DOM node references, so inserting a crest or removing
// a decoration does not move the caret. Decorations contain no editable text.
function decorate(box: HTMLElement, text: string, marks: Phrase[]) {
	const selection = window.getSelection();
	const editing = document.activeElement === box && selection && box.contains(selection.anchorNode);
	function offset(node: Node | null, index: number) {
		const range = document.createRange();
		range.selectNodeContents(box);
		if(node && box.contains(node)) {
			// Safari can report a caret offset past the end after the children change.
			const length = node.nodeType === Node.TEXT_NODE ? node.textContent!.length : node.childNodes.length;
			range.setEnd(node, Math.min(index, length));
		}
		return Math.min(text.length, range.toString().length);
	}
	const anchor = editing ? offset(selection.anchorNode, selection.anchorOffset) : 0;
	const focus = editing ? offset(selection.focusNode, selection.focusOffset) : 0;
	const previous = new Set(Array.from(box.querySelectorAll("span"), span => span.dataset.key));
	const fragment = document.createDocumentFragment();
	let cursor = 0;
	for(const mark of marks) {
		if(mark.from > cursor) fragment.append(text.slice(cursor, mark.from));
		const span = document.createElement("span");
		span.dataset.field = mark.field;
		span.dataset.key = [mark.start, mark.field, mark.excluded, mark.field === "name" ? "" : mark.value].join(":");
		if(!previous.has(span.dataset.key)) span.dataset.enter = "";
		if(mark.excluded) span.dataset.excluded = "";
		const code = mark.field === "college" ? COLLEGE_ABBREVIATIONS[mark.value] : null;
		if(code) span.style.setProperty("--accent", colors[code]);
		if(mark.field === "major") span.style.setProperty("--accent", majorColor(mark.value));
		span.title = filterLabel(mark);
		const qualifier = (start: number, end: number) => {
			if(start >= end) return;
			const cue = document.createElement("strong");
			cue.textContent = text.slice(start, end);
			span.append(cue);
		};
		qualifier(mark.from, mark.valueStart);
		if(mark.valueStart < mark.valueEnd) span.append(text.slice(mark.valueStart, mark.valueEnd));
		qualifier(mark.valueEnd, mark.to);
		fragment.append(span);
		cursor = mark.to;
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

export default function DirectoryComposer({ value, submitted, change, submit, busy, addAll, children }: {
	value: string;
	submitted: boolean;
	change: (text: string) => void;
	submit: (text: string) => void;
	busy: boolean;
	addAll: ReactNode;
	children: ReactNode;
}) {
	const parsed = useMemo(() => naturalSearch(value), [value]);
	const suffix = useMemo(() => prediction(value, parsed), [value, parsed]);
	const complete = submitted ? value : value.replace(/\S+$/, "");
	const marks = useMemo(() => committedPhrases(complete, true), [complete]);
	const [showIssue, setShowIssue] = useState(false);
	const [draft, setDraft] = useState("");
	const previousFlip = useRef<{ before: string; after: string; index: number } | null>(null);
	const trigger = useRef<HTMLButtonElement | null>(null);
	const popup = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState<Phrase | null>(null);
	const position = usePopoverPosition(!!active, trigger, popup, 222, "start");
	const input = useRef<HTMLDivElement>(null);
	const menu = useRef<HTMLDetailsElement>(null);
	const composing = useRef(false);
	const [example, setExample] = useState(0);
	const [focused, setFocused] = useState(false);
	useLayoutEffect(() => {
		setActive(null);
		const box = input.current!;
		if(!composing.current) decorate(box, value, marks);
		// Buttons sit outside the editable tree. Their hit targets follow the
		// first line of each decorated phrase through wrapping and resizing.
		const place = () => {
			const origin = box.getBoundingClientRect();
			const buttons = box.parentElement!.querySelectorAll<HTMLButtonElement>("[data-filter-icon]");
			box.querySelectorAll("span[data-field]").forEach((span, i) => {
				const rect = span.getClientRects()[0];
				const button = buttons[i];
				if(!rect || !button) return;
				button.style.left = rect.left - origin.left + "px";
				button.style.top = rect.top - origin.top + rect.height / 2 - 1.5 + "px";
				button.style.color = getComputedStyle(span).getPropertyValue("--accent");
			});
		};
		place();
		const resize = new ResizeObserver(place);
		resize.observe(box);
		document.fonts.addEventListener("loadingdone", place);
		return () => {
			resize.disconnect();
			document.fonts.removeEventListener("loadingdone", place);
		};
	}, [value, marks]);
	useEffect(() => {
		if(value || focused || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const timer = setInterval(() => setExample(i => (i + 1) % examples.length), 3500);
		return () => clearInterval(timer);
	}, [value, focused]);
	useEffect(() => {
		const shortcut = (event: KeyboardEvent) => {
			if(event.key === "Escape" && popup.current) {
				setActive(null);
				trigger.current?.focus();
			}
			if(event.key === "Escape" && menu.current && !menu.current.querySelector("dialog[open]")) menu.current.open = false;
			if(!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
			event.preventDefault();
			input.current?.focus();
			if(input.current) window.getSelection()?.selectAllChildren(input.current);
		};
		const outside = (event: Event) => {
			if(!popup.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setActive(null);
			if(event.type === "pointerdown" && menu.current && !menu.current.contains(event.target as Node)) menu.current.open = false;
		};
		document.addEventListener("pointerdown", outside);
		document.addEventListener("focusin", outside);
		window.addEventListener("keydown", shortcut);
		return () => {
			document.removeEventListener("pointerdown", outside);
			document.removeEventListener("focusin", outside);
			window.removeEventListener("keydown", shortcut);
		};
	}, []);
	function edit() {
		if(composing.current) return;
		const text = (input.current?.textContent ?? "").replace(/[\r\n\u00a0]/g, " ").slice(0, 200);
		setShowIssue(false);
		previousFlip.current = null;
		if(text === value) decorate(input.current!, text, marks);
		else change(text);
	}
	function apply() {
		if(parsed.issue) { setShowIssue(true); return; }
		setActive(null);
		submit(acceptPrediction(value));
		input.current?.blur();
	}
	function adjust(action: "remove" | "invert" | "save") {
		if(!active) return;
		const index = marks.indexOf(active);
		const last = previousFlip.current;
		const next = action === "save" ? replacePhrase(complete, active, draft)
			: action === "invert" && last?.after === complete && last.index === index ? last.before
				: editAnnotation(complete, active, action);
		previousFlip.current = action === "invert" ? { before: complete, after: next, index } : null;
		setActive(null);
		// Editing a committed tag should never submit the partial word after it.
		const pending = value.slice(complete.length);
		if(pending) change([next.trimEnd(), pending].filter(Boolean).join(" "));
		else submit(next.trimEnd());
		input.current?.focus();
	}
	const changed = active && draft !== value.slice(active.from, active.to);
	return <div className={styles.composer} role="search" aria-busy={busy}>
		<div className={styles.line}>
			<button type="button" aria-label="Focus search" className={styles.search} onClick={() => input.current?.focus()}>
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
					<circle cx="10" cy="10" r="7" /><path d="m15.5 15.5 5 5" />
				</svg>
			</button>
			<div className={styles.body}>
				{!value && <span aria-hidden="true" key={example} className={styles.hint}>{examples[example]}</span>}
				<div className={styles.editor} ref={input}
					data-suggestion={focused && !submitted && suffix ? (/\s$/.test(value) || suffix === "ials" ? "" : " ") + suffix : undefined} role="searchbox" aria-label="Search Yalies"
					aria-keyshortcuts="Control+K Meta+K" contentEditable="plaintext-only" spellCheck={false}
					autoCapitalize="off" autoCorrect="off" onInput={edit}
					onCompositionStart={() => { composing.current = true; }}
					onCompositionEnd={() => { composing.current = false; edit(); }}
					onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
					onKeyDown={event => {
						if(composing.current || event.nativeEvent.isComposing) return;
						if(event.key === "Enter") {
							event.preventDefault();
							apply();
						} else if(event.key === "Tab" && !event.shiftKey && (!value || suffix)) {
							event.preventDefault();
							change(value ? acceptPrediction(value) : examples[example]);
							requestAnimationFrame(() => {
								if(input.current) window.getSelection()?.collapse(input.current, input.current.childNodes.length);
							});
						}
					}} />
				{marks.map(mark => <button type="button" key={mark.start} data-filter-icon=""
					className={styles.icon} aria-label={"Edit " + filterLabel(mark)} aria-expanded={active === mark}
					onClick={event => {
						trigger.current = event.currentTarget;
						setDraft(value.slice(mark.from, mark.to));
						setActive(active === mark ? null : mark);
						requestAnimationFrame(() => popup.current?.focus({ preventScroll: true }));
					}}><FilterIcon mark={mark} /></button>)}
				{active && createPortal(<div ref={popup} tabIndex={-1} role="dialog" aria-label="Edit filter"
					className={styles.popup} style={position}>
					<header>
						<span style={{ color: trigger.current?.style.color }}><FilterIcon mark={active} /></span>
						<p>{active.excluded ? "Excluding " : "Searching for "}{filterLabel(active)}</p>
					</header>
					<input aria-label="Filter phrase" value={draft} autoComplete="off"
						maxLength={200 - value.length + active.to - active.from}
						onChange={event => setDraft(event.target.value)}
						onKeyDown={event => {
							if(event.key === "Enter" && !event.nativeEvent.isComposing && draft.trim()) adjust("save");
						}} />
					<div>
						{changed ? <>
							<button onClick={() => setDraft(value.slice(active.from, active.to))}>Cancel</button>
							<button disabled={!draft.trim()} onClick={() => adjust("save")}>Save</button>
						</> : <>
							{active.field !== "suggested" && <button onClick={() => adjust("invert")}>Invert</button>}
							<button onClick={() => adjust("remove")}>Remove</button>
						</>}
					</div>
				</div>, document.body)}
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
		</div>
		{parsed.issue && (showIssue || complete === value) && <p className={styles.issue} role="status">{parsed.issue}</p>}
		<div className={styles.actions}>
			{addAll}
			<button type="button" className={styles.go} disabled={!!parsed.issue && (showIssue || complete === value)} onClick={apply}>Search</button>
		</div>
	</div>;
}
