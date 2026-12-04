"use client";

import type { Person } from "yalies-shared";
import { QUIZ_FIELDS, clueValue, personName, type QuizField } from "@/helpers/quiz";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCake, faGraduationCap, faHouse, faBook } from "@fortawesome/free-solid-svg-icons";
import card from "./peoplegrid.module.scss";
import styles from "./quizcard.module.scss";

function Redacted({ label, photo = false }: { label: string; photo?: boolean }) {
	return <span role="img" aria-label={`${label} hidden`} className={photo ? styles.pixelPhoto : styles.pixelText} />;
}

export default function QuizCard({ person, fields, includedFields }: { person: Person; fields: QuizField[]; includedFields: QuizField[] }) {
	const visible = (field: QuizField) => fields.includes(field);

	return <div className={`${card.people_grid} ${styles.stage}`}>
		<article className={`${card.person} ${styles.card}`} aria-label="Quiz ID card">
			<div className={card.info_box}>
				{includedFields.includes("picture") && <div className={card.photo_column}>
					<div className={card.profile_image_frame}>
						{visible("picture") ? <img key={person.image} className={card.profile_image} src={person.image || "/no_image.png"} alt={visible("name") ? personName(person) : "Person to identify"} onError={e => { if(!e.currentTarget.src.endsWith("/no_image.png")) e.currentTarget.src = "/no_image.png"; }} /> : <Redacted label="Picture" photo />}
					</div>
				</div>}
				<div className={card.details}>
					{includedFields.includes("name") && <div className={card.name_row}><h3 className={card.name}>{visible("name") ? personName(person) : <Redacted label="Name" />}</h3></div>}
					{QUIZ_FIELDS.filter(field => includedFields.includes(field.key) && field.key !== "name" && field.key !== "picture").map(field => {
						const value = clueValue(person, field.key);
						const icon = field.key === "birthday" ? faCake : field.key === "state" || field.key === "country" ? faHouse : field.key === "major" ? faBook : faGraduationCap;
						return <div key={field.key} className={card.row}>
							<FontAwesomeIcon icon={icon} />
							{visible(field.key) ? <span><span className={styles.fieldLabel}>{field.label}: </span>{value || "Unavailable"}</span> : <Redacted label={field.label} />}
						</div>;
					})}
				</div>
			</div>
		</article>
	</div>;
}
