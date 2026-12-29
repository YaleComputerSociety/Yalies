import type { Person } from "./datatypes.js";
import { isUnitedStates, US_STATES } from "./location.js";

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

// New submissions default a city or state to the U.S. Historical requests
// and partial admin decisions must keep their original field sets.
export function requestedProfileFields(values: ProfileChanges): ReviewChanges {
	const review = reviewText(values);
	if (isUnitedStates(review.address_country) || (!review.address_country && (review.address || review.address_state))) {
		review.address_country = "United States";
	}
	return review;
}

export function locationRequestError({ address, address_state: state, address_country: country }: ReviewChanges) {
	if (!address && !state && !country) return null;
	if (country && !isUnitedStates(country)) {
		return address || state ? "Only the country can be submitted outside the United States." : null;
	}
	if (!address || !state) return "Enter both city and state for a U.S. location.";
	if (!Object.hasOwn(US_STATES, state)) return "Choose a U.S. state from the list.";
	return null;
}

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
