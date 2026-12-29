"use client";

import { Children, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { chipOrder, fillLines } from "@/helpers/chipOrder";

const MIN_FIT = 0.6;

// Wraps up to four keyed chips. Each child must render exactly one element.
// Sets --fit on the parent card, the largest scale at which its name and chips fit
// around the fixed photo. Order and scale are chosen together from full size, so the
// result never depends on what is currently shown.
export default function ChipRow({ children, className }: { children: ReactNode; className?: string }) {
	const row = useRef<HTMLDivElement>(null);
	const chips = Children.toArray(children);
	const usual = chips.map((_, i) => i);
	const [saved, setSaved] = useState<number[]>(usual);
	const order = saved.length === chips.length ? saved : usual;
	const orderKey = order.join();
	useLayoutEffect(() => {
		const element = row.current;
		const card = element?.parentElement;
		if(!element || !card) return;
		const shown = orderKey ? orderKey.split(",").map(Number) : [];
		const arrange = () => {
			const items = Array.from(element.children) as HTMLElement[];
			if(items.length !== shown.length) return;
			// Computed sizes ignore the scaling used by stacked mobile decks.
			const size = (item: Element, property: string) => parseFloat(getComputedStyle(item).getPropertyValue(property)) || 0;
			const others = Array.from(card.children).filter(child => child !== element) as HTMLElement[];
			const measure = (fit: number) => {
				card.style.setProperty("--fit", String(fit));
				const widths: number[] = [];
				items.forEach((item, i) => { widths[shown[i]] = size(item, "width"); });
				const width = size(element, "width");
				const gap = size(element, "column-gap");
				const next = chipOrder(widths, width, gap);
				const lines = fillLines(next.map(i => widths[i]), width, gap).length;
				const height = lines * Math.max(0, ...items.map(item => item.offsetHeight)) + Math.max(0, lines - 1) * gap;
				const room = card.clientHeight - size(card, "padding-top") - size(card, "padding-bottom")
					- others.reduce((sum, item) => sum + item.offsetHeight + size(item, "margin-top") + size(item, "margin-bottom"), 0);
				return { next, fits: height <= room };
			};
			let fit = 1;
			let result = measure(fit);
			while(!result.fits && fit > MIN_FIT) {
				fit = Math.max(MIN_FIT, Math.round((fit - 0.03) * 100) / 100);
				result = measure(fit);
			}
			if(result.next.join() !== orderKey) setSaved(result.next);
		};
		const observer = new ResizeObserver(arrange);
		observer.observe(element);
		Array.from(element.children).forEach(item => observer.observe(item));
		arrange();
		return () => observer.disconnect();
	}, [children, orderKey]);
	return <div ref={row} className={className}>{order.map(i => chips[i])}</div>;
}
