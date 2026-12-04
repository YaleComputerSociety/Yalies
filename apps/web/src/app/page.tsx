"use client";
import { API_URL } from "@/consts";
import { parseSearch } from "@/helpers/searchQuery";
import Notifications from "@/components/Notifications";
import PeopleGrid from "@/components/PeopleGrid";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { Person, API, YALE_COLLEGE } from "yalies-shared";
import { NavbarContent, useSession } from "@/components/NavigationShell";
import Filters from "@/components/Filters";
import Splash from "@/components/Splash";
import Searchbar from "@/components/Searchbar";
import SearchModeToggle, { type SearchMode } from "@/components/SearchModeToggle";
import BirthdaySection from "@/components/BirthdaySection";
import PersonModal from "@/components/PersonModal";
import MobileLoadingOverlay from "@/components/MobileLoadingOverlay";
import styles from "./home.module.scss";
import { sendGAEvent } from "@next/third-parties/google";
import { getHomeCache, setHomeCache, invalidateHomeCache } from "@/hooks/useHomeCache";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretUp } from "@fortawesome/free-solid-svg-icons";
import { prioritizeYaleMojis, prioritizeYaleMojisWithinYear, spreadYaleMojis } from "@/helpers/yalemojiOrdering";

const RESULT_LABEL_WORDS = ["students", "people", "Yalies", "bulldogs"];
const PAGE_SIZE = 20;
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
	return (
		filters !== null &&
		filters.school && filters.school.length === 1 &&
		filters.school[0] === YALE_COLLEGE &&
		filters.year && filters.year.length === 0 &&
		filters.college && filters.college.length === 0 &&
		filters.major && filters.major.length === 0 &&
		(filters.address_country ?? []).length === 0 &&
		(filters.address_state ?? []).length === 0 &&
		(filters.birth_date ?? []).length === 0
		&& Object.entries(filters).every(([key, values]) => !key.startsWith("exclude_") || values.length === 0)
	);
}

export default function HomePage() {
	const { setAuthenticated } = useSession();
	const homeCache = getHomeCache();

	const [isUnauthenticated, setUnauthenticated] = useState(false);
	const [people, setPeople] = useState<Person[]>(homeCache?.people ?? []);
	const [birthdayPeople, setBirthdayPeople] = useState<Person[]>(homeCache?.birthdayPeople ?? []);
	const [hasReachedEnd, setHasReachedEnd] = useState(homeCache?.hasReachedEnd ?? false);
	const nextPageRef = useRef(homeCache?.currentPage ?? 0);
	const [filters, setFilters] = useState<Record<string, string[]> | null>(homeCache?.filters ?? DEFAULT_FILTERS);
	const [browseSeed, setBrowseSeed] = useState(homeCache?.browseSeed ?? getRandomBrowseSeed());

	const [searchboxText, setSearchboxText] = useState(homeCache?.query ?? "");
	const [query, setQuery] = useState(homeCache?.query ?? "");
	const [searchMode, setSearchMode] = useState<SearchMode>(homeCache?.searchMode ?? "full_name");
	const [isSearching, setIsSearching] = useState(true);
	const [returnCount, setReturnCount] = useState(0);
	const [searchError, setSearchError] = useState<string | null>(null);
	const [luckyPerson, setLuckyPerson] = useState<Person | null>(null);
	const [resultsLabel, setResultsLabel] = useState(getResultsLabel(homeCache?.people.length ?? 0));
	const [isCompact, setIsCompact] = useState<boolean | null>(null);
	const [compactFiltersOpen, setCompactFiltersOpen] = useState(false);
	const activeSearchRequest = useRef<AbortController | null>(null);
	const searchRequestVersion = useRef(0);
	const displayedPeople = useMemo(() => {
		if(query.length === 0 && filtersAreDefaultBrowse(filters)) return people;
		const isBirthdaySearch = ["birthday", "birth_date", "birth_month", "birth_day"]
			.some(field => (filters?.[field]?.length ?? 0) > 0);
		return isBirthdaySearch ? prioritizeYaleMojis(people) : prioritizeYaleMojisWithinYear(people);
	}, [people, query, filters]);

	useEffect(() => {
		const label = RESULT_LABEL_WORDS[Math.floor(Math.random() * RESULT_LABEL_WORDS.length)];
		setResultsLabel(getResultsLabel(people.length, label));
	}, [people.length]);

	useEffect(() => {
		const updateCompact = () => setIsCompact(window.innerWidth <= 1024);
		updateCompact();
		window.addEventListener("resize", updateCompact);
		return () => window.removeEventListener("resize", updateCompact);
	}, []);

	const getPeople = useCallback(async (firstPage: number, pageCount = 1) => {
		if(filters === null) return;
		activeSearchRequest.current?.abort();
		const controller = new AbortController();
		activeSearchRequest.current = controller;
		const requestVersion = ++searchRequestVersion.current;
		const { queryActual, resolvedSearchMode, filterObject, excludedFilterObject } = parseSearch(query, searchMode, filters);
		const randomBrowse = !query && !queryActual && filtersAreDefaultBrowse(filters);

		const fetchPage = (page: number) => fetch(`${API_URL}${API.people}`, {
			method: "POST",
			credentials: "include",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				query: queryActual || null,
				searchMode: resolvedSearchMode,
				filters: filterObject,
				exclude_filters: excludedFilterObject,
				page,
				page_size: PAGE_SIZE,
				...(randomBrowse && { random_seed: browseSeed }),
			}),
			signal: controller.signal,
		});

		setIsSearching(true);
		setSearchError(null);
		try {
			// Refresh every previously loaded page so returning to a long list keeps its place.
			const refreshed: Person[] = [];
			let nextPage = firstPage;
			let reachedEnd = false;
			while (nextPage < firstPage + pageCount) {
				const response = await fetchPage(nextPage);
				if (requestVersion !== searchRequestVersion.current) return;
				if (response.status === 401) {
					setAuthenticated(false);
					setUnauthenticated(true);
					return;
				}
				if (response.status === 403) {
					window.location.href = "/forbidden";
					return;
				}
				if (!response.ok) throw new Error(`Directory search failed (${response.status})`);
				const batch: Person[] = await response.json();
				if (requestVersion !== searchRequestVersion.current) return;
				refreshed.push(...(randomBrowse ? spreadYaleMojis(batch) : batch));
				nextPage++;
				reachedEnd = batch.length < PAGE_SIZE;
				if (reachedEnd) break;
			}
			setAuthenticated(true);
			setPeople(previous => {
				const result = firstPage === 0 ? [] : [...previous];
				const seen = new Set(result.map(person => person.netid));
				for (const person of refreshed) {
					if (person.netid && seen.has(person.netid)) continue;
					result.push(person);
					seen.add(person.netid);
				}
				return result;
			});
			nextPageRef.current = nextPage;
			setHasReachedEnd(reachedEnd);
			if (!reachedEnd) fetchPage(nextPage).catch(() => {});
		} catch (error) {
			if (controller.signal.aborted || requestVersion !== searchRequestVersion.current) return;
			console.error(error);
			setSearchError("Could not load directory results. Please try again.");
		} finally {
			if (!controller.signal.aborted && requestVersion === searchRequestVersion.current) setIsSearching(false);
		}
	}, [filters, query, searchMode, browseSeed, setAuthenticated]);

	const getTodaysBirthdays = async (signal: AbortSignal) => {
		let response;
		try {
			response = await fetch(`${API_URL}${API.people}`, {
				method: "POST",
				signal,
				credentials: "include",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					filters: {
						school: YALE_COLLEGE,
						birth_day: new Date().getDate(),
						birth_month: new Date().getMonth() + 1,
					},
					page_size: 30,
				}),
			});
		} catch(e) {
			if (signal.aborted) return;
			console.error(e);
			return;
		}
		if(!response) {
			console.error("No response from server");
			return;
		}
		if(!response.ok) {
			if(response.status === 401) {
				setUnauthenticated(true);
				return;
			}
			if(response.status === 403) {
				window.location.href = "/forbidden";
				return;
			}
			console.error("Error fetching people", response.status, response.statusText, await response.text());
			return;
		}
		const newPeople: Person[] = await response.json();
		if (!signal.aborted) setBirthdayPeople(newPeople);
	};

	useEffect(() => {
		const onReturn = () => {
			if (document.visibilityState === "visible") setReturnCount(count => count + 1);
		};
		const onPageShow = (event: PageTransitionEvent) => {
			if (event.persisted) onReturn();
		};
		document.addEventListener("visibilitychange", onReturn);
		window.addEventListener("pageshow", onPageShow);
		return () => {
			document.removeEventListener("visibilitychange", onReturn);
			window.removeEventListener("pageshow", onPageShow);
		};
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		getTodaysBirthdays(controller.signal).catch(error => {
			if (!controller.signal.aborted) console.error(error);
		});
		return () => controller.abort();
	}, [returnCount]);

	useEffect(() => {
		setIsSearching(true);
		const debounce = setTimeout(() => {
			getPeople(0, Math.max(1, nextPageRef.current));
		}, 150);
		return () => {
			clearTimeout(debounce);
			activeSearchRequest.current?.abort();
		};
	}, [getPeople, returnCount]);

	useEffect(() => {
		if (filters && !isSearching && (people.length > 0 || hasReachedEnd)) {
			setHomeCache({
				people,
				birthdayPeople,
				filters,
				query,
				searchMode,
				currentPage: nextPageRef.current,
				hasReachedEnd,
				browseSeed,
			});
		}
	}, [people, birthdayPeople, filters, query, searchMode, hasReachedEnd, browseSeed, isSearching]);

	if(isUnauthenticated) {
		return (
			<>
				<MobileLoadingOverlay ready={isCompact !== null} />
				<Splash />
			</>
		);
	}

	const filtersAreDefault = filtersAreDefaultBrowse(filters);

	const showBirthdays = filtersAreDefault && query.length === 0 && birthdayPeople.length > 0 && people.length !== 1;

	const onQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
		setSearchboxText(e.target.value);
	};

	const onSubmit = () => {
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		nextPageRef.current = 0;
		setBrowseSeed(getRandomBrowseSeed());
		setQuery(searchboxText);
		sendGAEvent("event", "search", { query: searchboxText });
	}

	const onSearchModeChange = (mode: SearchMode) => {
		if (mode === searchMode) return;
		setIsSearching(true);
		invalidateHomeCache();
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		nextPageRef.current = 0;
		setSearchError(null);
		setQuery("");
		setSearchMode(mode);
	};

	const onFeelingLucky = () => {
		const candidates = people.length > 0 ? people : birthdayPeople;
		if(candidates.length === 0) return;
		const person = candidates[Math.floor(Math.random() * candidates.length)];
		if(person) setLuckyPerson(person);
	};

	const setFilterValues = (updates: Record<string, string[]>) => {
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		nextPageRef.current = 0;
		setBrowseSeed(getRandomBrowseSeed());
		setFilters((previous) => ({ ...previous, ...updates }));
	};
	const setFilterValue = (key: string, newValue: string[]) => setFilterValues({ [key]: newValue });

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
				nextPageRef.current = 0;
				setBrowseSeed(getRandomBrowseSeed());
			}}
			onSubmit={onSubmit}
			wrapperClassName={wrapperClassName}
		/>
	);

	const reset = () => {
		setIsSearching(true);
		activeSearchRequest.current?.abort();
		searchRequestVersion.current++;
		setPeople([]);
		setHasReachedEnd(false);
		nextPageRef.current = 0;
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
			{showBirthdays && <BirthdaySection people={birthdayPeople} />}
			<PeopleGrid
				people={displayedPeople}
				loadMoreFunction={() => { if (!isSearching && !hasReachedEnd) getPeople(nextPageRef.current); }}
				hasReachedEnd={hasReachedEnd}
				isSearching={isSearching}
				sectionTitle={showBirthdays ? "Some Cool People" : undefined}
			/>
			{luckyPerson && (
				<PersonModal
					person={luckyPerson}
					onClose={() => setLuckyPerson(null)}
				/>
			)}
		</>
	);
}
