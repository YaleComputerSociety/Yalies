import type { ReviewChanges } from "./profileChanges.js";

export type Person = {

    netid?: string;
    upi?: number;
    email?: string;
    mailbox?: string;
    phone?: string;
    fax?: string;

    title?: string;
    first_name: string;
    preferred_name?: string;
    middle_name?: string;
    last_name: string;
    suffix?: string;
    pronouns?: string;

    phonetic_name?: string;
    name_recording?: string;

    address?: string;
    address_state?: string;
    address_country?: string;

    school?: string;
    school_code?: string;
    year?: number;
    curriculum?: string;

    college?: string;
    college_code?: string;
    leave?: boolean;
    visitor?: boolean;
    image?: string;
    birth_month?: number;
    birth_day?: number;
    major?: string;
    access_code?: string;

    organization?: string;
    organization_code?: string;
    unit_class?: string;
    unit_code?: string;
    unit?: string;
    postal_address?: string;
    office_building?: string;
    office_room?: string;
    cv?: string;
    profile?: string;
    website?: string;
    education?: string;
    publications?: string;

    yalemoji?: YaleMojiAvatar | null;
    yalemoji_background_url?: string;
    user_profile?: UserProfile;
    like_data?: { like_count: number; liked_by_me: boolean };
    saved_data?: { saved: boolean; note: string | null; list_ids: number[] };
};

export type SavedList = {
	id: number;
	name: string;
	description?: string | null;
	count: number;
};

export type ApiKey = {
	id: number;
	description: string;
	created_on: Date;
	uses_count: number;
	key?: string;
};

export type DirectoryVisibility = { major: boolean; location: boolean };

export type UserProfile = {
	// Only returned with the owner's full profile.
	directory_visibility?: DirectoryVisibility;
	// Absent when Tether is off or unreadable, so its popup never opens on a guess.
	tether?: { connected: boolean; declined: boolean };
	netid: string;
	show_yalemoji?: boolean;
	description?: string;
	interests?: string[];
	linkedin_url?: string;
	instagram_url?: string;
	classes?: string[];
	updated_at?: Date;
};

export type YaleMojiPortrait = { src: string; label: string };

export type YaleMojiAvatar = {
	version: number;
	png_url: string;
	svg_url: string;
	background_url: string;
};

export type ValidationResult = {
	passes: string[];
	warnings: string[];
	failures: string[];
};

export type DatabasePerson = {
	[K in keyof Person]: Person[K] | null;
} & {
	id: number;
	birthday?: string | null;
	residence?: string | null;
	linkedin_url?: string | null;
	instagram_url?: string | null;
	classes?: string[] | null;
};

export type DataChangeRequest = {
	id: number;
	requester_netid: string;
	target_netid: string;
	status: "pending" | "approved" | "denied";
	requested_changes: ReviewChanges & { image?: string };
	published_major?: string | null;
	admin_notes?: string;
	created_at: string;
	resolved_at?: string;
	resolved_by?: string;

	requester_name?: string;
	current_image?: string;
};

export type DbRow = Partial<Person> & {
	id: number;
	first_name: string;
	last_name: string;
	school: string;
	school_code: string;
	address_state?: string | null;
	address_country?: string | null;
};
