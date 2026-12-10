import type { Person } from "yalies-shared";

export function appendPeopleBatch(previous: Person[], batch: Person[]): Person[] {
	const seenNetids = new Set(previous.map(person => person.netid));
	return [...previous, ...batch.filter(person => !person.netid || !seenNetids.has(person.netid))];
}
