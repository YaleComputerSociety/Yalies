"use client";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { ResultPerson } from "@/helpers/yalemojiOrdering";
import { Person, formatHometown } from "yalies-shared";
import styles from "./peoplegrid.module.scss";
import CardDeck from "./CardDeck";
import ChipRow from "./ChipRow";
import PersonModal from "./PersonModal";
import CardContactActions from "./CardContactActions";
import PersonCardShell, { BirthdayChip } from "./PersonCardShell";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGraduationCap, faHouse, faUsers } from "@fortawesome/free-solid-svg-icons";
import InfiniteScroll from "react-infinite-scroll-component";
import { COLLEGE_SHIELDS } from "@/consts";
import SaveToListButton from "./SaveToListButton";
import { getSavedEntry, useSavedLists } from "@/hooks/useSavedLists";
import { cardNameLayout, formatCardCollegeYear, formatCardMajor } from "@/helpers/cardLabels";
import { hometownTag, type SearchTag } from "@/helpers/naturalSearch";
import { COLLEGE_TONES } from "@/helpers/chipColors";
import MajorIcon, { majorColor } from "./MajorIcon";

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
	layout = "classic",
	endCard,
	loadMoreFunction,
	hasReachedEnd,
	isSearching,
	sectionTitle,
	showSavedNotes = false,
	currentListId,
	paginationLength,
	emptyMessage = "No results found. Try a different search or adjust your filters.",
}: {
	people: ResultPerson[];
	layout?: "classic" | "portrait" | "years" | "deck";
	endCard?: React.ReactNode;
	loadMoreFunction: () => void;
	hasReachedEnd: boolean;
	isSearching?: boolean;
	sectionTitle?: string;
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
			const style = (kind === "major" && tag ? { "--tone": majorColor(tag.value), "--tone-dark": majorColor(tag.value) }
				: kind === "college_year" && hasCollegeShield ? {
					"--tone": COLLEGE_TONES[person.college_code!],
					"--crest": `url(${COLLEGE_SHIELDS[person.college_code!]})`,
				} : undefined) as React.CSSProperties | undefined;
			const content = <>{icon}<span title={label}>{label}</span></>;
			if(!filterBy || !tag) return <div key={kind} data-chip={kind} style={style} className={styles.row}>{content}</div>;
			return <button type="button" key={kind} data-chip={kind} style={style} className={styles.row}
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
		const nameLayout = cardNameLayout(person.first_name, person.last_name);
		// PersonCardShell places the Yalemoji over this empty slot.
		const yalemojiSlot = <span data-yalemoji-slot className={styles.yalemoji_slot} />;
		const openProfile = (event: React.MouseEvent) => {
			event.stopPropagation();
			setSelectedPerson(person);
		};

		const cardContent = layout === "classic" ? (
			<div className={styles.info_box}>
				<div className={styles.photo_column}>
					<div className={styles.profile_image_frame}>{photo}</div>
					<CardContactActions person={person} />
				</div>
				<div className={styles.details}>
					{saveButton}
					<div className={styles.name_row}>
						<h3 className={styles.name}>
							<button className={styles.open_profile} onClick={openProfile}>{person.first_name} {person.last_name}</button>
						</h3>
					</div>
					{detailRows}
				</div>
			</div>
		) : (
			<div className={styles.id_card}>
				<div className={styles.id_head}>
					{photo}
					{saveButton}
				</div>
				<h3 className={styles.id_name} style={{ "--name-size": nameLayout.size } as React.CSSProperties}>
					<button className={styles.open_profile} onClick={openProfile}>
						<span className={styles.name_line}><span>{person.first_name}</span>{nameLayout.yalemojiLine === "first" && yalemojiSlot}</span>{" "}
						<span className={styles.name_line}><span>{person.last_name}</span>{nameLayout.yalemojiLine === "last" && yalemojiSlot}</span>
					</button>
				</h3>
				<ChipRow className={styles.id_chips}>{detailRows}</ChipRow>
				<CardContactActions person={person} chips className={styles.id_contacts} />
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

	const groups = new Map<string, React.ReactNode[]>();
	if(layout === "years") people.forEach(({ year }, index) => {
		const title = year ? `Class of ${year}` : "Other Yalies";
		if(!groups.has(title)) groups.set(title, []);
		groups.get(title)!.push(peopleElems[index]);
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
			{layout === "deck" ? (
				<>
					{(people.length > 0 || endCard) && <CardDeck title={sectionTitle!}>{peopleElems}{endCard}</CardDeck>}
					{!hasReachedEnd && !isSearching && <button className={styles.more} onClick={loadMoreFunction}>Load more cards</button>}
				</>
			) : layout === "years" ? (
				<>
					{Array.from(groups, ([title, cards]) => <CardDeck key={title} title={title}>{cards}</CardDeck>)}
					{!hasReachedEnd && !isSearching && <button className={styles.more} onClick={loadMoreFunction}>Load more results</button>}
				</>
			) : (
				<InfiniteScroll
					style={{ overflow: "visible" }}
					className={`${styles.people_grid} ${layout === "portrait" ? styles.portrait : ""} ${showSavedNotes ? styles.saved_grid : ""}`}
					dataLength={paginationLength ?? people.length}
					next={loadMoreFunction}
					hasMore={!hasReachedEnd}
					loader={<LoadingIcon />}
				>
					{sectionTitle && (
						<div className={styles.section_header}>
							<FontAwesomeIcon icon={faUsers} />
							{sectionTitle}
						</div>
					)}
					{peopleElems}{endCard}
				</InfiniteScroll>
			)}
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
