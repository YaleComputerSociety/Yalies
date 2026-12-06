"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCaretDown, faCheck, faPlus } from "@fortawesome/free-solid-svg-icons";
import { Lexend_Deca } from "next/font/google";
import { usePopoverPosition } from "@/hooks/usePopoverPosition";
import { bulkAddToList, loadSavedLists, useSavedLists } from "@/hooks/useSavedLists";
import styles from "./addalltolistbutton.module.scss";
import menuStyles from "./savetolistbutton.module.scss";

const listFont = Lexend_Deca({ subsets: ["latin"] });

export default function AddAllToListButton({ netids }: { netids: string[] | null }) {
	const { lists, defaultListId, entries } = useSavedLists();
	const trigger = useRef<HTMLButtonElement>(null);
	const menu = useRef<HTMLDivElement>(null);
	const menuId = useId();
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [status, setStatus] = useState("");
	const position = usePopoverPosition(open, trigger, menu, 260, "start");

	useEffect(() => {
		if(!open) return;
		const dismissOutside = (event: Event) => {
			const target = event.target as Node;
			if(!trigger.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
		};
		document.addEventListener("pointerdown", dismissOutside);
		document.addEventListener("focusin", dismissOutside);
		return () => {
			document.removeEventListener("pointerdown", dismissOutside);
			document.removeEventListener("focusin", dismissOutside);
		};
	}, [open]);

	const menuVisible = position.visibility === "visible";
	useEffect(() => {
		if(open && menuVisible) menu.current?.focus({ preventScroll: true });
	}, [open, menuVisible]);

	useEffect(() => {
		if(!status) return;
		const timeout = setTimeout(() => setStatus(""), 3500);
		return () => clearTimeout(timeout);
	}, [status]);

	const save = async (destination: { list_id: number } | { name: string }) => {
		if(busy || !netids?.length) return;
		setBusy(true);
		setError("");
		try {
			const result = await bulkAddToList(netids, destination);
			setStatus(result.added
				? `${result.added} ${result.added === 1 ? "person" : "people"} added to ${result.name}.`
				: `Everyone is already in ${result.name}.`);
			if(menu.current?.contains(document.activeElement)) trigger.current?.focus();
			setOpen(false);
			setName("");
		} catch(error) {
			setError(error instanceof Error ? error.message : "Could not add people to the list.");
		} finally {
			setBusy(false);
		}
	};

	return <div className={styles.control}
		onKeyDown={event => {
			if(event.key !== "Escape" || !open) return;
			event.stopPropagation();
			trigger.current?.focus();
			setOpen(false);
		}}>
		<button ref={trigger} type="button" className={styles.button} aria-expanded={open}
			aria-controls={open ? menuId : undefined} disabled={!netids?.length}
			onClick={() => {
				if(!open) {
					setStatus("");
					setError("");
					void loadSavedLists();
				}
				setOpen(!open);
			}}>
			Add all to list <FontAwesomeIcon icon={faCaretDown} />
		</button>
		<span className={styles.status} role="status">{status}</span>
		{open && createPortal(
			<div ref={menu} id={menuId} className={`${menuStyles.menu} ${styles.dropdown} ${listFont.className}`}
				style={position} role="group" aria-label="Save to" aria-busy={busy} tabIndex={-1}>
				<div className={menuStyles.menu_title}>Save to</div>
				{lists.map(list => {
					const allSaved = netids?.every(netid => entries[netid]?.listIds.includes(list.id));
					return <button key={list.id} type="button" className={`${menuStyles.menu_item} ${allSaved ? menuStyles.checked : ""}`}
						aria-disabled={busy} onClick={() => void save({ list_id: list.id })}>
						<span className={menuStyles.checkbox} aria-hidden="true">{allSaved && <FontAwesomeIcon icon={faCheck} />}</span>
						<span className={menuStyles.menu_label}>{list.name}</span>
						{defaultListId === list.id && <span className={menuStyles.default_tag}>Default</span>}
					</button>;
				})}
				<form className={menuStyles.new_list} onSubmit={event => {
					event.preventDefault();
					if(name.trim()) void save({ name: name.trim() });
				}}>
					<FontAwesomeIcon icon={faPlus} />
					<input value={name} onChange={event => setName(event.target.value)} placeholder="New list"
						aria-label="New list name" maxLength={50} readOnly={busy} />
					{name.trim() && <button type="submit" className={styles.button} aria-disabled={busy}>Add</button>}
				</form>
				{busy && <p className={styles.feedback} role="status">Adding…</p>}
				{error && <p className={styles.feedback} role="alert">{error}</p>}
			</div>, document.body
		)}
	</div>;
}
