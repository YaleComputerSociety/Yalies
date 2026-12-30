// Respellings made since the page loaded. Typing a word again after it was
// fixed means the fix was wrong, so the same one is never made twice.
const made = new Set<string>();
const key = (typed: string, word: string) => typed.toLowerCase() + "→" + word.toLowerCase();

export function wasRespelled(typed: string, word: string): boolean {
	if(made.has(key(typed, word))) return true;
	const from = typed.split(" ");
	const to = word.split(" ");
	return from.length > 1 && from.length === to.length
		&& from.some((part, i) => part !== to[i] && made.has(key(part, to[i])));
}

export function rememberRespelling(typed: string, word: string) {
	made.add(key(typed, word));
}

export function matchCase(typed: string, word: string) {
	if(typed.length > 1 && typed === typed.toUpperCase()) return word.toUpperCase();
	return typed[0] === typed[0].toLowerCase() ? word : word.replace(/(^| )(\S)/g, start => start.toUpperCase());
}
