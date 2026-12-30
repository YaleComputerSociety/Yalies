"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { API_URL, TETHER_URL } from "@/consts";
import { requestFriendsSearch } from "@/hooks/useHomeCache";
import styles from "./connections.module.scss";

type Status = { participating: boolean; friends: "available" | "disabled" | "revoked" | "unavailable" };

export default function Connections() {
	const router = useRouter();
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
				if(!response.ok) throw new Error();
				const data = await response.json();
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
		<p>In Tether, choose which Yale Computer Society apps you use together and what each can share. Signing in with Yalies doesn’t turn on sharing.</p>
		<a className={styles.setup} href={TETHER_URL} rel="noreferrer">
			{result?.participating ? "Manage connections" : "Set up Tether"}
		</a>
		<section aria-live="polite">
			<Image src="/apps-panel/coursetable.png" width={36} height={35} alt="" />
			<div>
				<h2>CourseTable friends</h2>
				{result === undefined ? <p>Checking access…</p>
					: !result || result.friends === "unavailable" ? <p>Friend search is currently unavailable.</p>
						: result.friends === "available" ? <>
							<p>Search your friends privately by college, major or class year.</p>
							<button onClick={() => { requestFriendsSearch(); router.push("/"); }}>View friends</button>
						</> : <p>Friend search is off. You can change your sharing preferences in Tether.</p>}
			</div>
		</section>
	</main>;
}
