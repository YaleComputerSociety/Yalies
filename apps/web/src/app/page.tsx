"use client";
import { API_URL } from "@/consts";
import { parseSearch } from "@/helpers/searchQuery";
import Notifications from "@/components/Notifications";
import { naturalSearch, addTags, type SearchTag } from "@/helpers/naturalSearch";
import PeopleGrid, { CardFilterContext } from "@/components/PeopleGrid";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { Person, API, MAX_FILTER_LIST_MATCHES, YALE_COLLEGE } from "yalies-shared";
import { NavbarContent, useSession } from "@/components/NavigationShell";
import Filters from "@/components/Filters";
import AddAllToListButton from "@/components/AddAllToListButton";
import Splash from "@/components/Splash";
import SearchHistory from "@/components/SearchHistory";
import Searchbar from "@/components/Searchbar";
import SearchModeToggle, { type SearchMode } from "@/components/SearchModeToggle";
import CollegeDeck from "@/components/CollegeDeck";
import BirthdaySection from "@/components/BirthdaySection";
import PersonModal from "@/components/PersonModal";
import MobileLoadingOverlay from "@/components/MobileLoadingOverlay";
import styles from "./home.module.scss";
import { getHomeCache, setHomeCache, invalidateHomeCache } from "@/hooks/useHomeCache";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretUp } from "@fortawesome/free-solid-svg-icons";
import { appendPeopleBatch, orderByPhoto, prepareResults } from "@/helpers/yalemojiOrdering";

const RESULT_LABEL_WORDS = ["students", "people", "Yalies", "bulldogs"];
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

function getResultsLabel(count: number, label = "Yalies") {
	if (count === 1) return "Showing 1 Yalie";
	return `Showing ${count} ${label}`;
}

function filtersAreDefaultBrowse(filters: Record<string, string[]> | null) {
	return filters !== null && filters.school?.length === 1 && filters.school[0] === YALE_COLLEGE
		&& Object.entries(filters).every(([field, values]) => field === "school" || values.length === 0);
}

function mergeResults(previous: Person[], batch: Person[]) {
	return previous.length ? orderByPhoto(appendPeopleBatch(previous, batch)) : batch;
}

export default function HomePage() {
	const { isAuthenticated, setAuthenticated, viewerMissingYaleMoji, netid } = useSession();
	const homeCache = getHomeCache();
	const [cards, setCards] = useState(true);
	useEffect(() => {
		try { setCards(localStorage.getItem("yalies-view") !== "classic"); } catch { /* Storage disabled */ }
	}, []);
	function chooseView(next: boolean) {
		setCards(next);
		try { localStorage.setItem("yalies-view", next ? "cards" : "classic"); } catch { /* Session only */ }
	}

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

	const [searchboxText, setSearchboxText] = useState(homeCache?.query ?? "");
	const [query, setQuery] = useState(homeCache?.query ?? "");
	const [searchMode, setSearchMode] = useState<SearchMode>(homeCache?.searchMode ?? "natural");
	const [isSearching, setIsSearching] = useState(!homeCache);
	const [searchError, setSearchError] = useState<string | null>(null);
	const [luckyPerson, setLuckyPerson] = useState<Person | null>(null);
	const [resultsLabel, setResultsLabel] = useState(getResultsLabel(homeCache?.people.length ?? 0));
	const [stacked, setStacked] = useState(false);
	const [isCompact, setIsCompact] = useState<boolean | null>(null);
	const [compactFiltersOpen, setCompactFiltersOpen] = useState(false);
	const [listMatches, setListMatches] = useState<{ request: string; count: number; netids: string[] } | null>(null);
	const filterDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const restoredFromCache = useRef(!!homeCache);
	const activeSearchRequest = useRef<AbortController | null>(null);
	const [pinned, setPinned] = useState<Person | null>(null);
	const pendingSubmission = useRef<{ text: string; query: string } | null>(null);
	const draft = useMemo(() => searchMode === "natural" && searchboxText !== query
		? naturalSearch(searchboxText).tags : [], [searchMode, searchboxText, query]);
	const searchRequestVersion = useRef(0);
	const birthdayRequestVersion = useRef(0);
	const previousViewerMissingYaleMoji = useRef(viewerMissingYaleMoji);

	const listMatchRequest = useMemo(() => {
		const hasSelectedFilter = Object.entries(filters ?? {}).some(([field, values]) =>
			values.some(value => field !== "school" || value !== YALE_COLLEGE));
		if(!isAuthenticated || !filters || !hasSelectedFilter) return null;
		const { queryActual, resolvedSearchMode, filterObject, excludedFilterObject } = parseSearch(query, searchMode, filters);
		return JSON.stringify({
			query: queryActual || null, searchMode: resolvedSearchMode, filters: filterObject, exclude_filters: excludedFilterObject,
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
		const label = RESULT_LABEL_WORDS[Math.floor(Math.random() * RESULT_LABEL_WORDS.length)];
		setResultsLabel(getResultsLabel(people.length, label));
	}, [people.length]);

	useEffect(() => {
		const updateCompact = () => {
			setIsCompact(window.innerWidth <= 1024);
			setStacked(window.innerWidth <= 540);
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

		const { queryActual, resolvedSearchMode, filterObject, excludedFilterObject } = parseSearch(query, searchMode, filters);

		setIsSearching(true);
		setSearchError(null);
		const submission = currentPage === 0 && pendingSubmission.current?.query === query ? pendingSubmission.current.text.trim() : "";
		pendingSubmission.current = null;
		const yalemojiBrowse = query.length === 0 && queryActual.length === 0 && filtersAreDefaultBrowse(filters);

		try {
			response = await fetch(`${API_URL}${API.people}`, {
				method: "POST",
				credentials: "include",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					...(submission && { submission, natural: searchMode === "natural" }),
					query: queryActual.length > 0 ? queryActual : null,
					searchMode: resolvedSearchMode,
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
		const results = await prepareResults(newPeople, controller.signal);
		if(controller.signal.aborted || requestVersion !== searchRequestVersion.current) return;
		setPeople(previous => mergeResults(currentPage === 0 ? [] : previous, results));
		setCurrentPage((prev) => prev + 1);
		setHasReachedEnd(newPeople.length < PAGE_SIZE);
		setIsSearching(false);

		if(newPeople.length === PAGE_SIZE) {
			fetch(`${API_URL}${API.people}`, {
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					query: queryActual.length > 0 ? queryActual : null,
					searchMode: resolvedSearchMode,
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
		if (filters && !isSearching && (people.length > 0 || hasReachedEnd)) {
			setHomeCache({
				people,
				birthdayPeople,
				birthdaySeed,
				hasHiddenBirthdays,
				filters,
				query,
				searchMode,
				currentPage,
				hasReachedEnd,
				browseSeed,
			});
		}
	}, [people, birthdayPeople, birthdaySeed, hasHiddenBirthdays, filters, query, searchMode, currentPage, hasReachedEnd, browseSeed, isSearching]);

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
	const addAllToList = listMatchRequest && (!activeListMatches || activeListMatches.count <= MAX_FILTER_LIST_MATCHES)
		? <AddAllToListButton key={listMatchRequest} netids={activeListMatches?.netids ?? null} />
		: null;

	const visibleBirthdays = viewerMissingYaleMoji
		? birthdayPeople.filter(person => person.yalemoji?.png_url || person.yalemoji_background_url)
		: birthdayPeople;
	const browsing = filtersAreDefault && query.length === 0;
	const showBirthdays = browsing && (birthdayPeople.length > 0 || hasHiddenBirthdays);

	const onQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		setSearchboxText(e.target.value);
	};

	const runSearch = (text: string, mode: SearchMode) => {
		const parsed = mode === "natural" ? naturalSearch(text) : { text, tags: [] };
		pendingSubmission.current = { text, query: parsed.text };
		setPinned(null);
		if(parsed.tags.length) setFilters(previous => addTags(previous ?? DEFAULT_FILTERS, parsed.tags));
		setSearchboxText(parsed.text);
		setSearchMode(mode);
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		setCurrentPage(0);
		setBrowseSeed(getRandomBrowseSeed());
		setQuery(parsed.text);
	}

	const onSearchModeChange = (mode: SearchMode) => {
		if (mode === searchMode) return;
		setPinned(null);
		pendingSubmission.current = null;
		setIsSearching(true);
		invalidateHomeCache();
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		setCurrentPage(0);
		setSearchError(null);
		setQuery("");
		setSearchMode(mode);
	};

	const onFeelingLucky = () => {
		const candidates = people.length > 0 ? people : visibleBirthdays;
		if(candidates.length === 0) return;
		const person = candidates[Math.floor(Math.random() * candidates.length)];
		if(person) setLuckyPerson(person);
	};

	const setFilterValues = (updates: Record<string, string[]>) => {
		setPinned(null);
		pendingSubmission.current = null;
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		setCurrentPage(0);
		setBrowseSeed(getRandomBrowseSeed());
		setFilters((previous) => ({ ...previous, ...updates }));
	};
	const setFilterValue = (key: string, newValue: string[]) => setFilterValues({ [key]: newValue });

	const filterFromCard = (person: Person, tag: SearchTag) => {
		setFilterValues(addTags(filters ?? DEFAULT_FILTERS, [tag]));
		setPinned(person);
		setSearchMode("natural");
		setSearchboxText("");
		setQuery("");
		window.scrollTo({ top: 0, behavior: "instant" });
	};
	const visiblePeople = pinned ? [pinned, ...people.filter(person => pinned.netid
		? person.netid !== pinned.netid : pinned.upi == null || person.upi !== pinned.upi)] : people;
	const chipFields = ["college", "year", "major", "address_state", "address_country"];
	const activeChips = chipFields.flatMap(field => (filters?.[field] ?? []).map(value => ({ field, value })));

	const renderSearchbar = (wrapperClassName?: string) => (
		<Searchbar
			isSearching={isSearching}
			autoFocus
			enableShortcut
			placeholder={searchMode === "initials" ? "Search by initials" : "Search Yalies"}
			value={searchboxText}
			onChange={onQueryChange}
			onClear={() => {
				if (!query) {
					setSearchboxText("");
					return;
				}
				setIsSearching(true);
				activeSearchRequest.current?.abort();
				searchRequestVersion.current++;
				setSearchboxText("");
				setQuery("");
				setPeople([]);
				setHasReachedEnd(false);
				setCurrentPage(0);
				setBrowseSeed(getRandomBrowseSeed());
			}}
			onSubmit={() => runSearch(searchboxText, searchMode)}
			wrapperClassName={wrapperClassName}
		/>
	);

	const reset = () => {
		setPinned(null);
		pendingSubmission.current = null;
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		setCurrentPage(0);
		setBrowseSeed(getRandomBrowseSeed());
		setFilters(DEFAULT_FILTERS);
		setQuery("");
		setSearchboxText("");
		setSearchError(null);
	};

	const searchWithFilters = (
		<div className={styles.search_with_filters}>
			<div className={styles.search_row}>
				{renderSearchbar(styles.desktop_searchbar)}
				<SearchModeToggle value={searchMode} onChange={onSearchModeChange} />
			</div>
			<Filters
				filters={filters || {}}
				setFilterValue={setFilterValue}
				setFilterValues={setFilterValues}
				reset={reset}
				filtersAreDefault={filtersAreDefault}
				open={true}
				action={addAllToList}
			/>
		</div>
	);

	const compactSearchPanel = (
		<div className={styles.compact_search_panel}>
			<div className={`${styles.compact_card} ${styles.compact_card_ready}`}>
				<div className={styles.compact_header}>
					<div className={styles.compact_actions}>
						<button
							type="button"
							className={styles.compact_reset}
							onClick={reset}
							disabled={filtersAreDefault}
						>
							Reset filters
						</button>
						{addAllToList}
						<button
							type="button"
							className={`${styles.compact_toggle} ${compactFiltersOpen ? styles.open : ""}`}
							onClick={() => setCompactFiltersOpen((open) => !open)}
							aria-label={compactFiltersOpen ? "Hide filters" : "Show filters"}
							aria-expanded={compactFiltersOpen}
						>
							<FontAwesomeIcon icon={faCaretUp} />
						</button>
					</div>
					<span className={styles.compact_results}>
						{isSearching ? "Searching..." : resultsLabel}
					</span>
				</div>
				<div className={styles.compact_search}>
					{renderSearchbar(styles.compact_searchbar)}
					<SearchModeToggle value={searchMode} onChange={onSearchModeChange} />
				</div>
				<div className={`${styles.compact_filters} ${compactFiltersOpen ? styles.compact_filters_open : ""}`} aria-hidden={!compactFiltersOpen}>
					<Filters
						filters={filters || {}}
						setFilterValue={setFilterValue}
						setFilterValues={setFilterValues}
						reset={reset}
						filtersAreDefault={filtersAreDefault}
						open={compactFiltersOpen}
					/>
				</div>
			</div>
		</div>
	);

	const compactSearchPlaceholder = (
		<div className={styles.compact_search_panel} aria-hidden="true">
			<div className={styles.compact_card}>
				<div className={`${styles.compact_header} ${styles.placeholder_header}`}>
					<span className={styles.placeholder_actions} />
					<span className={styles.placeholder_count} />
				</div>
				<div className={styles.compact_search}>
					<div className={`${styles.compact_searchbar} ${styles.placeholder_search}`} />
					<div className={styles.placeholder_modes} />
				</div>
				<div className={styles.compact_filters} />
			</div>
		</div>
	);

	return (
		<>
			<MobileLoadingOverlay ready={isCompact !== null && !isSearching} />
			<NavbarContent
				// Keep desktop controls mounted from the first paint; CSS hides them on compact screens.
				middleContent={isCompact !== true ? searchWithFilters : undefined}
				searchStatus={isCompact !== true ? (isSearching ? "Searching..." : resultsLabel) : undefined}
				onLogoClick={reset}
				onFeelingLucky={onFeelingLucky}
			/>
			<Notifications />
			{isCompact === null ? compactSearchPlaceholder : isCompact && compactSearchPanel}
			{searchError && (
				<div style={{ textAlign: "center", padding: "20px", color: "#dc3545" }}>
					{searchError}
				</div>
			)}
			{(activeChips.length > 0 || draft.length > 0) && (
				<div className={styles.search_chips} aria-label="Search filters">
					{activeChips.map(({ field, value }) => <button key={field + value} data-field={field}
						aria-label={`Remove ${value}`} onClick={() => setFilterValue(field,
							(filters?.[field] ?? []).filter(item => item !== value))}>{value} ×</button>)}
					{draft.filter(tag => !filters?.[tag.field]?.includes(tag.value)).map(({ field, value }) =>
						<span key={field + value} data-field={field}>{value}</span>)}
					{pinned && <button onClick={() => setPinned(null)}>Unpin {pinned.first_name} ×</button>}
				</div>
			)}
			<div className={styles.view_bar}>
				<nav>
					{netid && <SearchHistory key={netid} repeat={runSearch} />}
					<a href="/whats-new">What’s new</a>
				</nav>
				<div role="group" aria-label="Directory layout">
					<button aria-pressed={cards} onClick={() => chooseView(true)}>Cards</button>
					<button aria-pressed={!cards} onClick={() => chooseView(false)}>Classic</button>
				</div>
			</div>
			<CardFilterContext.Provider value={filterFromCard}>
				{showBirthdays && <BirthdaySection
					cards={cards}
					people={visibleBirthdays}
					hasHiddenPeople={hasHiddenBirthdays}
				/>}
				{cards && browsing && netid && <CollegeDeck key={netid} netid={netid} seed={birthdaySeed} />}
				<PeopleGrid
					key={pinned?.netid ?? "directory"}
					layout={!cards ? "classic" : pinned ? "deck" : !browsing ? "years" : stacked ? "deck" : "portrait"}
					people={visiblePeople}
					loadMoreFunction={getPeople}
					hasReachedEnd={hasReachedEnd}
					isSearching={isSearching}
					sectionTitle={pinned ? "Similar people" : browsing ? "Across Yale" : undefined}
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
