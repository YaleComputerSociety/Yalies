"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import styles from "./peoplegrid.module.scss";

export default function CardDeck({ title, children }: { title: string; children: ReactNode }) {
	const track = useRef<HTMLDivElement>(null);
	const [edges, setEdges] = useState({ start: true, end: true });
	useEffect(() => {
		const element = track.current!;
		const update = () => setEdges({
			start: element.scrollLeft < 2,
			end: element.scrollLeft + element.clientWidth >= element.scrollWidth - 2,
		});
		const observer = new ResizeObserver(update);
		observer.observe(element);
		element.addEventListener("scroll", update);
		update();
		return () => {
			observer.disconnect();
			element.removeEventListener("scroll", update);
		};
	}, [children]);

	function move(direction: number) {
		const element = track.current!;
		const step = element.children[1]?.getBoundingClientRect().left - element.children[0]?.getBoundingClientRect().left;
		if(!step) return;
		const count = Math.max(1, Math.round(element.clientWidth / step));
		element.scrollBy({ left: direction * count * step,
			behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
	}

	return <section className={styles.deck} aria-label={title}>
		<div className={styles.deck_heading}>
			<h2>{title}</h2>
			<button disabled={edges.start} aria-label={`Previous cards in ${title}`} onClick={() => move(-1)}>‹</button>
			<button disabled={edges.end} aria-label={`Next cards in ${title}`} onClick={() => move(1)}>›</button>
		</div>
		<div ref={track} className={`${styles.people_grid} ${styles.portrait} ${styles.track}`}>
			{children}
		</div>
	</section>;
}
