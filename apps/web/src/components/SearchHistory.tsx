"use client";

import { useEffect, useRef, useState } from "react";
import { API } from "yalies-shared";
import { API_URL } from "@/consts";
import type { SearchMode } from "@/helpers/searchQuery";
import styles from "./searchhistory.module.scss";

type Entry = { query: string; mode: SearchMode; at: string };

export default function SearchHistory({ repeat }: { repeat: (query: string, mode: SearchMode) => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [open, setOpen] = useState(false);
	const [entries, setEntries] = useState<Entry[] | null>(null);
	const [failed, setFailed] = useState(false);
	useEffect(() => {
		if(!open) return;
		const controller = new AbortController();
		async function load() {
			const response = await fetch(API_URL + API.peopleHistory, {
				credentials: "include", cache: "no-store", signal: controller.signal,
			});
			if(!response.ok) throw new Error();
			const rows: Entry[] = await response.json();
			if(!controller.signal.aborted) setEntries(rows);
		}
		void load().catch(() => { if(!controller.signal.aborted) setFailed(true); });
		return () => controller.abort();
	}, [open]);

	useEffect(() => {
		if(!entries?.length) return;
		const expires = Date.parse(entries[entries.length - 1].at) + 86400000;
		const timer = setTimeout(() => setEntries(entries.filter(row => Date.parse(row.at) + 86400000 > Date.now())),
			Math.max(0, expires - Date.now() + 1));
		return () => clearTimeout(timer);
	}, [entries]);

	return <>
		<button className={styles.trigger} onClick={() => {
			dialog.current?.showModal();
			setOpen(true);
		}}>Recent searches</button>
		<dialog ref={dialog} className={styles.dialog} aria-label="Recent searches" onClose={() => {
			setOpen(false);
			setEntries(null);
			setFailed(false);
		}}>
			<header>
				<h2>Recent searches</h2>
				<button aria-label="Close history" onClick={() => dialog.current?.close()}>×</button>
			</header>
			<p>Only you can see your last 24 hours here. Encrypted records are kept longer.</p>
			{failed ? <p role="alert">Couldn’t load your history. Try again.</p> :
				!entries ? <p>Loading…</p> : !entries.length ? <p>No searches in the last 24 hours.</p> :
					entries.map(entry => <button key={entry.mode + entry.query} className={styles.row} onClick={() => {
						dialog.current?.close();
						repeat(entry.query, entry.mode);
					}}>
						<span>{entry.query}{entry.mode === "initials" && <small> · Initials</small>}</span>
						<time dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}</time>
					</button>)}
		</dialog>
	</>;
}
