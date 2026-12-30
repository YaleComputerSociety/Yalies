import { useSyncExternalStore } from "react";

function subscribe(update: () => void) {
	const observer = new MutationObserver(update);
	observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
	return () => observer.disconnect();
}

export function useTheme() {
	const theme = useSyncExternalStore(subscribe,
		() => document.documentElement.dataset.theme === "dark" ? "dark" : "light",
		() => "light");
	function toggleTheme() {
		const next = theme === "dark" ? "light" : "dark";
		document.documentElement.dataset.theme = next;
		try { localStorage.setItem("yalies-theme", next); } catch { /* Session only */ }
	}
	return { theme, toggleTheme };
}
