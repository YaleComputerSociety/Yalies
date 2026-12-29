import { ALLOWED_MAJORS } from "yalies-shared";
import { MAJOR_ABBREVIATIONS } from "./cardLabels";

function words(text: string) {
	return text.toLowerCase().match(/[a-z0-9]+/g)?.filter(word => word !== "and") ?? [];
}

const majorChoices = ALLOWED_MAJORS.map(major => {
	return choice(major, MAJOR_ABBREVIATIONS[major], ...(major === "Computer Science" ? ["cs"] : []));
});

function matchesInOrder(name: string, query: string) {
	let index = 0;
	for(const letter of name) {
		if(letter === query[index]) index++;
	}
	return index === query.length;
}

export function searchMajors(search: string) {
	return searchChoices(search, majorChoices);
}

export function choice(value: string, ...aliases: string[]) {
	return { value, labels: [value, ...aliases].map(name => words(name).join("")) };
}

export function searchChoices(search: string, choices: { value: string; labels: string[] }[]) {
	const terms = words(search);
	const query = terms.join("");
	if(!query) return search.trim() ? [] : choices.map(choice => choice.value);

	// Prefer exact names and acronyms, then prefixes, partial words and skipped letters.
	const ranked: string[][] = [[], [], [], []];
	for(const { value, labels } of choices) {
		if(labels.includes(query)) ranked[0].push(value);
		else if(labels.some(label => label.startsWith(query))) ranked[1].push(value);
		else if(terms.every(term => labels.some(label => label.includes(term)))) ranked[2].push(value);
		else if(query.length >= 4 && matchesInOrder(labels[0], query)) ranked[3].push(value);
	}
	return ranked.flat();
}
