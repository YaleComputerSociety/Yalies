"use client";

import { useEffect, useId, useState, useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCake } from "@fortawesome/free-solid-svg-icons";
import { type Person } from "yalies-shared";
import CardYaleMoji from "./CardYaleMoji";
import { getExpandedYaleMoji, setExpandedYaleMoji, subscribeExpandedYaleMoji } from "@/hooks/expandedYaleMoji";
import styles from "./peoplegrid.module.scss";
import { useSession } from "./NavigationShell";

export default function PersonCardShell({ person, onOpen, children, notePreview, revealIndex, previewHiddenYaleMoji = false }: {
	person: Person;
	onOpen: () => void;
	children: ReactNode;
	notePreview?: string | null;
	revealIndex?: number;
	previewHiddenYaleMoji?: boolean;
}) {
	const { netid, viewerMissingYaleMoji } = useSession();
	const showYaleMoji = !previewHiddenYaleMoji && !person.yalemoji_background_url && person.user_profile?.show_yalemoji !== false;
	const showDefaultAvatar = showYaleMoji && Boolean(netid && person.netid === netid);
	const hasYaleMoji = previewHiddenYaleMoji || Boolean(person.yalemoji?.png_url || person.yalemoji_background_url);
	const showStatusOnly = !showYaleMoji && hasYaleMoji;
	const cardId = useId();
	const activeCard = useSyncExternalStore(subscribeExpandedYaleMoji, getExpandedYaleMoji, () => null);
	const expanded = hasYaleMoji && activeCard === cardId;
	const setExpanded = (next: boolean) => setExpandedYaleMoji(cardId, next);
	useEffect(() => () => setExpandedYaleMoji(cardId, false), [cardId]);
	const card = <div
		className={styles.person}
		data-reveal={revealIndex !== undefined || undefined}
		style={revealIndex === undefined ? undefined : { animationDelay: `${revealIndex * 22}ms` }}
		data-yalemoji-expanded={expanded}
		data-has-yalemoji={hasYaleMoji || showDefaultAvatar}
		onClick={() => {
			if(expanded) setExpanded(false);
			else onOpen();
		}}
	>
		<div
			className={styles.card_content}
			aria-hidden={expanded || undefined}
			ref={element => { if(element) element.inert = expanded; }}
		>
			{children}
		</div>
		{(hasYaleMoji || showDefaultAvatar) && <CardYaleMoji person={person} showDefaultAvatar={showDefaultAvatar}
			showStatusOnly={showStatusOnly} viewerMissingYaleMoji={viewerMissingYaleMoji && netid !== person.netid}
			expanded={expanded} onExpandedChange={setExpanded} />}
	</div>;
	if(!notePreview?.trim()) return card;
	return <div className={styles.person_with_note}>
		{card}
		<button type="button" className={styles.note_preview} onClick={onOpen}
			aria-label={`Read private note for ${person.first_name} ${person.last_name}`}>
			<span>{notePreview}</span>
		</button>
	</div>;
}

type Burst = {
	id: number;
	card: HTMLElement;
	particles: CSSProperties[];
};

export function BirthdayChip({ person }: { person: Pick<Person, "birth_month" | "birth_day"> }) {
	const [burst, setBurst] = useState<Burst | null>(null);
	const { birth_day: day, birth_month: month } = person;
	if(!month || !day) return null;

	const date = new Date(2000, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
	const today = new Date();
	const content = <><FontAwesomeIcon icon={faCake} /><span>{date}</span></>;
	if(month !== today.getMonth() + 1 || day !== today.getDate()) {
		return <div className={styles.row}>{content}</div>;
	}

	const celebrate = (event: MouseEvent<HTMLButtonElement>) => {
		event.stopPropagation();
		const button = event.currentTarget;
		const card = button.closest<HTMLElement>(`.${styles.person}`);
		if(!card || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

		const cardBounds = card.getBoundingClientRect();
		const buttonBounds = button.getBoundingClientRect();
		const x = buttonBounds.left - cardBounds.left + buttonBounds.width / 2;
		const y = buttonBounds.top - cardBounds.top + buttonBounds.height / 2;
		const particleCount = 40;
		const particles = Array.from({ length: particleCount }, (_, index) => {
			const angle = (0.10 + 0.80 * (index + Math.random()) / particleCount) * Math.PI;
			const direction = Math.cos(angle);
			const horizontalRoom = direction < 0 ? x - 9 : cardBounds.width - x - 9;
			const spread = 0.45 + Math.random() * 0.55;
			const burstX = direction * Math.max(horizontalRoom, 0) * spread;
			const rise = Math.min(Math.max(y - 7, 1), (36 + Math.sin(angle) * 88) * spread);
			const drift = (Math.random() - 0.5) * 24;
			const landingX = Math.max(8, Math.min(cardBounds.width - 8, x + burstX + drift));
			const spinDirection = Math.random() < 0.5 ? -1 : 1;
			const landingY = cardBounds.height - 11 - Math.random() * 8;
			return {
				left: x,
				top: y,
				"--burst-x": `${burstX}px`,
				"--burst-y": `${-rise}px`,
				"--landing-x": `${landingX - x}px`,
				"--burst-spin": `${spinDirection * (45 + Math.random() * 100)}deg`,
				"--landing-y": `${landingY - y}px`,
				"--spin": `${spinDirection * (300 + Math.random() * 420)}deg`,
			} as CSSProperties;
		});
		setBurst(previous => ({ id: (previous?.id ?? 0) + 1, card, particles }));
	};

	return <>
		<button type="button" className={`${styles.row} ${styles.birthday_today}`}
			aria-label={`Celebrate today's birthday, ${date}`} onClick={celebrate}>
			{content}
		</button>
		{burst && createPortal(
			<div key={burst.id} className={styles.birthday_confetti} aria-hidden="true"
				onAnimationEnd={() => setBurst(current => current === burst ? null : current)}>
				{burst.particles.map((style, index) => <span key={index} style={style} />)}
			</div>,
			burst.card,
		)}
	</>;
}
