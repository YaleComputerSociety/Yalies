import { ALLOWED_MAJORS } from "yalies-shared";
import { MAJOR_ABBREVIATIONS } from "./cardLabels";

function words(text: string) {
	return text.toLowerCase().match(/[a-z0-9]+/g)?.filter(word => word !== "and") ?? [];
}

const choices = ALLOWED_MAJORS.map(major => {
	const labels = [words(major).join(""), words(MAJOR_ABBREVIATIONS[major]).join("")];
	if(major === "Computer Science") labels.push("cs");
	return { major, labels };
});

function matchesInOrder(name: string, query: string) {
	let index = 0;
	for(const letter of name) {
		if(letter === query[index]) index++;
	}
	return index === query.length;
}

export function searchMajors(search: string) {
	const terms = words(search);
	const query = terms.join("");
	if(!query) return search.trim() ? [] : ALLOWED_MAJORS;

	// Prefer exact names and acronyms, then prefixes, partial words and skipped letters.
	const ranked: string[][] = [[], [], [], []];
	for(const { major, labels } of choices) {
		if(labels.includes(query)) ranked[0].push(major);
		else if(labels.some(label => label.startsWith(query))) ranked[1].push(major);
		else if(terms.every(term => labels.some(label => label.includes(term)))) ranked[2].push(major);
		else if(query.length >= 4 && matchesInOrder(labels[0], query)) ranked[3].push(major);
	}
	return ranked.flat();
}
