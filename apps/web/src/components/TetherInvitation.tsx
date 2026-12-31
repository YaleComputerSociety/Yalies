"use client";

import { type CSSProperties, createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { API } from "yalies-shared";
import { API_URL, TETHER_URL, isMobile } from "@/consts";
import { approvedWithin, PAGE_LOAD_GRACE_MS, rememberApproval, SEARCH_GRACE_MS } from "@/helpers/tetherApproval";
import { loadBelt, PRODUCTS, type Mascot } from "@/helpers/tetherIcons";
import { getProfile } from "@/hooks/useProfileCache";
import styles from "./tetherinvitation.module.scss";

const OPEN_DELAY_MS = 1000;
const LEAVE_TIMEOUT_MS = 20_000;
// These pages are already about connecting, or have nothing to connect.
const QUIET_ROUTES = new Set(["/connections", "/forbidden"]);

// Covers this page load while the first Not Now is being saved.
let declined = false;
function decline() {
	declined = true;
	void fetch(API_URL + API.profileMeTetherDeclined, { method: "PUT", credentials: "include", keepalive: true })
		.catch(() => { /* Not saved, so the popup asks again on a later visit. */ });
}

// A tap outside asks for a choice instead of dismissing: a shake, or a small lift on phones.
function nudge(dialog: HTMLDialogElement) {
	if(dialog.getAnimations().some(animation => animation.playState === "running")
		|| window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	if(isMobile()) {
		dialog.animate([
			{ transform: "translateY(0)", easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
			{ transform: "translateY(-16px)", offset: 0.35, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
			{ transform: "translateY(0)" },
		], { duration: 480 });
	} else {
		dialog.animate([0, -10, 9, -7, 5, -2, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 420, easing: "ease-out" });
	}
}

type Invitation = { netid: string; mascot: Mascot };
// "approved" and "connected" mean the popup stays closed because it would not help.
export type InviteOutcome = "opened" | "approved" | "connected" | "closed" | "failed";
type TetherInvitations = {
	// For a friend search that failed. Opens even after Not Now, unless open is false.
	invite: (denied: boolean, open: boolean) => Promise<InviteOutcome>;
	// Keeps the automatic popup waiting while a page is still loading.
	hold: (held: boolean) => void;
};
const InvitationContext = createContext<TetherInvitations | null>(null);
export function useTetherInvitation() {
	const invitations = useContext(InvitationContext);
	if(!invitations) throw new Error("useTetherInvitation requires NavigationShell");
	return invitations;
}

export default function TetherInvitationProvider({ isAuthenticated, children }: { isAuthenticated?: boolean; children: ReactNode }) {
	const quiet = QUIET_ROUTES.has(usePathname());
	const [held, hold] = useState(false);
	const [queued, setQueued] = useState<Invitation | null>(null);
	const [shown, setShown] = useState<Invitation | null>(null);

	// Someone who has neither connected nor chosen Not Now is asked on each page load.
	useEffect(() => {
		if(!isAuthenticated || quiet) return;
		let active = true;
		void (async () => {
			const profile = (await getProfile())?.profile;
			const skip = () => !active || declined || !profile || approvedWithin(profile.netid, PAGE_LOAD_GRACE_MS);
			if(skip() || !profile?.tether || profile.tether.connected || profile.tether.declined) return;
			const [mascot] = await Promise.all([
				loadBelt(profile.netid, profile.show_yalemoji !== false),
				new Promise(resolve => setTimeout(resolve, OPEN_DELAY_MS)),
			]);
			if(!skip()) setQueued({ netid: profile.netid, mascot });
		})().catch(() => { /* Never open with a missing icon. */ });
		return () => { active = false; setQueued(null); };
	}, [isAuthenticated, quiet]);

	useEffect(() => {
		if(!queued || held) return;
		setQueued(null);
		setShown(current => current ?? queued);
	}, [queued, held]);

	const invite = useCallback(async (denied: boolean, open: boolean): Promise<InviteOutcome> => {
		const profile = (await getProfile())?.profile;
		if(!profile) return "failed";
		if(!denied && profile.tether?.connected) return "connected";
		if(approvedWithin(profile.netid, SEARCH_GRACE_MS)) return "approved";
		if(!open) return "closed";
		try {
			const mascot = await loadBelt(profile.netid, profile.show_yalemoji !== false);
			setQueued(null);
			setShown(current => current ?? { netid: profile.netid, mascot });
			return "opened";
		} catch { return "failed"; }
	}, []);

	const invitations = useMemo(() => ({ invite, hold }), [invite]);
	const onClosed = useCallback(() => { setQueued(null); setShown(null); }, []);
	return <InvitationContext.Provider value={invitations}>
		{children}
		{shown && createPortal(<InvitationDialog {...shown} onClosed={onClosed} />, document.body)}
	</InvitationContext.Provider>;
}

function InvitationDialog({ netid, mascot, onClosed }: Invitation & { onClosed: () => void }) {
	const ref = useRef<HTMLDialogElement>(null);
	const [closing, setClosing] = useState(false);
	const [busy, setBusy] = useState(false);

	useEffect(() => {
		const dialog = ref.current;
		const root = document.documentElement;
		const previous = document.activeElement as HTMLElement | null;
		const overflow = root.style.overflow;
		root.style.overflow = "hidden";
		dialog?.showModal();
		dialog?.focus();
		return () => { root.style.overflow = overflow; dialog?.close(); previous?.focus({ preventScroll: true }); };
	}, []);

	const notNow = () => { decline(); setClosing(true); };

	const approve = () => {
		// The spinner stays up until the browser replaces this page.
		setBusy(true);
		rememberApproval(netid);
		window.location.assign(TETHER_URL);
	};

	useEffect(() => {
		if(!busy) return;
		// Offer the buttons again if Tether never opens.
		const timer = setTimeout(() => setBusy(false), LEAVE_TIMEOUT_MS);
		// Going back can restore this page exactly as it was left.
		const onShow = (event: PageTransitionEvent) => { if(event.persisted) onClosed(); };
		window.addEventListener("pageshow", onShow);
		return () => { clearTimeout(timer); window.removeEventListener("pageshow", onShow); };
	}, [busy, onClosed]);

	return <dialog
		ref={ref}
		tabIndex={-1}
		className={styles.dialog}
		data-closing={closing || undefined}
		aria-labelledby="tether-title"
		aria-describedby="tether-description"
		onKeyDown={event => { if(event.key === "Escape") event.preventDefault(); }}
		onCancel={event => event.preventDefault()}
		// Browsers can still force a dialog shut, such as with Android's back gesture.
		onClose={event => { if(!event.currentTarget.open) onClosed(); }}
		onClick={event => { if(event.target === event.currentTarget) nudge(event.currentTarget); }}
		onAnimationEnd={event => { if(closing && event.target === event.currentTarget) onClosed(); }}
	>
		<div className={styles.content}>
			<IconBelt mascot={mascot} />
			<div className={styles.details}>
				<div className={styles.pitch} data-leaving={busy || undefined}>
					<h2 id="tether-title">Discover more with connections</h2>
					<p id="tether-description">
						Search CourseTable friends and other relevant info from CourseTable, Yale Meals, YaleIMs, and more.
						New features dropping across y/cs products.
					</p>
					<div className={styles.actions}>
						<button type="button" className={styles.later} disabled={busy} onClick={notNow}>Not Now</button>
						<button type="button" className={styles.approve} disabled={busy} onClick={approve}>
							Approve connections <span aria-hidden="true">→</span>
						</button>
					</div>
				</div>
				{busy && <div className={styles.loading} role="status"><span aria-hidden="true" /><p>Getting things ready</p></div>}
			</div>
		</div>
	</dialog>;
}

// Every image here was loaded by loadBelt before the popup opened.
function IconBelt({ mascot }: { mascot: Mascot }) {
	const count = PRODUCTS.length + 1;
	const slot = (index: number) => ({ "--slot": index / count }) as CSSProperties;
	return <div className={styles.belt} aria-hidden="true">
		{PRODUCTS.map(({ name, image, dark }, index) => <span key={name} className={styles.icon} style={slot(index)}>
			<img src={image} alt="" draggable={false} decoding="sync" data-dark={dark} />
		</span>)}
		<span className={styles.icon} style={slot(PRODUCTS.length)}>
			{mascot
				? <img className={styles.avatar} src={mascot.image} alt="" draggable={false} decoding="sync"
					style={mascot.background ? { backgroundImage: `url(${JSON.stringify(mascot.background)})` } : undefined} />
				: <YaleMojiMark />}
		</span>
	</div>;
}

// Drawn inline from /icons/yalemoji.svg, so it has nothing left to load.
function YaleMojiMark() {
	return <svg viewBox="0 0 413 324" fill="none" strokeWidth="47.1273" strokeLinecap="round">
		<path className={styles.mark} d="M29.4541 29.4546C29.4541 29.6352 29.4541 29.8157 29.6494 41.1519C29.8447 52.4881 30.2349 74.9743 30.9798 88.8038C31.9701 107.189 35.7721 116.425 39.694 125.585C43.5036 134.483 49.3032 142.298 55.5753 149.81C68.5898 165.396 85.2552 172.377 98.9857 178.273C106.081 181.32 113.811 183.569 135.711 184.906C157.61 186.242 193.541 186.366 217.815 184.919C242.089 183.472 253.617 180.451 264.147 176.777C284.204 169.777 296.869 162.135 305.959 155.013C311.711 150.506 318.945 143.171 325.696 134.607C332.447 126.044 338.282 116.216 342.783 107.464C349.099 95.1765 353.125 82.3993 356.06 69.0613M356.06 69.0613C356.902 65.2316 357.655 61.3556 358.347 57.4317C359.902 48.6077 359.964 39.7658 358.897 47.5424C358.387 51.2625 357.533 58.8341 356.06 69.0613ZM356.06 69.0613C354.453 80.2129 352.109 94.5218 348.671 110.438C342.076 140.952 331.537 176.628 325.254 196.673C317.864 220.25 312.501 227.529 305.699 235.846C291.885 252.735 278.211 257.121 267.976 261.291C257.576 265.528 239.007 269.832 218.559 272.24C210.143 273.113 205.706 273.278 202.853 273.457" />
		<path className={styles.eyes} d="M145.662 31.4824V42.2504M250 30V44" />
	</svg>;
}
