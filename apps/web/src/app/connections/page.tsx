"use client";

import { useEffect, useState } from "react";
import { API_URL, TETHER_URL } from "@/consts";
import CourseTableIcon, { COURSETABLE_COLOR } from "@/components/CourseTableIcon";
import styles from "./connections.module.scss";

type Status = { participating: boolean; friends: "available" | "disabled" | "revoked" | "limited" | "unavailable" };

export default function Connections() {
	const [result, setResult] = useState<Status | null>();
	useEffect(() => {
		let request: AbortController;
		async function check() {
			request?.abort();
			request = new AbortController();
			const { signal } = request;
			setResult(undefined);
			if(document.hidden) return;
			try {
				const response = await fetch(API_URL + "/v3/tether/status", { credentials: "include", cache: "no-store", signal });
				if(!response.ok && response.status !== 429) throw new Error();
				const data = response.ok ? await response.json() : { participating: false, friends: "limited" };
				if(!signal.aborted) setResult(data);
			} catch {
				if(!signal.aborted) setResult(null);
			}
		}
		void check();
		document.addEventListener("visibilitychange", check);
		return () => { request.abort(); document.removeEventListener("visibilitychange", check); };
	}, []);
	return <main className={styles.page}>
		<h1>Connected apps</h1>
		<p>Choose which apps you use together and what each can share.</p>
		<a className={styles.setup} href={TETHER_URL} rel="noreferrer">
			{result?.participating ? "Manage connections" : "Set up connections"}
		</a>
		<section aria-live="polite">
			<span className={styles.icon} style={{ color: COURSETABLE_COLOR }}><CourseTableIcon /></span>
			<div>
				<h2>CourseTable friends</h2>
				{result === undefined ? <p>Checking access…</p>
					: !result || result.friends === "unavailable" ? <p>Friend search is currently unavailable.</p>
						: result.friends === "limited" ? <p>Too many requests right now. Try again in a minute.</p>
							: result.friends === "available" ? <p>Search your friends privately by college, major or class year.</p>
								: <p>Friend search is off. You can change your sharing preferences in Tether.</p>}
			</div>
		</section>
	</main>;
}
