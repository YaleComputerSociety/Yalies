// How many chips land on each line of a wrapping row, with a hair of tolerance for sub-pixel widths.
export function fillLines(widths: number[], room: number, gap: number) {
	const lines: number[] = [];
	let used = Infinity;
	for(const width of widths) {
		if(used + gap + width > room + 0.05) { lines.push(1); used = width; }
		else { lines[lines.length - 1]++; used += gap + width; }
	}
	return lines;
}

function permutations(items: number[]): number[][] {
	if(items.length < 2) return [items];
	return items.flatMap((item, i) => permutations(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]));
}

// Pairs that swapped places compared with the usual order.
function displacement(order: number[]) {
	return order.reduce((sum, item, i) => sum + order.slice(i + 1).filter(later => later < item).length, 0);
}

// Negative when a is better: fewer lines first, then more chips on the earliest lines.
function compareLines(a: number[], b: number[]) {
	if(a.length !== b.length) return a.length - b.length;
	const line = a.findIndex((count, i) => count !== b[i]);
	return line < 0 ? 0 : b[line] - a[line];
}

// Chips keep their usual order while they fit on two lines with company on the first.
// Otherwise use the best packing, choosing the order that moves chips the least.
export function chipOrder(widths: number[], room: number, gap: number) {
	const usual = widths.map((_, i) => i);
	let best = { order: usual, lines: fillLines(widths, room, gap), moved: 0 };
	if(best.lines.length < 2 || (best.lines.length === 2 && best.lines[0] > 1)) return usual;
	for(const order of permutations(usual)) {
		const lines = fillLines(order.map(i => widths[i]), room, gap);
		const moved = displacement(order);
		const difference = compareLines(lines, best.lines);
		if(difference < 0 || (difference === 0 && moved < best.moved)) best = { order, lines, moved };
	}
	return best.order;
}
