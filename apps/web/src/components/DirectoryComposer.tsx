"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { COLLEGE_SHIELDS } from "@/consts";
import { COLLEGE_ABBREVIATIONS } from "@/helpers/cardLabels";
import { searchExamples } from "@/helpers/searchExamples";
import { getProfile } from "@/hooks/useProfileCache";
import { carryPhrases, committedPhrases, editAnnotation, naturalSearch, replacePhrase, type Annotation, type Phrase } from "@/helpers/naturalSearch";
import { createPortal } from "react-dom";
import { US_STATES } from "yalies-shared";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faHouse, faCakeCandles, faGraduationCap, faBookmark, faUsers, faIdCard, faEnvelope } from "@fortawesome/free-solid-svg-icons";
import CourseTableIcon, { COURSETABLE_COLOR } from "./CourseTableIcon";
import MajorIcon, { majorColor } from "./MajorIcon";
import { usePopoverPosition } from "@/hooks/usePopoverPosition";
import styles from "./directorycomposer.module.scss";

// Shown only to someone who isn't in the directory. Everyone else sees searches about themselves.
const generalExamples = ["People in Berkeley", "People with a Yalemoji",
	"People not in Franklin", "September birthdays", "No Feb or Mar birthdays", "CS majors in BK"];
// Accent swatches from the bundled college shields, with darker gold for contrast.
const colors: Record<string, string> = {
	BF: "#e7141f", BK: "#ed1b2e", BR: "#00538d", DC: "#515961", ES: "#c4a200",
	GH: "#01549c", JE: "#00a47a", MC: "#ed1b2e", MY: "#00549d", PC: "#cba500",
	SM: "#009e6d", SY: "#00538d", TC: "#545861", TD: "#ed1b2e",
};

const accents: Partial<Record<Annotation["field"], string>> = {
	city: "var(--major-green)", city_state: "var(--major-green)",
	address_state: "var(--major-green)", address_country: "var(--major-green)",
	birth_date: "var(--major-brain)", year: "var(--major-gold)", friends: COURSETABLE_COLOR,
};
function accent({ field, value }: Annotation) {
	if(field === "major") return majorColor(value);
	return (field === "college" ? colors[COLLEGE_ABBREVIATIONS[value]] : accents[field]) ?? "var(--color-primary-light)";
}

// Splits the outline, as percentages of its length, by each term's share of the
// recognized characters. Short steps blend each color into the next.
function outlineSections(marks: Phrase[]) {
	const terms = marks.map(mark => ({ color: accent(mark), size: mark.to - mark.from }));
	// One color needs a faint side, or its movement would not show.
	if(terms.length < 2) {
		const color = terms[0]?.color ?? "var(--search-blue)";
		terms.splice(0, 1, { color, size: 1 }, { color: `color-mix(in oklab, ${color} 20%, var(--color-border))`, size: 1 });
	}
	const total = terms.reduce((sum, term) => sum + term.size, 0);
	const solid: { color: string; start: number; length: number }[] = [];
	const blends: typeof solid = [];
	const steps = Math.ceil(60 / terms.length);
	let start = 0;
	terms.forEach(({ color, size }, i) => {
		const next = terms[(i + 1) % terms.length];
		const length = size / total * 100;
		const blend = Math.min(length, next.size / total * 100, 16) / 2;
		solid.push({ color, start, length });
		for(let step = 0; step < steps; step++) {
			blends.push({
				color: `color-mix(in oklab, ${next.color} ${(step + .5) / steps * 100}%, ${color})`,
				start: start + length - blend + step * 2 * blend / steps, length: 2 * blend / steps,
			});
		}
		start += length;
	});
	// Draw the blends last, over the solid sections.
	return [...solid, ...blends];
}

const labels = {
	college: "college", major: "major", year: "class year", address_country: "home country",
	address_state: "home state", city: "home city", city_state: "city, state", birth_date: "birthday", name: "name",
	initials: "initials", netid: "NetID", upi: "UPI", email: "email", is_saved: "saved contacts",
	has_yalemoji: "people with a YaleMoji", suggested: "people you might know", friends: "CourseTable friends",
};

function filterLabel({ field, value }: Annotation) {
	if(value === "true") return labels[field];
	if(field === "address_state") value = US_STATES[value] ?? value;
	if(field === "birth_date") {
		value = value.split("..").map(date => {
			const [month, day] = date.split("-").map(Number);
			return new Date(2000, month - 1, day || 1).toLocaleDateString("en-US", { month: "long", day: day ? "numeric" : undefined });
		}).join(" to ");
	}
	return labels[field] + " “" + value + "”";
}

function FilterIcon({ mark }: { mark: Annotation }) {
	if(mark.field === "name" || mark.field === "initials") {
		return <svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2.6"
			strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			{mark.field === "name" ? <><circle cx="12" cy="7" r="4.7" /><path d="M3 21.7a9 7.2 0 0 1 18 0Z" /></>
				: <><circle cx="10.2" cy="10.2" r="7.7" /><path d="m16 16 6 6" /></>}
		</svg>;
	}
	if(mark.field === "has_yalemoji") return <i aria-hidden="true" className={styles.yalemoji} />;
	if(mark.field === "friends") return <CourseTableIcon />;
	if(mark.field === "major") return <MajorIcon major={mark.value} />;
	if(mark.field === "college") return <img alt="" src={COLLEGE_SHIELDS[COLLEGE_ABBREVIATIONS[mark.value]]} />;
	const icon = { city: faHouse, city_state: faHouse, address_state: faHouse, address_country: faHouse, year: faGraduationCap,
		birth_date: faCakeCandles, is_saved: faBookmark, suggested: faUsers,
		netid: faIdCard, upi: faIdCard, email: faEnvelope }[mark.field];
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
	let entering = 0;
	for(const mark of marks) {
		if(mark.from > cursor) fragment.append(text.slice(cursor, mark.from));
		const span = document.createElement("span");
		span.style.setProperty("--delay", entering * 70 + "ms");
		span.dataset.field = mark.field;
		span.dataset.key = [mark.field, mark.excluded, mark.field === "name" ? "" : mark.value].join(":");
		if(!previous.has(span.dataset.key)) {
			span.dataset.enter = "";
			entering++;
		}
		if(mark.excluded) span.dataset.excluded = "";
		span.style.setProperty("--accent", accent(mark));
		span.title = filterLabel(mark);
		const qualifier = (start: number, end: number) => {
			if(start >= end) return;
			const cue = document.createElement("strong");
			cue.textContent = text.slice(start, end);
			span.append(cue);
			return cue;
		};
		qualifier(mark.from, mark.valueStart);
		// The icon sits beside the term itself, after words such as "in" or "not from".
		let term: HTMLElement | undefined;
		if(mark.valueStart < mark.valueEnd) {
			term = document.createElement("i");
			term.textContent = text.slice(mark.valueStart, mark.valueEnd);
			span.append(term);
		}
		const rest = qualifier(mark.valueEnd, mark.to);
		term ??= rest;
		if(term) term.dataset.term = "";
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

function LandingExample({ text }: { text: string }) {
	const parts: ReactNode[] = [];
	let cursor = 0;
	for(const mark of committedPhrases(text)) {
		const start = mark.valueStart;
		const end = mark.valueEnd > start ? mark.valueEnd : mark.end;
		parts.push(text.slice(cursor, start), <span key={start} style={{ color: accent(mark) }}>
			<FilterIcon mark={mark} /><span style={{ textDecoration: mark.excluded ? "line-through" : undefined }}>{text.slice(start, end)}</span>
		</span>);
		cursor = end;
	}
	return <>{parts}{text.slice(cursor)}</>;
}

export default function DirectoryComposer({ landing = false, inNavbar, value, submitted, change, submit, busy, addAll, children }: {
	landing?: boolean;
	inNavbar: boolean;
	value: string;
	submitted: boolean;
	change: (text: string) => void;
	submit: (text: string) => void;
	busy: boolean;
	addAll: ReactNode;
	children: ReactNode;
}) {
	// Parse only a submitted search, or the text left behind when the box loses focus.
	const [settled, setSettled] = useState<string | null>(null);
	const evaluated = submitted || settled === value;
	const shown = useRef<{ text: string; marks: Phrase[] }>({ text: "", marks: [] });
	const marks = useMemo(() => evaluated ? committedPhrases(value)
		: carryPhrases(shown.current.marks, shown.current.text, value), [evaluated, value]);
	const issue = useMemo(() => evaluated ? naturalSearch(value).issue : null, [evaluated, value]);
	const [draft, setDraft] = useState("");
	const previousFlip = useRef<{ before: string; after: string; index: number } | null>(null);
	const trigger = useRef<HTMLButtonElement | null>(null);
	const popup = useRef<HTMLDivElement>(null);
	const [active, setActive] = useState<Phrase | null>(null);
	const position = usePopoverPosition(!!active, trigger, popup, 222, "start");
	const input = useRef<HTMLDivElement>(null);
	const drawerId = useId();
	const [expanded, setExpanded] = useState(false);
	const composing = useRef(false);
	// Empty until the profile loads, so a general example never flashes first.
	const [examples, setExamples] = useState<string[]>(landing ? generalExamples : []);
	const [index, setIndex] = useState(0);
	const example = examples[index % examples.length];
	useEffect(() => {
		if(landing) return;
		let current = true;
		void getProfile().then(profile => {
			if(!current || !input.current) return;
			const { clientWidth } = input.current;
			const fits = Math.floor(clientWidth / (parseFloat(getComputedStyle(input.current).fontSize) * .5));
			const personal = profile?.person ? searchExamples(profile.person, fits) : [];
			setExamples(personal.length ? personal : generalExamples);
		});
		return () => { current = false; };
	}, [landing]);
	const [shortcutKey, setShortcutKey] = useState("");
	useEffect(() => setShortcutKey(/Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘" : "Ctrl"), []);
	// Start ready to type. Phones hide the navbar box, so their keyboard stays closed.
	useEffect(() => {
		if(inNavbar && !value) input.current?.focus({ preventScroll: true });
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);
	// Keep the moving outline mounted until its colors finish fading out.
	const [progress, setProgress] = useState(busy);
	useEffect(() => {
		if(busy) { setProgress(true); return; }
		const timer = setTimeout(() => setProgress(false), 900);
		return () => clearTimeout(timer);
	}, [busy]);
	useLayoutEffect(() => {
		setActive(null);
		shown.current = { text: value, marks };
		const box = input.current!;
		if(!composing.current) decorate(box, value, marks);
		// Buttons sit outside the editable tree. Their hit targets follow the
		// first line of each decorated phrase through wrapping and resizing.
		const place = () => {
			const origin = box.getBoundingClientRect();
			const buttons = box.parentElement!.querySelectorAll<HTMLButtonElement>("[data-filter-icon]");
			box.querySelectorAll("span[data-field]").forEach((span, i) => {
				const rect = (span.querySelector("[data-term]") ?? span).getClientRects()[0];
				const button = buttons[i];
				if(!rect || !button) return;
				button.style.left = rect.left - origin.left + "px";
				button.style.top = rect.top - origin.top + rect.height / 2 + "px";
				button.style.setProperty("--delay", (span as HTMLElement).style.getPropertyValue("--delay"));
				button.toggleAttribute("data-enter", span.hasAttribute("data-enter"));
			});
		};
		place();
		// New terms open a gap for their icons, which moves everything after them.
		const started = performance.now();
		let frame = 0;
		const follow = () => {
			place();
			if(performance.now() - started < 1200) frame = requestAnimationFrame(follow);
		};
		if(box.querySelector("[data-enter]")) frame = requestAnimationFrame(follow);
		const resize = new ResizeObserver(place);
		resize.observe(box);
		document.fonts.addEventListener("loadingdone", place);
		return () => {
			cancelAnimationFrame(frame);
			resize.disconnect();
			document.fonts.removeEventListener("loadingdone", place);
		};
	}, [value, marks]);
	useEffect(() => {
		if(value || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
		const timer = setInterval(() => setIndex(i => i + 1), 3500);
		return () => clearInterval(timer);
	}, [value]);
	useEffect(() => {
		const shortcut = (event: KeyboardEvent) => {
			if(event.key === "Escape" && popup.current) {
				setActive(null);
				trigger.current?.focus();
			}
			else if(event.key === "Escape") setExpanded(false);
			if(!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
			event.preventDefault();
			input.current?.focus();
			if(input.current) window.getSelection()?.selectAllChildren(input.current);
		};
		const outside = (event: Event) => {
			if(!popup.current?.contains(event.target as Node) && !trigger.current?.contains(event.target as Node)) setActive(null);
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
		previousFlip.current = null;
		if(text === value) decorate(input.current!, text, marks);
		else change(text);
	}
	function insert(text: string) {
		change(text);
		input.current?.focus();
		requestAnimationFrame(() => {
			// Moving the caret would refocus the box if a search already released it.
			if(input.current && document.activeElement === input.current) window.getSelection()?.collapse(input.current, input.current.childNodes.length);
		});
	}
	function apply() {
		setSettled(value);
		if(naturalSearch(value).issue) return;
		setActive(null);
		submit(value.trimEnd());
		input.current?.blur();
	}
	function adjust(action: "remove" | "invert" | "save") {
		if(!active) return;
		const index = marks.indexOf(active);
		const last = previousFlip.current;
		const next = action === "save" ? replacePhrase(value, active, draft)
			: action === "invert" && last?.after === value && last.index === index ? last.before
				: editAnnotation(value, active, action);
		previousFlip.current = action === "invert" ? { before: value, after: next.trimEnd(), index } : null;
		setActive(null);
		setSettled(next.trimEnd());
		if(landing) change(next.trimEnd());
		else submit(next.trimEnd());
		// A new search releases the box. An emptied or invalid one is ready to edit.
		if(!next.trim() || naturalSearch(next).issue) input.current?.focus();
		else input.current?.blur();
	}
	const changed = active && draft !== value.slice(active.from, active.to);
	const sections = useMemo(() => outlineSections(marks), [marks]);
	return <div className={`${styles.composer} ${landing ? styles.landing : ""} ${inNavbar ? styles.in_navbar : ""}`}
		role="search" aria-busy={busy}>
		<div className={styles.line}>
			<div className={styles.body}>
				{!value && example && <span aria-hidden="true" key={example} className={styles.hint}>{landing ? <LandingExample text={example} /> : example}</span>}
				<div className={styles.editor} ref={input}
					role="searchbox" aria-label="Search Yalies"
					aria-keyshortcuts="Control+K Meta+K" contentEditable="plaintext-only" spellCheck={false}
					autoCapitalize="off" autoCorrect="off" onInput={edit}
					// React only types this hint on inputs. It labels the phone keyboard's return key.
					{...{ enterKeyHint: "search" }}
					onCompositionStart={() => { composing.current = true; }}
					onCompositionEnd={() => { composing.current = false; edit(); }}
					onBlur={() => {
						setSettled(value);
						// Safari keeps the caret here, and keeps typing here, until the selection goes too.
						// Leaving the window doesn't count: the box is still focused on return.
						const selection = window.getSelection();
						if(document.activeElement !== input.current && input.current?.contains(selection?.anchorNode ?? null)) selection?.removeAllRanges();
					}}
					onKeyDown={event => {
						if(composing.current || event.nativeEvent.isComposing) return;
						if(event.key === "Enter") {
							event.preventDefault();
							apply();
						} else if(event.key === "Tab" && !event.shiftKey && !value && example) {
							event.preventDefault();
							insert(example);
						}
					}} />
				{marks.map(mark => <button type="button" key={mark.start} data-filter-icon=""
					className={styles.icon} style={{ color: accent(mark) }} aria-label={"Edit " + filterLabel(mark)} aria-expanded={active === mark}
					onClick={event => {
						trigger.current = event.currentTarget;
						setDraft(value.slice(mark.from, mark.to));
						setActive(active === mark ? null : mark);
						requestAnimationFrame(() => popup.current?.focus({ preventScroll: true }));
					}}><FilterIcon mark={mark} /></button>)}
				{active && createPortal(<div ref={popup} tabIndex={-1} role="dialog" aria-label="Edit filter"
					className={styles.popup} style={position}>
					<header>
						<span style={{ color: accent(active) }}><FilterIcon mark={active} /></span>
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
							{active.field !== "suggested" && active.field !== "friends" && <button onClick={() => adjust("invert")}>Invert</button>}
							<button onClick={() => adjust("remove")}>Remove</button>
						</>}
					</div>
				</div>, document.body)}
			</div>
			{inNavbar && !value && shortcutKey && <span className={styles.shortcut} aria-hidden="true">
				<kbd>{shortcutKey}</kbd><kbd>K</kbd>
			</span>}
			{!landing && !inNavbar && !value && <span className={styles.tool} data-search-hint="" aria-hidden="true"
				onClick={() => input.current?.focus()}>
				<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></svg>
			</span>}
			{value && <button type="button" className={styles.tool} aria-label="Clear search" onClick={() => {
				if(landing) change("");
				else submit("");
				input.current?.focus();
			}}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
			</button>}
			{landing && <button type="button" className={`${styles.tool} ${styles.launch}`} aria-label="Search with Yale CAS" onClick={apply}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
			</button>}
			{!inNavbar && (addAll || children) && <button type="button" className={styles.tool} aria-label="Directory options"
				aria-expanded={expanded} aria-controls={drawerId} onClick={() => setExpanded(!expanded)}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
			</button>}
			{(busy || progress) && <svg className={styles.outline} data-done={!busy || undefined} aria-hidden="true">
				{sections.map(({ color, start, length }, i) => <rect key={i} pathLength={100} style={{
					stroke: color, strokeDasharray: `${length + .2}px ${99.8 - length}px`, "--start": `${start}px`,
				} as CSSProperties} />)}
			</svg>}
		</div>
		{issue && <p className={styles.issue} role="status">{issue}</p>}
		<div id={drawerId} className={styles.drawer} data-open={expanded || undefined}>
			<div className={styles.options}>
				{addAll}
				{children}
			</div>
		</div>
	</div>;
}
