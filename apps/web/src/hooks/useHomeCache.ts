import { Person } from "yalies-shared";
import type { NameMode } from "@/helpers/naturalSearch";

type HomeCache = {
	people: Person[];
	birthdayPeople: Person[];
	birthdaySeed: number;
	hasHiddenBirthdays: boolean;
	filters: Record<string, string[]>;
	query: string;
	searchMode: NameMode;
	prompt: string;
	currentPage: number;
	hasReachedEnd: boolean;
	browseSeed: number;
	timestamp: number;
};

const CACHE_TTL = 5 * 60 * 1000; 
let cached: HomeCache | null = null;

export function getHomeCache(): HomeCache | null {
	if (!cached) return null;
	if (Date.now() - cached.timestamp > CACHE_TTL) {
		cached = null;
		return null;
	}
	return cached;
}

export function setHomeCache(data: Omit<HomeCache, "timestamp">) {
	cached = { ...data, timestamp: Date.now() };
}

export function invalidateHomeCache() {
	cached = null;
}

// One client-side navigation only. Keep private filter intent out of URLs and storage.
let friendsRequested = false;
export function requestFriendsSearch() {
	invalidateHomeCache();
	friendsRequested = true;
}
export function takeFriendsSearch() {
	const requested = friendsRequested;
	friendsRequested = false;
	return requested;
}
