"use client";
import { API_URL, COLLEGE_SHIELDS } from "@/consts";

import { useEffect, useState, useRef } from "react";
import { Person, UserProfile, API, formatHometown } from "yalies-shared";
import styles from "./personmodal.module.scss";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { IconProp } from "@fortawesome/fontawesome-svg-core";
import {
	faCake,
	faGraduationCap,
	faHouse,
	faBuilding,
	faIdCard,
	faUser,
	faXmark,
} from "@fortawesome/free-solid-svg-icons";
import { faLinkedin, faInstagram } from "@fortawesome/free-brands-svg-icons";
import MajorIcon from "./MajorIcon";
import SaveToListButton from "./SaveToListButton";
import EmailCopyButton, { CopyButton } from "./EmailCopyButton";
import { normalizeExternalUrl } from "@/utils/externalUrl";
import { getSavedEntry, updateNote, useSavedLists } from "@/hooks/useSavedLists";

const MAX_NOTE_LENGTH = 1000;

export default function PersonModal({
	person,
	onClose,
	currentListId,
}: {
	person: Person;
	onClose: () => void;
	currentListId?: number;
}) {
	const hometown = formatHometown(person);
	const [userProfile, setUserProfile] = useState<UserProfile | null>(person.user_profile ?? null);
	const [isVisible, setIsVisible] = useState(false);
	const backdropRef = useRef<HTMLDivElement>(null);
	const savedLists = useSavedLists();
	const savedEntry = getSavedEntry(savedLists, person);
	const [noteDraft, setNoteDraft] = useState(savedEntry?.note ?? "");
	const [noteStatus, setNoteStatus] = useState("");

	useEffect(() => {
		setNoteDraft(savedEntry?.note ?? "");
	}, [savedEntry?.note]);

	const saveNote = async () => {
		if(!person.netid || !savedEntry || noteDraft === (savedEntry.note ?? "")) return;
		try {
			await updateNote(person.netid, savedEntry, noteDraft);
			setNoteStatus("Note saved");
		} catch(e) {
			console.error(e);
			setNoteStatus("Couldn't save your note. Try again.");
		}
	};

	useEffect(() => {
		requestAnimationFrame(() => setIsVisible(true));

		const handleEscape = (e: KeyboardEvent) => {
			if(e.key === "Escape") handleClose();
		};
		document.addEventListener("keydown", handleEscape);
		document.body.style.overflow = "hidden";

		return () => {
			document.removeEventListener("keydown", handleEscape);
			document.body.style.overflow = "";
		};
	}, []);

	useEffect(() => {

		if(userProfile) return;
		if(!person.netid) return;
		const fetchProfile = async () => {
			try {
				const response = await fetch(`${API_URL}${API.profile(person.netid!)}`, {
					method: "GET",
					credentials: "include",
					headers: {
						"Content-Type": "application/json",
					},
				});
				if(response.ok) {
					setUserProfile(await response.json());
				}
			} catch(e) {
				console.error(e);
			}
		};
		fetchProfile();
	}, [person.netid]);

	const handleClose = () => {
		setIsVisible(false);
		setTimeout(onClose, 200);
	};

	const onBackdropClick = (e: React.MouseEvent) => {
		if(e.target === backdropRef.current) handleClose();
	};

	const displayName = `${person.preferred_name || person.first_name} ${person.last_name}`;

	const birthdayDate = new Date();
	let birthdayString = "";
	if(person.birth_month && person.birth_day) {
		birthdayDate.setMonth(person.birth_month - 1);
		birthdayDate.setDate(person.birth_day);
		birthdayString = birthdayDate.toLocaleDateString("en-US", {
			month: "short",
			day: "numeric",
		});
	}
	const todayIsBirthday = person.birth_month === new Date().getMonth() + 1 && person.birth_day === new Date().getDate();
	const linkedinUrl = normalizeExternalUrl(userProfile?.linkedin_url);
	const instagramUrl = normalizeExternalUrl(userProfile?.instagram_url);
	const hasContactRow = person.email || person.netid || linkedinUrl || instagramUrl;

	return (
		<div
			ref={backdropRef}
			className={`${styles.backdrop} ${isVisible ? styles.visible : ""}`}
			onClick={onBackdropClick}
		>
			<div className={`${styles.modal} ${isVisible ? styles.visible : ""}`}>
				<button className={styles.close_button} onClick={handleClose}>
					<FontAwesomeIcon icon={faXmark} />
				</button>

				<div className={styles.header}>
					<div className={styles.photo_section}>
						{person.image ? (
							<img
								className={styles.profile_image}
								src={person.image}
								alt={displayName}
								decoding="async"
								onError={(e) => {

									const img = e.target as HTMLImageElement;
									const placeholder = img.nextElementSibling as HTMLElement;
									img.style.display = "none";
									if (placeholder) placeholder.style.display = "";
								}}
							/>
						) : null}
						<div
							className={styles.photo_placeholder}
							style={person.image ? { display: "none" } : {}}
						>
							<FontAwesomeIcon icon={faUser} />
						</div>
					</div>
					<div className={styles.header_info}>
						<div className={styles.name_row}>
							<h2 className={styles.name}>{displayName}</h2>
							{person.netid && <SaveToListButton person={person} currentListId={currentListId} />}
						</div>
						{person.pronouns && (
							<span className={styles.pronouns}>{person.pronouns}</span>
						)}
						<div className={styles.info_rows}>
							{person.college && (
								<div className={styles.info_row}>
									{person.college_code && COLLEGE_SHIELDS[person.college_code] ? (
										<img
											src={COLLEGE_SHIELDS[person.college_code]}
											alt={person.college_code}
											className={styles.college_shield}
										/>
									) : (
										<FontAwesomeIcon icon={faBuilding} />
									)}
									<span>{person.college}</span>
								</div>
							)}
							{person.year && (
								<div className={styles.info_row}>
									<FontAwesomeIcon icon={faGraduationCap} />
									<span>Class of {person.year}</span>
								</div>
							)}
							{person.school && (
								<div className={styles.info_row}>
									<FontAwesomeIcon icon={faBuilding} />
									<span>{person.school}</span>
								</div>
							)}
							{person.major && (
								<div className={styles.info_row}>
									<MajorIcon major={person.major} />
									<span>{person.major}</span>
								</div>
							)}
							{hometown && (
								<div className={styles.info_row}>
									<FontAwesomeIcon icon={faHouse} />
									<span>{hometown}</span>
								</div>
							)}
							{birthdayString && (
								<div className={styles.info_row}>
									<FontAwesomeIcon icon={faCake} />
									<span>{birthdayString}{todayIsBirthday ? " \u2014 Happy Birthday!" : ""}</span>
								</div>
							)}
						</div>
					</div>
				</div>

				{hasContactRow && (
					<div className={styles.contact_section}>
						{person.email && (
							<EmailCopyButton className={styles.contact_email} email={person.email} />
						)}
						{person.netid && (
							<CopyButton
								value={person.netid}
								displayValue={`NetID ${person.netid}`}
								icon={faIdCard}
								copyLabel="NetID"
								className={styles.contact_netid}
							/>
						)}
						{linkedinUrl && (
							<a className={styles.contact_social} href={linkedinUrl} target="_blank" rel="noopener noreferrer">
								<FontAwesomeIcon icon={faLinkedin as IconProp} /> LinkedIn
							</a>
						)}
						{instagramUrl && (
							<a className={styles.contact_social} href={instagramUrl} target="_blank" rel="noopener noreferrer">
								<FontAwesomeIcon icon={faInstagram as IconProp} /> Instagram
							</a>
						)}
					</div>
				)}

				{savedEntry && person.netid && (
					<div className={styles.note_section}>
						<label htmlFor={`saved-note-${person.netid}`} className={styles.note_label}>Private note</label>
						<textarea
							id={`saved-note-${person.netid}`}
							className={styles.note_input}
							placeholder="Only you can see this"
							rows={3}
							maxLength={MAX_NOTE_LENGTH}
							value={noteDraft}
							onChange={e => {
								setNoteDraft(e.target.value);
								setNoteStatus("");
							}}
							onBlur={saveNote}
						/>
						{noteStatus && <span className={styles.note_status} role="status">{noteStatus}</span>}
					</div>
				)}

			</div>
		</div>
	);
}
