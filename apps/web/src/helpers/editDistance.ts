// Restrict correction to a unique closest dictionary value with explicit
// context. Long words can absorb two edits, short codes must match exactly.
export function distance(a: string, b: string, limit: number, sameStart = true) {
	if(Math.abs(a.length - b.length) > limit || (sameStart && a[0] !== b[0])) return limit + 1;
	let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
	let older = previous;
	for(let i = 1; i <= a.length; i++) {
		const row = [i];
		for(let j = 1; j <= b.length; j++) {
			row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + Number(a[i - 1] !== b[j - 1]));
			if(i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
				row[j] = Math.min(row[j], older[j - 2] + 1);
			}
		}
		if(Math.min(...row) > limit) return limit + 1;
		older = previous;
		previous = row;
	}
	return previous[b.length];
}
