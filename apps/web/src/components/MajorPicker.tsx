import { useId, useState } from "react";
import { ALLOWED_MAJORS } from "yalies-shared";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faXmark } from "@fortawesome/free-solid-svg-icons";
import MajorIcon from "./MajorIcon";
import inputStyles from "./input.module.scss";
import styles from "./changerequestmodal.module.scss";

export default function MajorPicker({ value, onChange }: {
	value: string;
	onChange: (major: string) => void;
}) {
	const id = useId();
	// The search text is never submitted. A closed picker displays the last committed choice.
	const [search, setSearch] = useState<string | null>(null);
	const open = search !== null;
	const query = search?.trim().toLowerCase() ?? "";
	const matches = ALLOWED_MAJORS.filter(major => major.toLowerCase().includes(query));
	const exact = matches.findIndex(major => major.toLowerCase() === query);
	if(exact > 0) matches.unshift(...matches.splice(exact, 1));

	const choose = (major: string) => {
		onChange(major);
		setSearch(null);
	};

	return (
		<div className={styles.full}>
			<label htmlFor={id}>Major</label>
			<div className={styles.picker}>
				{!open && value && (
					<span className={styles.selection} aria-hidden="true">
						<MajorIcon major={value} /><span>{value}</span>
					</span>
				)}
				<input
					id={id}
					role="combobox"
					aria-expanded={open}
					aria-controls={id + "-list"}
					aria-autocomplete="list"
					autoComplete="off"
					className={inputStyles.input}
					placeholder="Search majors"
					value={search ?? value}
					title={open ? undefined : value}
					onClick={() => { if(!open) setSearch(""); }}
					onBlur={() => setSearch(null)}
					onChange={event => setSearch(event.target.value)}
				/>
				{value && !open ? (
					<button type="button" className={styles.clear} aria-label="Clear major" onClick={() => choose("")}>
						<FontAwesomeIcon icon={faXmark} />
					</button>
				) : <span className={styles.chevron}><FontAwesomeIcon icon={faChevronDown} /></span>}
				<ul role="listbox" aria-label="Majors" id={id + "-list"} className={styles.options} hidden={!open}>
					{open && matches.map(major => (
						<li key={major} role="option"
							aria-selected={major === value}
							onMouseDown={event => event.preventDefault()} onClick={() => choose(major)}>
							<MajorIcon major={major} />{major}
						</li>
					))}
					{open && !matches.length && <li role="presentation"><span role="status">No matching majors</span></li>}
				</ul>
			</div>
		</div>
	);
}
