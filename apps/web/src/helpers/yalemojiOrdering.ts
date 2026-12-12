import type { Person } from "yalies-shared";

export function appendPeopleBatch(previous: Person[], batch: Person[]): Person[] {
	const seenNetids = new Set(previous.map(person => person.netid));
	return [...previous, ...batch.filter(person => !person.netid || !seenNetids.has(person.netid))];
}

// Keep server ordering for ties, including when more pages arrive after a failed load.
export function orderByPhoto(people: Person[], failed?: ReadonlySet<string>): Person[] {
	if(!failed?.size && people.every(person => person.image?.trim())) return people;
	const rank = (person: Person) => {
		const tier = person.yalemoji?.png_url ? 0 : person.yalemoji_background_url ? 1 : 2;
		return tier * 2 + Number(!person.image?.trim() || failed?.has(person.image) === true);
	};
	return [...people].sort((a, b) => rank(a) - rank(b));
}

export type ResultPerson = Person & { revealIndex?: number };

// A slow host must not block the entire page. Unconfirmed photos can still load
// in their cards, but late failures never reshuffle an already visible batch.
export async function prepareResults(batch: Person[], signal?: AbortSignal): Promise<ResultPerson[]> {
	const urls = Array.from(new Set(batch.map(person => person.image).filter((url): url is string => !!url?.trim())));
	const failed = new Set<string>();
	await Promise.all(urls.map(url => new Promise<void>(resolve => {
		if(signal?.aborted) return resolve();
		const image = new Image();
		const finish = () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancel);
			image.onload = image.onerror = null;
			resolve();
		};
		const cancel = () => {
			finish();
			image.removeAttribute("src");
		};
		const timer = setTimeout(finish, 1500);
		signal?.addEventListener("abort", cancel, { once: true });
		image.onload = finish;
		image.onerror = () => { failed.add(url); finish(); };
		image.src = url;
	})));
	return orderByPhoto(batch, failed).map((person, revealIndex) => ({
		...person,
		image: person.image && failed.has(person.image) ? undefined : person.image,
		revealIndex,
	}));
}
