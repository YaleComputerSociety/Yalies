"use client";

import { useState } from "react";
import { Lexend_Deca } from "next/font/google";
import { API } from "yalies-shared";
import { API_URL } from "@/consts";
import { FaRegMoon } from "react-icons/fa";
import { ImSun } from "react-icons/im";
import { useTheme } from "@/hooks/useTheme";
import DirectoryComposer from "./DirectoryComposer";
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
	function login(text: string) {
		// Keep the prompt out of CAS redirects and request URLs.
		try {
			if(text.trim()) sessionStorage.setItem(pendingKey, JSON.stringify({
				text: text.trim(), expires: Date.now() + 10 * 60 * 1000,
			}));
			else sessionStorage.removeItem(pendingKey);
		} catch { /* Login still works when storage is unavailable. */ }
		window.location.assign(API_URL + API.login);
	}
	return (
		<main data-welcome="" className={`${styles.welcome} ${logoFont.className}`}>
			<DustRibbons dark={theme === "dark"} />
			<header>
				<a href="/" className={styles.brand}><img src="/logo.svg" width="30" height="30" alt="" />Yalies</a>
				<nav aria-label="Yalies">
					<a href="/about">About</a>
					<a href="/api">API</a>
					<button type="button" className={styles.theme} onClick={toggleTheme}
						aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
						{theme === "dark" ? <FaRegMoon size={15} /> : <ImSun size={16} />}
					</button>
					<button type="button" className={styles.login} onClick={() => login(query)}>Sign in</button>
				</nav>
			</header>
			<div className={styles.faces} aria-hidden="true">
				{["boy", "star-eyes", "dark-hair"].map(face => (
					<img key={face} src={`/welcome/avatar-${face}.png`} width={140} height={140} alt="" />
				))}
			</div>
			<section>
				<h1>The Yale student<br />identity engine</h1>
				<DirectoryComposer landing inNavbar={false} value={query} submitted={false}
					change={setQuery} submit={login} busy={false} addAll={null}>{null}</DirectoryComposer>
			</section>
		</main>
	);
}
