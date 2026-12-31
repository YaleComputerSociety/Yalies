"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ResultPerson } from "@/helpers/yalemojiOrdering";
import { Person, formatHometown } from "yalies-shared";
import styles from "./peoplegrid.module.scss";
import PersonModal from "./PersonModal";
import CardContactActions from "./CardContactActions";
import PersonCardShell, { BirthdayChip } from "./PersonCardShell";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGraduationCap, faHouse, faUsers } from "@fortawesome/free-solid-svg-icons";
import InfiniteScroll from "react-infinite-scroll-component";
import { COLLEGE_SHIELDS } from "@/consts";
import SaveToListButton from "./SaveToListButton";
import { getSavedEntry, useSavedLists } from "@/hooks/useSavedLists";
import { formatCardCollegeYear, formatCardMajor } from "@/helpers/cardLabels";
import { hometownTag, type SearchTag } from "@/helpers/naturalSearch";
import MajorIcon from "./MajorIcon";

export const CardFilterContext = createContext<((person: Person, tag: SearchTag) => void) | null>(null);

function CollegeIcon({ collegeCode }: { collegeCode: string }) {
	const shield = COLLEGE_SHIELDS[collegeCode];
	if(!shield) return null;
	return <img src={shield} alt={collegeCode} className={styles.college_shield} />;
}

function LoadingIcon() {
	return (
		<div className={styles.loading_icon_container}>
			<img src="/logo.svg" alt="Loading" className={styles.loading_icon} />
		</div>
	);
}

export default function PeopleGrid({
	people,
	endCard,
	loadMoreFunction,
	hasReachedEnd,
	isSearching,
	sectionTitle,
	sectionIcon = <FontAwesomeIcon icon={faUsers} />,
	sectionColor,
	showSavedNotes = false,
	currentListId,
	paginationLength,
	emptyMessage = "No results found. Try a different search or adjust your filters.",
}: {
	people: ResultPerson[];
	endCard?: React.ReactNode;
	loadMoreFunction: () => void;
	hasReachedEnd: boolean;
	isSearching?: boolean;
	sectionTitle?: string;
	sectionIcon?: React.ReactNode;
	sectionColor?: string;
	showSavedNotes?: boolean;
	currentListId?: number;
	paginationLength?: number;
	emptyMessage?: string;
}) {
	const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);
	const filterBy = useContext(CardFilterContext);
	const savedLists = useSavedLists();
	const loadMoreTarget = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if(paginationLength === undefined || hasReachedEnd || isSearching || !loadMoreTarget.current) return;
		const observer = new IntersectionObserver(entries => {
			if(entries.some(entry => entry.isIntersecting)) loadMoreFunction();
		}, { rootMargin: "400px" });
		observer.observe(loadMoreTarget.current);
		return () => observer.disconnect();
	}, [hasReachedEnd, isSearching, loadMoreFunction, paginationLength]);

	const peopleElems = people.map(person => {
		const hasCollegeShield = person.college_code && person.college_code in COLLEGE_SHIELDS;

		const collegeYearText = formatCardCollegeYear(person);
		const hometownText = formatHometown(person);

		const chip = (kind: string, label: string, tag: SearchTag | null, icon: React.ReactNode) => {
			if(!label) return null;
			const content = <>{icon}<span title={label}>{label}</span></>;
			if(!filterBy || !tag) return <div key={kind} data-chip={kind} className={styles.row}>{content}</div>;
			return <button type="button" key={kind} data-chip={kind} className={styles.row}
				title={`Filter by ${tag.value}`} aria-label={`Filter by ${tag.value}`} onClick={event => {
					event.stopPropagation();
					filterBy(person, tag);
				}}>{content}</button>;
		};
		const detailRows = [
			chip("college_year", collegeYearText, person.college ? { field: "college", value: person.college }
				: person.year ? { field: "year", value: String(person.year) } : null,
			hasCollegeShield ? <CollegeIcon collegeCode={person.college_code!} />
				: person.year ? <FontAwesomeIcon icon={faGraduationCap} /> : null),
			person.major && person.major.trim().toLowerCase() !== "undeclared" &&
				chip("major", formatCardMajor(person.major), { field: "major", value: person.major },
					<MajorIcon major={person.major} />),
			chip("hometown", hometownText, hometownTag(hometownText, person.address_state, person.address_country),
				<FontAwesomeIcon icon={faHouse} />),
			Boolean(person.birth_month && person.birth_day) && <BirthdayChip key="birthday" person={person} />,
		];


		const photo = <img
			className={styles.profile_image}
			src={person.image || "/no_image.png"}
			alt={`${person.first_name} ${person.last_name}`}
			loading="lazy"
			decoding="async"
			onError={event => {
				if(event.currentTarget.getAttribute("src") === "/no_image.png") return;
				event.currentTarget.src = "/no_image.png";
			}}
		/>;
		const saveButton = person.netid &&
			<SaveToListButton person={person} currentListId={currentListId} className={styles.save_to_list} />;
		const openProfile = (event: React.SyntheticEvent) => {
			event.stopPropagation();
			setSelectedPerson(person);
		};

		const cardContent = (
			<div className={styles.info_box}>
				<div className={styles.photo_column}>
					<div className={styles.profile_image_frame}>{photo}</div>
					<CardContactActions person={person} />
				</div>
				<div className={styles.details}>
					{saveButton}
					<div className={styles.name_row}>
						<h3 className={styles.name}>
							{/* A <button> is a solid block. A long name must wrap around the save button. */}
							<span role="button" tabIndex={0} className={styles.open_profile} onClick={openProfile}
								onKeyDown={event => {
									if(event.key !== "Enter" && event.key !== " ") return;
									event.preventDefault();
									openProfile(event);
								}}>{person.first_name} {person.last_name}</span>
						</h3>
					</div>
					{detailRows}
				</div>
			</div>
		);

		return (
			<PersonCardShell key={person.netid} person={person} onOpen={() => setSelectedPerson(person)}
				revealIndex={person.revealIndex}
				notePreview={showSavedNotes ? getSavedEntry(savedLists, person)?.note : undefined}>
				{cardContent}
			</PersonCardShell>
		);
	});

	const showEmpty = !endCard && !isSearching && hasReachedEnd && people.length === 0;

	return (
		<>
			{isSearching && people.length === 0 && <LoadingIcon />}
			{showEmpty && (
				<div style={{ textAlign: "center", padding: "40px 20px", color: "#64748b" }}>
					{emptyMessage}
				</div>
			)}
			<InfiniteScroll
				style={{ overflow: "visible" }}
				className={`${styles.people_grid} ${showSavedNotes ? styles.saved_grid : ""}`}
				dataLength={paginationLength ?? people.length}
				next={loadMoreFunction}
				hasMore={!hasReachedEnd}
				loader={<LoadingIcon />}
			>
				{sectionTitle && (
					<div className={styles.section_header} style={{ color: sectionColor }}>
						{sectionIcon}
						{sectionTitle}
					</div>
				)}
				{peopleElems}{endCard}
			</InfiniteScroll>
			{paginationLength !== undefined && <div ref={loadMoreTarget} aria-hidden="true" />}
			{selectedPerson && (
				<PersonModal
					person={selectedPerson}
					currentListId={currentListId}
					onClose={() => setSelectedPerson(null)}
				/>
			)}
		</>
	);
};
