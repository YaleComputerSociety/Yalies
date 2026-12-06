import type { Person } from "yalies-shared";

function hasYaleMoji(person: Person) {
	return person.user_profile?.show_yalemoji !== false && Boolean(person.yalemoji?.png_url);
}

// Stable partitions keep the API's proximity ranking within each group.
export function prioritizeYaleMojis(people: Person[]): Person[] {
	return [...people.filter(hasYaleMoji), ...people.filter(person => !hasYaleMoji(person))];
}

export function appendPeopleBatch(previous: Person[], batch: Person[], randomBrowse: boolean): Person[] {
	const seenNetids = new Set(previous.map(person => person.netid));
	const newPeople = batch.filter(person => !person.netid || !seenNetids.has(person.netid));
	// Sort only new results so infinite scrolling preserves the visible order.
	const orderedBatch = randomBrowse ? spreadYaleMojis(newPeople) : prioritizeYaleMojis(newPeople);
	return [...previous, ...orderedBatch];
}

// Apply to each incoming browse batch so loading more never moves earlier cards.
export function spreadYaleMojis(people: Person[]): Person[] {
	const avatars = people.filter(hasYaleMoji);
	if(avatars.length === 0) return [...people];
	const others = people.filter(person => !hasYaleMoji(person));
	const gap = Math.min(3, others.length / avatars.length);
	const ordered: Person[] = [];
	let nextOther = 0;
	for(let index = 0; index < avatars.length; index++) {
		ordered.push(avatars[index]);
		const end = Math.ceil((index + 1) * gap);
		while(nextOther < end) ordered.push(others[nextOther++]);
	}
	return [...ordered, ...others.slice(nextOther)];
}
