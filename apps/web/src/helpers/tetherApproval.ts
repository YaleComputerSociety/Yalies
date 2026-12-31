const APPROVED_KEY = "yalies-tether-approved";
// How long the automatic popup, and a failed friend search, wait after Approve.
export const PAGE_LOAD_GRACE_MS = 60 * 60 * 1000;
export const SEARCH_GRACE_MS = 2 * 60 * 1000;

// Yalies hears about a new connection a little after Tether does. This hides the
// popup meanwhile, and only in this browser.
export function rememberApproval(netid: string, now = Date.now()) {
	try { localStorage.setItem(APPROVED_KEY, JSON.stringify({ netid, at: now })); }
	catch { /* Without storage the popup may simply return sooner. */ }
}
export function approvedWithin(netid: string, graceMs: number, now = Date.now()) {
	try {
		const saved = JSON.parse(localStorage.getItem(APPROVED_KEY) || "null");
		return saved?.netid === netid && now >= saved.at && now - saved.at < graceMs;
	} catch { return false; }
}
