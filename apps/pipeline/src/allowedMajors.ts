import { decode } from "html-entities";

import { ALLOWED_MAJORS } from "yalies-shared";

export { ALLOWED_MAJORS };

const allowedMajors = new Set(ALLOWED_MAJORS);

// Decode transport escaping and trim only; never guess from substrings or aliases.
export function normalizeAllowedMajor(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const major = decode(value.trim()).trim();
	return allowedMajors.has(major) ? major : undefined;
}

export function findStudentsWithInvalidMajor<T extends { major?: unknown }>(students: T[]): T[] {
	return students.filter(({ major }) => {
		if (major === undefined || major === null) return false;
		if (typeof major === "string" && major.trim() === "") return false;
		return normalizeAllowedMajor(major) === undefined;
	});
}
