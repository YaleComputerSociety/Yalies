"use client";

import { useState } from "react";
import type { ResultPerson } from "@/helpers/yalemojiOrdering";
import { Person } from "yalies-shared";
import styles from "./birthdaysection.module.scss";
import gridStyles from "./peoplegrid.module.scss";
import PersonModal from "./PersonModal";
import CardContactActions from "./CardContactActions";
import PersonCardShell, { BirthdayChip } from "./PersonCardShell";
import SaveToListButton from "./SaveToListButton";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCake, faGraduationCap, faHouse } from "@fortawesome/free-solid-svg-icons";
import { COLLEGE_SHIELDS } from "@/consts";
import { formatCardCollegeYear, formatCardMajor } from "@/helpers/cardLabels";
import MajorIcon from "./MajorIcon";
import YaleMojiLink from "./YaleMojiLink";
import { getMajorIconKind } from "@/helpers/majorIconKind";

function CollegeIcon({ collegeCode }: { collegeCode: string }) {
	const shield = COLLEGE_SHIELDS[collegeCode];
	if (!shield) return null;
	return <img src={shield} alt={collegeCode} className={gridStyles.college_shield} />;
}

function formatHometown(person: Person) {
	if (!person.address) return "";
	return person.address
		.replace(/\s+\d{5}(?:-\d{4})?\b/g, "")
		.replace(/[,\s]+$/, "")
		.trim();
}

export default function BirthdaySection({ people, hasHiddenPeople, onLoadMore, isLoading }: {
	people: ResultPerson[];
	hasHiddenPeople: boolean;
	onLoadMore?: () => void;
	isLoading: boolean;
}) {
	const [selectedPerson, setSelectedPerson] = useState<Person | null>(null);

	if (people.length === 0 && !hasHiddenPeople) return null;

	return (
		<>
			<div className={gridStyles.people_grid}>
				<div className={styles.header}>
					<FontAwesomeIcon icon={faCake} />
					<span>Birthdays Today</span>
				</div>
				{people.map(person => {
					const hasCollegeShield = person.college_code && person.college_code in COLLEGE_SHIELDS;
					const collegeYearText = formatCardCollegeYear(person);
					const hometownText = formatHometown(person);

					const detailRows = [
						collegeYearText && (
							<div key="college_year" className={gridStyles.row}>
								{hasCollegeShield ? (
									<CollegeIcon collegeCode={person.college_code!} />
								) : person.year ? (
									<FontAwesomeIcon icon={faGraduationCap} />
								) : null}
								<span title={person.college}>{collegeYearText}</span>
							</div>
						),
						person.major && person.major.trim().toLowerCase() !== "undeclared" && (
							<div key="major" className={`${gridStyles.row} ${gridStyles.major_row}`} data-major-icon={getMajorIconKind(person.major)}>
								<MajorIcon major={person.major} />
								<span title={person.major}>{formatCardMajor(person.major)}</span>
							</div>
						),
						hometownText && (
							<div key="hometown" className={gridStyles.row}>
								<FontAwesomeIcon icon={faHouse} />
								<span>{hometownText}</span>
							</div>
						),
						<BirthdayChip key="birthday" person={person} />,
					];


					return (
						<PersonCardShell
							key={person.netid}
							revealIndex={person.revealIndex}
							person={person}
							onOpen={() => setSelectedPerson(person)}
						>
							<div className={gridStyles.info_box}>
								<div className={gridStyles.photo_column}>
									<div className={gridStyles.profile_image_frame}>
										<img
											className={gridStyles.profile_image}
											src={person.image || "/no_image.png"}
											alt={`${person.first_name} ${person.last_name}`}
											loading="lazy"
											decoding="async"
											onError={event => {
												if(event.currentTarget.getAttribute("src") === "/no_image.png") return;
												event.currentTarget.src = "/no_image.png";
											}}
										/>
									</div>
									<CardContactActions person={person} />
								</div>
								<div className={gridStyles.details}>
									{person.netid && <SaveToListButton person={person} className={gridStyles.save_to_list} />}
									<div className={gridStyles.name_row}>
										<h3 className={gridStyles.name}>{person.first_name} {person.last_name}</h3>
									</div>
									{detailRows}
								</div>
							</div>
						</PersonCardShell>
					);
				})}
				{hasHiddenPeople && (
					<div className={styles.preview}>
						<div className={styles.card_stack} aria-hidden="true"><span /></div>
						<div className={styles.preview_content}>
							<h3>See all birthdays today</h3>
							<YaleMojiLink className={styles.create_link} href="https://yalemoji.com/create"
								target="_blank" rel="noopener noreferrer">Create your Yalemoji</YaleMojiLink>
						</div>
					</div>
				)}
				{onLoadMore && <button type="button" className={styles.load_more} onClick={onLoadMore} disabled={isLoading}>
					{isLoading ? "Loading…" : "Load more birthdays"}
				</button>}
			</div>
			{selectedPerson && (
				<PersonModal
					person={selectedPerson}
					onClose={() => setSelectedPerson(null)}
				/>
			)}
		</>
	);
}
