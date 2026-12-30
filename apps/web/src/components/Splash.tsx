"use client";

import { useState } from "react";
import { Lexend_Deca } from "next/font/google";
import { API } from "yalies-shared";
import { API_URL } from "@/consts";
import { FaRegMoon } from "react-icons/fa";
import { ImSun } from "react-icons/im";
import { useTheme } from "@/hooks/useTheme";
import DustRibbons from "./DustRibbons";
import styles from "./splash.module.scss";

const logoFont = Lexend_Deca({ subsets: ["latin"] });
const pendingKey = "yalies:after-login";

export function takeLoginSearch() {
	try {
		const entry = sessionStorage.getItem(pendingKey);
		sessionStorage.removeItem(pendingKey);
		if(!entry) return "";
		const { text, expires } = JSON.parse(entry);
		return typeof text === "string" && text.length <= 200 && expires > Date.now() ? text : "";
	} catch { return ""; }
}

export default function Splash() {
	const { theme, toggleTheme } = useTheme();
	const [query, setQuery] = useState("");
	function login() {
		// Keep the prompt out of CAS redirects and request URLs.
		try {
			if(query.trim()) sessionStorage.setItem(pendingKey, JSON.stringify({
				text: query.trim(), expires: Date.now() + 10 * 60 * 1000,
			}));
			else sessionStorage.removeItem(pendingKey);
		} catch { /* Login still works when storage is unavailable. */ }
		window.location.assign(API_URL + API.login);
	}
	return (
		<main data-welcome="" className={`${styles.welcome} ${logoFont.className}`}>
			<DustRibbons dark={theme === "dark"} />
			<button type="button" className={styles.theme} onClick={toggleTheme}
				aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
				{theme === "dark" ? <ImSun size={19} /> : <FaRegMoon size={19} />}
			</button>
			<div className={styles.faces} aria-hidden="true">
				{["boy", "star-eyes", "dark-hair"].map(face => (
					<img key={face} src={`/welcome/avatar-${face}.png`} width={140} height={140} alt="" />
				))}
			</div>
			<section>
				<h1>The ID engine<br />of <em>Yale</em></h1>
				<form role="search" onSubmit={event => { event.preventDefault(); login(); }}>
					<input type="search" aria-label="Search Yalies" placeholder="Search Yalies" maxLength={200}
						autoComplete="off" value={query} onChange={event => setQuery(event.target.value)} />
					<button aria-label="Search with Yale CAS">
						<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
							<circle cx="10" cy="10" r="7" /><path d="m15.5 15.5 5 5" />
						</svg>
					</button>
				</form>
				<button className={styles.login} onClick={login}>Log in with CAS <span aria-hidden="true">→</span></button>
			</section>
			<nav aria-label="About Yalies">
				<a href="/about">About</a><a href="/whats-new">What’s new</a><a href="/api">API</a>
			</nav>
		</main>
	);
}
