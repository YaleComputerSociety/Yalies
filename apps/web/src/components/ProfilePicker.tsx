import { useId, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faXmark } from "@fortawesome/free-solid-svg-icons";
import { formatCardMajor } from "@/helpers/cardLabels";
import MajorIcon from "./MajorIcon";
import inputStyles from "./input.module.scss";
import styles from "./changerequestmodal.module.scss";

export default function ProfilePicker({ label, value, searchOptions, display, onChange }: {
	label: "Major" | "Country" | "State";
	value: string;
	searchOptions: (query: string) => readonly string[];
	display?: (value: string) => string;
	onChange: (value: string) => void;
}) {
	const id = useId();
	const [search, setSearch] = useState<string | null>(null);
	const [active, setActive] = useState(-1);
	const open = search !== null;
	const matches = open ? searchOptions(search) : [];
	const major = label === "Major";
	const plural = label === "Country" ? "Countries" : label + "s";
	const text = (item: string) => major && item !== "Undeclared" ? formatCardMajor(item) : display?.(item) ?? item;

	const updateSearch = (query: string | null) => {
		setSearch(query);
		setActive(-1);
	};
	const choose = (item: string) => {
		onChange(item);
		updateSearch(null);
	};

	return (
		<div className={label === "State" ? undefined : styles.full}>
			<label htmlFor={id}>{label}</label>
			<div className={styles.picker}>
				{major && !open && value && (
					<span className={styles.selection} aria-hidden="true">
						<MajorIcon major={value} /><span>{text(value)}</span>
					</span>
				)}
				<input
					id={id}
					role="combobox"
					aria-expanded={open}
					aria-controls={id + "-list"}
					aria-activedescendant={matches[active] ? id + "-" + active : undefined}
					aria-autocomplete="list"
					autoComplete="off"
					className={inputStyles.input}
					placeholder={"Search " + plural.toLowerCase()}
					value={search ?? text(value)}
					title={open ? undefined : value}
					onFocus={() => updateSearch("")}
					onClick={() => { if(!open) updateSearch(""); }}
					onBlur={() => updateSearch(null)}
					onChange={event => updateSearch(event.target.value)}
					onKeyDown={event => {
						if(event.key === "Escape") updateSearch(null);
						if(event.key === "Enter" && matches[active]) choose(matches[active]);
						if(event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
						event.preventDefault();
						if(!open) return updateSearch("");
						if(!matches.length) return;
						const next = event.key === "ArrowDown" ? (active + 1) % matches.length
							: active <= 0 ? matches.length - 1 : active - 1;
						setActive(next);
						document.getElementById(id + "-" + next)?.scrollIntoView({ block: "nearest" });
					}}
				/>
				{value && !open ? (
					<button type="button" className={styles.clear} aria-label={"Clear " + label.toLowerCase()} onClick={() => choose("")}>
						<FontAwesomeIcon icon={faXmark} />
					</button>
				) : <span className={styles.chevron}><FontAwesomeIcon icon={faChevronDown} /></span>}
				<ul role="listbox" aria-label={plural} id={id + "-list"} className={styles.options} hidden={!open}>
					{matches.map((item, index) => (
						<li key={item} id={id + "-" + index} role="option" title={item}
							aria-selected={item === value} data-active={index === active}
							onMouseDown={event => event.preventDefault()} onClick={() => choose(item)}>
							{major && <MajorIcon major={item} />}{text(item)}
						</li>
					))}
					{open && !matches.length && <li role="presentation"><span role="status">No matching {plural.toLowerCase()}</span></li>}
				</ul>
			</div>
		</div>
	);
}
