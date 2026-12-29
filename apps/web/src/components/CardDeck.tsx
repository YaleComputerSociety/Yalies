"use client";

import { Children, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import styles from "./peoplegrid.module.scss";

// Keep the snap points stationary. Only the contents of each slot move, so a
// drag and a programmatic scroll use the same continuous progress, in reverse too.
function placeCards(slots: HTMLElement[], position: number, step: number, reduced: boolean) {
	const front = Math.round(position);
	slots.forEach((slot, i) => {
		const offset = i - position;
		const depth = Math.max(0, Math.min(2, offset));
		const exit = Math.max(0, -offset);
		const visible = offset > -1 && offset < 3;
		slot.inert = i !== front;
		slot.style.visibility = visible ? "visible" : "hidden";
		if(!visible) return;
		slot.style.zIndex = String(slots.length - i);
		slot.style.opacity = String(Math.min(1, 3 - offset));
		slot.style.setProperty("--pose",
			`translate3d(${-Math.max(0, offset) * step}px, ${-11 * depth}px, 0) ` +
			`rotate(${reduced ? 0 : -7 * exit}deg) scale(${1 - .047 * depth})`);
	});
}

export default function CardDeck({ title, children }: { title: string; children: ReactNode }) {
	const track = useRef<HTMLDivElement>(null);
	const [edges, setEdges] = useState({ start: true, end: true });
	const [index, setIndex] = useState(0);
	const cards = Children.toArray(children);
	useLayoutEffect(() => {
		const element = track.current!;
		const slots = Array.from(element.children) as HTMLElement[];
		const motion = matchMedia("(prefers-reduced-motion: reduce)");
		let step = 0;
		let stacked = false;
		const update = () => {
			const left = element.scrollLeft;
			const max = element.scrollWidth - element.clientWidth;
			const start = left < 2;
			const end = left >= max - 2;
			setEdges(previous => previous.start === start && previous.end === end ? previous : { start, end });
			if(!stacked || !step) return;
			const position = Math.min(slots.length - 1, Math.max(0, left / step));
			setIndex(Math.round(position));
			placeCards(slots, position, step, motion.matches);
		};
		const measure = () => {
			stacked = getComputedStyle(element).getPropertyValue("--columns").trim() === "1";
			step = slots.length > 1 ? slots[1].offsetLeft - slots[0].offsetLeft : element.clientWidth;
			if(!stacked) slots.forEach(slot => {
				slot.inert = false;
				slot.removeAttribute("style");
			});
			update();
		};
		const observer = new ResizeObserver(measure);
		observer.observe(element);
		element.addEventListener("scroll", update);
		measure();
		return () => {
			observer.disconnect();
			element.removeEventListener("scroll", update);
		};
	}, [children]);

	function move(direction: number) {
		const element = track.current!;
		const first = element.children[0] as HTMLElement;
		const second = element.children[1] as HTMLElement;
		if(!second) return;
		const step = second.offsetLeft - first.offsetLeft;
		const count = Math.max(1, Math.round(element.clientWidth / step));
		element.scrollTo({ left: (Math.round(element.scrollLeft / step) + direction * count) * step,
			behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
	}

	return <section className={styles.deck} aria-label={title}>
		<div className={styles.deck_heading}>
			<h2>{title}</h2>
			<span aria-live="polite" className={styles.position}>{index + 1} / {cards.length}</span>
			<button disabled={edges.start} aria-label={`Previous cards in ${title}`} onClick={() => move(-1)}>‹</button>
			<button disabled={edges.end} aria-label={`Next cards in ${title}`} onClick={() => move(1)}>›</button>
		</div>
		<div ref={track} className={`${styles.people_grid} ${styles.portrait} ${styles.track}`}>
			{Children.map(children, child => child ? <div className={styles.slot}>{child}</div> : null)}
		</div>
	</section>;
}
