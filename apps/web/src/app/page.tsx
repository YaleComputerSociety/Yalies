"use client";
import { API_URL, TETHER_URL } from "@/consts";
import { splitFilterSelections } from "@/helpers/filterSelection";
import Notifications from "@/components/Notifications";
import { fixTypos, naturalSearch, promptForCard, addTags, type SearchTag, type NameMode } from "@/helpers/naturalSearch";
import PeopleGrid, { CardFilterContext } from "@/components/PeopleGrid";
import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo } from "react";
import { Person, API, MAX_FILTER_LIST_MATCHES, YALE_COLLEGE } from "yalies-shared";
import { NavbarContent, useSession } from "@/components/NavigationShell";
import AddAllToListButton from "@/components/AddAllToListButton";
import Splash, { takeLoginSearch } from "@/components/Splash";
import DirectoryComposer from "@/components/DirectoryComposer";
import BirthdaySection from "@/components/BirthdaySection";
import { useTetherInvitation } from "@/components/TetherInvitation";
import CourseTableIcon, { COURSETABLE_COLOR } from "@/components/CourseTableIcon";
import PersonModal from "@/components/PersonModal";
import MobileLoadingOverlay from "@/components/MobileLoadingOverlay";
import { getHomeCache, setHomeCache, invalidateHomeCache } from "@/hooks/useHomeCache";
import { appendPeopleBatch, orderByPhoto, prepareResults } from "@/helpers/yalemojiOrdering";

const PAGE_SIZE = 20;
const BIRTHDAY_PAGE_SIZE = 100;
const BROWSE_RANDOM_SEED_MAX = 2_147_483_646;
const DEFAULT_FILTERS: Record<string, string[]> = {
	school: [YALE_COLLEGE],
	year: [],
	college: [],
	major: [],
	address_country: [],
	address_state: [],
	birth_date: [],
};

function getRandomBrowseSeed() {
	return Math.floor(Math.random() * BROWSE_RANDOM_SEED_MAX) + 1;
}

function filtersAreDefaultBrowse(filters: Record<string, string[]> | null) {
	return filters !== null && filters.school?.length === 1 && filters.school[0] === YALE_COLLEGE
		&& Object.entries(filters).every(([field, values]) => field === "school" || values.length === 0);
}

function mergeResults(previous: Person[], batch: Person[]) {
	return previous.length ? orderByPhoto(appendPeopleBatch(previous, batch)) : batch;
}

const RATE_LIMITED = "Too many requests right now. Try again in a minute.";

export default function HomePage() {
	const { isAuthenticated, setAuthenticated, viewerMissingYaleMoji } = useSession();
	const homeCache = getHomeCache();
	const [isUnauthenticated, setUnauthenticated] = useState(false);
	const [people, setPeople] = useState<Person[]>(homeCache?.people ?? []);
	const [birthdayDate] = useState(() => new Date());
	const birthdaySeed = birthdayDate.getFullYear() * 10000 + (birthdayDate.getMonth() + 1) * 100 + birthdayDate.getDate();
	const cachedBirthdays = homeCache?.birthdaySeed === birthdaySeed ? homeCache : null;
	const [birthdayPeople, setBirthdayPeople] = useState<Person[]>(cachedBirthdays?.birthdayPeople ?? []);
	const [loadInitialBirthdays] = useState(!cachedBirthdays?.birthdayPeople.length || Boolean(cachedBirthdays.hasHiddenBirthdays));
	const [hasHiddenBirthdays, setHasHiddenBirthdays] = useState(cachedBirthdays?.hasHiddenBirthdays ?? false);
	const [hasReachedEnd, setHasReachedEnd] = useState(homeCache?.hasReachedEnd ?? false);
	const [currentPage, setCurrentPage] = useState(homeCache?.currentPage ?? 0);
	const [filters, setFilters] = useState<Record<string, string[]> | null>(homeCache?.filters ?? DEFAULT_FILTERS);
	const [browseSeed, setBrowseSeed] = useState(homeCache?.browseSeed ?? getRandomBrowseSeed());

	const [prompt, setPrompt] = useState(homeCache?.prompt ?? "");
	const [searchboxText, setSearchboxText] = useState(prompt);
	const [query, setQuery] = useState(homeCache?.query ?? "");
	const [searchMode, setSearchMode] = useState<NameMode>(homeCache?.searchMode ?? "full_name");
	const [isSearching, setIsSearching] = useState(!homeCache);
	const [searchError, setSearchError] = useState<string | null>(null);
	const [luckyPerson, setLuckyPerson] = useState<Person | null>(null);
	const [isCompact, setIsCompact] = useState<boolean | null>(null);
	const [listMatches, setListMatches] = useState<{ request: string; count: number; netids: string[] } | null>(null);
	const filterDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const restoredFromCache = useRef(!!homeCache);
	const activeSearchRequest = useRef<AbortController | null>(null);
	const [pinned, setPinned] = useState<Person | null>(null);
	const pendingSubmission = useRef<{ text: string; query: string } | null>(null);
	const searchRequestVersion = useRef(0);
	const birthdayRequestVersion = useRef(0);
	const previousViewerMissingYaleMoji = useRef(viewerMissingYaleMoji);

	// Keep the connections popup back until the first results are on the page.
	const { invite, hold } = useTetherInvitation();
	const [loaded, setLoaded] = useState(!!homeCache);
	useEffect(() => { if(isCompact !== null && !isSearching) setLoaded(true); }, [isCompact, isSearching]);
	useLayoutEffect(() => {
		hold(!loaded);
		return () => hold(false);
	}, [hold, loaded]);

	// A friend search asks to connect once. Reruns on returning to the tab stay quiet.
	const askToConnect = useRef(false);
	const [friendsUnread, setFriendsUnread] = useState(false);
	const friendsFailed = async (denied: boolean, requestVersion: number) => {
		setPeople([]);
		setHasReachedEnd(true);
		setIsSearching(false);
		setFriendsUnread(true);
		const ask = askToConnect.current;
		askToConnect.current = false;
		const outcome = await invite(denied, ask);
		if(requestVersion !== searchRequestVersion.current) return;
		if(outcome === "approved") setSearchError("CourseTable is still connecting. Try again in a moment.");
		if(outcome === "connected" || outcome === "failed") setSearchError("CourseTable friends are unavailable right now.");
	};

	const listMatchRequest = useMemo(() => {
		const hasSelectedFilter = Object.entries(filters ?? {}).some(([field, values]) =>
			values.some(value => field !== "school" || value !== YALE_COLLEGE));
		if(!isAuthenticated || !filters || filters.friends?.length || (!hasSelectedFilter && !query)) return null;
		const { filterObject, excludedFilterObject } = splitFilterSelections(filters);
		return JSON.stringify({
			query: query || null, searchMode, filters: filterObject, exclude_filters: excludedFilterObject,
		});
	}, [filters, isAuthenticated, query, searchMode]);

	useEffect(() => {
		setListMatches(null);
		if(!listMatchRequest) return;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			try {
				const response = await fetch(`${API_URL}${API.peopleListMatches}`, {
					method: "POST",
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					body: listMatchRequest,
					signal: controller.signal,
				});
				if(!response.ok) return;
				const matches: { count: number; netids: string[] } = await response.json();
				if(!controller.signal.aborted) setListMatches({ ...matches, request: listMatchRequest });
			} catch(error) {
				if(!controller.signal.aborted) console.error(error);
			}
		}, 150);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [listMatchRequest]);

	useEffect(() => {
		const updateCompact = () => {
			setIsCompact(window.innerWidth <= 1024);
		};
		updateCompact();
		window.addEventListener("resize", updateCompact);
		return () => window.removeEventListener("resize", updateCompact);
	}, []);

	useEffect(() => () => activeSearchRequest.current?.abort(), []);

	const getPeople = useCallback(async () => {
		if(hasReachedEnd) return;
		if(filters === null) return;
		activeSearchRequest.current?.abort();
		const controller = new AbortController();
		activeSearchRequest.current = controller;
		const requestVersion = ++searchRequestVersion.current;
		let response;

		const { filterObject, excludedFilterObject } = splitFilterSelections(filters);

		const friends = Boolean(filterObject.friends?.length);
		delete filterObject.friends;
		setIsSearching(true);
		setSearchError(null);
		const submission = currentPage === 0 && pendingSubmission.current?.query === query ? pendingSubmission.current.text.trim() : "";
		pendingSubmission.current = null;
		const yalemojiBrowse = query.length === 0 && filtersAreDefaultBrowse(filters);

		try {
			response = await fetch(API_URL + (friends ? "/v3/tether/friends" : API.people), {
				method: "POST",
				credentials: "include",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					...(!friends && submission && { submission, natural: true }),
					query: query.length > 0 ? query : null,
					searchMode,
					filters: filterObject,
					exclude_filters: excludedFilterObject,
					page: currentPage,
					page_size: PAGE_SIZE,
					...(yalemojiBrowse && { yalemoji_browse: true, random_seed: browseSeed }),
				}),
				signal: controller.signal,
			});
		} catch(e) {
			if(e instanceof DOMException && e.name === "AbortError") return;
			if(requestVersion !== searchRequestVersion.current) return;
			console.error(e);
			if(friends) { void friendsFailed(false, requestVersion); return; }
			setSearchError("Failed to connect to the server. Please try again.");
			setIsSearching(false);
			return;
		}
		if(requestVersion !== searchRequestVersion.current) return;
		if(!response) {
			console.error("No response from server");
			setSearchError("No response from server. Please try again.");
			setIsSearching(false);
			return;
		}
		if(!response.ok) {
			if(response.status === 429) {
				if(friends) { setPeople([]); setHasReachedEnd(true); setFriendsUnread(true); askToConnect.current = false; }
				setSearchError(RATE_LIMITED);
				setIsSearching(false);
				return;
			}
			if(friends && response.status !== 401) { void friendsFailed(response.status === 403, requestVersion); return; }
			if(response.status === 401) {
				setAuthenticated(false);
				setUnauthenticated(true);
				setIsSearching(false);
				return;
			}
			if(response.status === 403) {
				window.location.href = "/forbidden";
				return;
			}
			console.error("Error fetching people", response.status, response.statusText, await response.text());
			setSearchError("Something went wrong. Please try again.");
			setIsSearching(false);
			return;
		}
		setAuthenticated(true);
		let newPeople: Person[];
		try {
			newPeople = await response.json();
		} catch(e) {
			if(requestVersion !== searchRequestVersion.current) return;
			if(e instanceof DOMException && e.name === "AbortError") return;
			setSearchError("Something went wrong. Please try again.");
			setIsSearching(false);
			return;
		}
		if(requestVersion !== searchRequestVersion.current) return;
		if(newPeople.length === 0) {
			setHasReachedEnd(true);
			setIsSearching(false);
			return;
		}
		const prepared = await prepareResults(newPeople, controller.signal);
		const results = filters.suggested?.length ? newPeople : prepared;
		if(controller.signal.aborted || requestVersion !== searchRequestVersion.current) return;
		setPeople(previous => currentPage === 0 ? results : filters.suggested?.length
			? appendPeopleBatch(previous, results) : mergeResults(previous, results));
		setCurrentPage((prev) => prev + 1);
		setHasReachedEnd(newPeople.length < PAGE_SIZE);
		setIsSearching(false);

		if(!friends && newPeople.length === PAGE_SIZE) {
			fetch(`${API_URL}${API.people}`, {
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					query: query.length > 0 ? query : null,
					searchMode,
					filters: filterObject,
					exclude_filters: excludedFilterObject,
					page: currentPage + 1,
					page_size: PAGE_SIZE,
					...(yalemojiBrowse && { yalemoji_browse: true, random_seed: browseSeed }),
				}),
			}).catch(() => {});
		}
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [hasReachedEnd, filters, query, searchMode, currentPage, browseSeed, setAuthenticated]);

	const getTodaysBirthdays = useCallback(async () => {
		const requestVersion = ++birthdayRequestVersion.current;
		const month = birthdayDate.getMonth() + 1;
		const day = birthdayDate.getDate();
		try {
			let birthdays: Person[] = [];
			let hidden = false;
			// The API applies Yalemoji access before pagination. Load every permitted page.
			for(let page = 0; ; page++) {
				const response = await fetch(`${API_URL}${API.people}`, {
					method: "POST",
					credentials: "include",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({
						filters: { school: YALE_COLLEGE, birth_day: day, birth_month: month },
						yalemoji_browse: true,
						random_seed: birthdaySeed,
						page,
						page_size: BIRTHDAY_PAGE_SIZE,
					}),
				});
				if(requestVersion !== birthdayRequestVersion.current) return;
				if(response.status === 401) {
					setUnauthenticated(true);
					return;
				}
				if(response.status === 403) {
					window.location.href = "/forbidden";
					return;
				}
				if(!response.ok) throw new Error(`Birthday lookup failed with status ${response.status}`);
				const newPeople: Person[] = await response.json();
				if(requestVersion !== birthdayRequestVersion.current) return;
				hidden ||= response.headers.get("X-Yalies-Hidden-Birthdays") === "true";
				birthdays = appendPeopleBatch(birthdays, newPeople);
				if(newPeople.length < BIRTHDAY_PAGE_SIZE) break;
			}
			const results = await prepareResults(birthdays);
			if(requestVersion !== birthdayRequestVersion.current) return;
			setHasHiddenBirthdays(hidden);
			setBirthdayPeople(results);
		} catch(error) {
			console.error(error);
		}
	}, [birthdayDate, birthdaySeed]);

	useEffect(() => {
		if(loadInitialBirthdays) void getTodaysBirthdays();
	}, [getTodaysBirthdays, loadInitialBirthdays]);

	useEffect(() => {
		if(previousViewerMissingYaleMoji.current && !viewerMissingYaleMoji) void getTodaysBirthdays();
		previousViewerMissingYaleMoji.current = viewerMissingYaleMoji;
	}, [getTodaysBirthdays, viewerMissingYaleMoji]);

	useEffect(() => {

		if (restoredFromCache.current) {
			restoredFromCache.current = false;
			return;
		}
		if (filterDebounceRef.current) clearTimeout(filterDebounceRef.current);
		filterDebounceRef.current = setTimeout(() => {
			getPeople();
		}, 150);
		return () => {
			if (filterDebounceRef.current) clearTimeout(filterDebounceRef.current);
		};
	// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [filters, query, searchMode, browseSeed]);

	useEffect(() => {
		if (filters && !filters.friends?.length && !isSearching && (people.length > 0 || hasReachedEnd)) {
			setHomeCache({
				people,
				birthdayPeople,
				birthdaySeed,
				hasHiddenBirthdays,
				filters,
				query,
				prompt,
				searchMode,
				currentPage,
				hasReachedEnd,
				browseSeed,
			});
		}
	}, [people, birthdayPeople, birthdaySeed, hasHiddenBirthdays, filters, prompt, query, searchMode, currentPage, hasReachedEnd, browseSeed, isSearching]);

	const runSearch = useCallback((typed: string, pin: Person | null = null) => {
		const text = fixTypos(typed);
		const parsed = naturalSearch(text);
		if(parsed.issue) { setSearchboxText(text); return; }
		invalidateHomeCache();
		pendingSubmission.current = parsed.marks.length ? { text: parsed.history, query: parsed.text } : null;
		setPrompt(text);
		setSearchboxText(text);
		setPinned(parsed.tags.some(tag => tag.field === "friends") ? null : pin);
		setSearchMode(parsed.mode);
		setFilters(addTags(DEFAULT_FILTERS, parsed.tags));
		setQuery(parsed.text);
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		setCurrentPage(0);
		setBrowseSeed(getRandomBrowseSeed());
		setSearchError(null);
		setFriendsUnread(false);
		askToConnect.current = true;
	}, []);

	useEffect(() => {
		if(!isAuthenticated || isUnauthenticated) return;
		const pending = takeLoginSearch();
		if(!pending) return;
		runSearch(pending);
		(document.activeElement as HTMLElement | null)?.blur();
	}, [isAuthenticated, isUnauthenticated, runSearch]);

	const friendsOnly = Boolean(filters?.friends?.length);
	useEffect(() => {
		if(!friendsOnly) return;
		const refresh = () => {
			if(document.hidden) {
				activeSearchRequest.current?.abort();
				searchRequestVersion.current++;
				setPeople([]);
				setIsSearching(true);
			} else {
				const asked = askToConnect.current;
				runSearch(prompt);
				askToConnect.current = asked;
			}
		};
		document.addEventListener("visibilitychange", refresh);
		return () => document.removeEventListener("visibilitychange", refresh);
	}, [friendsOnly, prompt, runSearch]);

	if(isUnauthenticated) {
		return (
			<>
				<MobileLoadingOverlay ready={isCompact !== null} />
				<Splash />
			</>
		);
	}

	const filtersAreDefault = filtersAreDefaultBrowse(filters);
	const activeListMatches = listMatches?.request === listMatchRequest ? listMatches : null;
	const canAdd = searchboxText === prompt && activeListMatches && activeListMatches.count <= MAX_FILTER_LIST_MATCHES;
	// Offered once a search has narrowed the directory.
	const addAllToList = listMatchRequest && <AddAllToListButton key={listMatchRequest} netids={canAdd ? activeListMatches.netids : null} />;

	const visibleBirthdays = viewerMissingYaleMoji
		? birthdayPeople.filter(person => person.yalemoji?.png_url || person.yalemoji_background_url)
		: birthdayPeople;
	const browsing = filtersAreDefault && query.length === 0;
	const showBirthdays = browsing && (birthdayPeople.length > 0 || hasHiddenBirthdays);

	const onFeelingLucky = () => {
		const candidates = people.length > 0 ? people : visibleBirthdays;
		if(candidates.length === 0) return;
		const person = candidates[Math.floor(Math.random() * candidates.length)];
		if(person) setLuckyPerson(person);
	};

	const filterFromCard = (person: Person, tag: SearchTag) => {
		runSearch(promptForCard(prompt, tag), person);
		window.scrollTo({ top: 0, behavior: "instant" });
	};
	const visiblePeople = pinned ? [pinned, ...people.filter(person => pinned.netid
		? person.netid !== pinned.netid : pinned.upi == null || person.upi !== pinned.upi)] : people;
	const suggested = Boolean(filters?.suggested?.length);
	// Desktop shows the search in the navbar, smaller screens at the top of the page.
	const composer = <DirectoryComposer inNavbar={!isCompact} submitted={prompt === searchboxText} value={searchboxText} change={value => {
		if(!value && prompt) runSearch("");
		else setSearchboxText(value);
	}} submit={runSearch} busy={isSearching} addAll={addAllToList}>
		{pinned && <button onClick={() => setPinned(null)}>Unpin {pinned.first_name}</button>}
	</DirectoryComposer>;
	return (
		<>
			<MobileLoadingOverlay ready={isCompact !== null && !isSearching} />
			<NavbarContent onLogoClick={() => runSearch("")} onFeelingLucky={onFeelingLucky}
				middleContent={isCompact ? undefined : composer} />
			<Notifications />
			{isCompact && composer}
			{searchError && (
				<div style={{ textAlign: "center", padding: "20px", color: friendsOnly ? "var(--color-text-secondary)" : "#dc3545" }}>
					{searchError} {friendsOnly && searchError !== RATE_LIMITED && <a href={TETHER_URL} rel="noreferrer">Manage connections</a>}
				</div>
			)}
			<CardFilterContext.Provider value={filterFromCard}>
				{showBirthdays && <BirthdaySection
					people={visibleBirthdays}
					hasHiddenPeople={hasHiddenBirthdays}
				/>}
				<PeopleGrid
					emptyMessage={friendsOnly ? (friendsUnread ? "" : "No visible CourseTable friends match this search.") : undefined}
					key={friendsOnly ? "friends" : pinned?.netid ?? "directory"}
					people={visiblePeople}
					loadMoreFunction={getPeople}
					hasReachedEnd={hasReachedEnd}
					isSearching={isSearching}
					sectionIcon={friendsOnly ? <CourseTableIcon /> : undefined}
					sectionColor={friendsOnly ? COURSETABLE_COLOR : undefined}
					sectionTitle={friendsOnly ? (people.length ? "CourseTable friends" : undefined) : pinned ? "Similar people" : suggested ? "People you might know" : browsing ? "Across Yale" : undefined}
				/>
			</CardFilterContext.Provider>
			{luckyPerson && (
				<PersonModal
					person={luckyPerson}
					onClose={() => setLuckyPerson(null)}
				/>
			)}
		</>
	);
}
