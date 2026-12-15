"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { type Person } from "yalies-shared";
import styles from "./peoplegrid.module.scss";
import { useYaleMojiImageFit } from "@/hooks/useYaleMojiImageFit";
import YaleMojiBackground from "./YaleMojiBackground";

const DEFAULT_AVATAR = "https://www.yalemoji.com/assets/default-avatar.png?v=3";

export default function CardYaleMoji({ person, expanded, onExpandedChange, showDefaultAvatar = false, showStatusOnly = false, viewerMissingYaleMoji = false }: {
	person: Person;
	showDefaultAvatar?: boolean;
	showStatusOnly?: boolean;
	viewerMissingYaleMoji?: boolean;
	expanded: boolean;
	onExpandedChange: (expanded: boolean) => void;
}) {
	const [showDefaultTooltip, setShowDefaultTooltip] = useState(false);
	const [tooltipDismissed, setTooltipDismissed] = useState(false);
	const descriptionId = useId();
	const tooltipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	useEffect(() => () => {
		if(tooltipTimer.current) clearTimeout(tooltipTimer.current);
	}, []);
	const hideDefaultTooltip = () => {
		if(tooltipTimer.current) clearTimeout(tooltipTimer.current);
		setShowDefaultTooltip(false);
	};
	const [failedSource, setFailedSource] = useState<string | null>(null);
	const avatarSource = showStatusOnly ? undefined : person.yalemoji?.png_url;
	const showBadgeTooltip = !expanded && !tooltipDismissed && (showStatusOnly || !!avatarSource);
	const isDefault = !avatarSource || avatarSource === failedSource;
	const source = isDefault ? DEFAULT_AVATAR : avatarSource;
	const backgroundUrl = showStatusOnly ? person.yalemoji_background_url ?? person.yalemoji?.background_url
		: !isDefault ? person.yalemoji?.background_url : undefined;
	const imageFit = useYaleMojiImageFit(isDefault ? undefined : avatarSource);
	if(isDefault && !showDefaultAvatar && !showStatusOnly) return null;
	const image = <img
		key={source}
		className={`${styles.yalemoji} ${isDefault ? styles.yalemoji_default : ""}`}
		src={source}
		style={isDefault ? undefined : imageFit}
		alt=""
		width={isDefault ? 56 : 64}
		height={isDefault ? 56 : 64}
		loading="lazy"
		decoding="async"
		draggable={false}
		onLoad={event => { event.currentTarget.dataset.loaded = "true"; }}
		onError={() => {
			if(!isDefault) {
				setFailedSource(source);
				onExpandedChange(false);
			}
		}}
	/>;
	return <>
		{backgroundUrl &&
			<YaleMojiBackground url={backgroundUrl} className={styles.yalemoji_background} />}
		{isDefault && !showStatusOnly ? <>
			<button
				type="button"
				className={styles.yalemoji_default_button}
				aria-label={`Yalemoji status for ${person.first_name} ${person.last_name}`}
				aria-describedby={showDefaultTooltip ? descriptionId : undefined}
				onClick={event => {
					event.stopPropagation();
					if(showDefaultTooltip) {
						hideDefaultTooltip();
						return;
					}
					if(tooltipTimer.current) clearTimeout(tooltipTimer.current);
					setShowDefaultTooltip(true);
					tooltipTimer.current = setTimeout(() => setShowDefaultTooltip(false), 2500);
				}}
				onBlur={hideDefaultTooltip}
				onKeyDown={event => {
					if(event.key === "Escape") {
						event.stopPropagation();
						hideDefaultTooltip();
					}
				}}
			>
				{image}
			</button>
			<span
				id={descriptionId}
				role="tooltip"
				className={styles.yalemoji_tooltip}
				data-visible={showDefaultTooltip}
				aria-hidden={!showDefaultTooltip}
			>
				No Yalemoji yet
			</span>
		</> : <button
			type="button"
			className={`${styles.yalemoji_button} ${showStatusOnly ? styles.yalemoji_status_button : ""}`}
			aria-label={showStatusOnly
				? `Yalemoji status for ${person.first_name} ${person.last_name}`
				: `${expanded ? "Collapse" : "Expand"} ${person.first_name} ${person.last_name}'s Yalemoji`}
			aria-expanded={expanded}
			aria-describedby={showBadgeTooltip || (showStatusOnly && expanded) ? descriptionId : undefined}
			onMouseEnter={() => setTooltipDismissed(false)}
			onFocus={() => setTooltipDismissed(false)}
			onClick={event => {
				event.stopPropagation();
				setTooltipDismissed(true);
				onExpandedChange(!expanded);
			}}
			onKeyDown={event => {
				if(event.key === "Escape") {
					event.stopPropagation();
					setTooltipDismissed(true);
					if(expanded) onExpandedChange(false);
				}
			}}
		>
			<span className={styles.yalemoji_badge} aria-hidden="true"
				style={!showStatusOnly && backgroundUrl ? { "--badge-image": `url(${JSON.stringify(backgroundUrl)})` } as CSSProperties : undefined}>
				<span />
			</span>
			{showStatusOnly ? (
				<svg className={styles.yalemoji_status_icon} viewBox="0 0 413 324" fill="none" aria-hidden="true">
					<use href="/icons/yalemoji.svg?v=2#mark" />
					<use href="/icons/yalemoji.svg?v=2#eyes" className={styles.yalemoji_status_eyes} />
				</svg>
			) : (
				<span className={styles.yalemoji_cutout}>
					<span className={styles.yalemoji_viewport}>{image}</span>
				</span>
			)}
		</button>}
		{showBadgeTooltip && (
			<span id={descriptionId} role="tooltip" className={`${styles.yalemoji_tooltip} ${styles.yalemoji_badge_tooltip}`}>
				{showStatusOnly ? "has a Yalemoji" : "view Yalemoji"}
			</span>
		)}
		{showStatusOnly && <span id={expanded ? descriptionId : undefined} className={styles.yalemoji_status_message}
			aria-hidden={!expanded}>{`${person.first_name} has a Yalemoji${viewerMissingYaleMoji ? ". You should too!" : ""}`}</span>}
	</>;
}
