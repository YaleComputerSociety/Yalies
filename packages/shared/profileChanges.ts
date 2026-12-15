import type { Person } from "./datatypes.js";

export const PROFILE_TEXT_LIMIT = 255;

// Only these text fields can enter the review queue. Photos use a separate upload.
export const PROFILE_REVIEW_FIELDS = [
	{ key: "address", label: "City" },
	{ key: "address_state", label: "State" },
	{ key: "address_country", label: "Country" },
	{ key: "first_name", label: "First Name", requiredOnApproval: true },
	{ key: "last_name", label: "Last Name", requiredOnApproval: true },
] as const satisfies readonly { key: keyof Person; label: string; requiredOnApproval?: boolean }[];

export type ReviewField = typeof PROFILE_REVIEW_FIELDS[number]["key"];
export type ReviewChanges = Partial<Record<ReviewField, string>>;
export type ReviewCorrections = Partial<Record<ReviewField, string | null>>;
export type ProfileChanges = ReviewChanges & { major?: string };
export type ProfileChangeResult = { published_major: string | null; request_id: number | null };

export function isReviewField(key: string): key is ReviewField {
	return PROFILE_REVIEW_FIELDS.some(field => field.key === key);
}

export function reviewText(values: Record<string, unknown>): ReviewChanges {
	const changes: ReviewChanges = {};
	for (const { key } of PROFILE_REVIEW_FIELDS) {
		const value = values[key];
		if (typeof value === "string" && value.trim()) changes[key] = value.trim();
	}
	return changes;
}

export function blankReviewNames(values: ReviewCorrections) {
	return PROFILE_REVIEW_FIELDS.filter(field =>
		"requiredOnApproval" in field && field.requiredOnApproval &&
		Object.hasOwn(values, field.key) && !values[field.key]?.trim());
}
