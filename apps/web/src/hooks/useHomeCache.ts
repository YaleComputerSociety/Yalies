import { Person } from "yalies-shared";
import type { SearchMode } from "@/components/SearchModeToggle";

type HomeCache = {
	people: Person[];
	birthdayPeople: Person[];
	birthdayNextPage: number | null;
	birthdaySeed: number;
	hasHiddenBirthdays: boolean;
	filters: Record<string, string[]>;
	query: string;
	searchMode: SearchMode;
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
