"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { API, accountSetupFinished, type AccountSetup, type DiscoveryStats } from "yalies-shared";
import { API_URL, COLLEGE_SHIELDS } from "@/consts";
import { COLLEGE_ABBREVIATIONS, COLLEGE_SHORT_NAMES } from "@/helpers/cardLabels";
import { useProfileSetup } from "@/components/ProfileSetupProvider";
import Button from "@/components/Button";
import YaleMojiLink from "@/components/YaleMojiLink";
import buttonStyles from "@/components/button.module.scss";
import styles from "./profile.module.scss";

export default function DiscoveryCards() {
	const openSetup = useProfileSetup();
	const [hasAvatar, setHasAvatar] = useState<boolean | null>(null);
	const [stats, setStats] = useState<DiscoveryStats | null>(null);
	const [hideFinishButton, setHideFinishButton] = useState(false);
	const [locked, setLocked] = useState(false);
	const [error, setError] = useState("");
	const load = useCallback(async () => {
		try {
			const [response, setupResponse] = await Promise.all([
				fetch(`${API_URL}${API.profileMeDiscoveryStats}`, { credentials: "include", cache: "no-store" }),
				fetch(`${API_URL}${API.profileMeSetup}`, { credentials: "include", cache: "no-store" }),
			]);
			if(setupResponse.ok) {
				const setup: AccountSetup = await setupResponse.json();
				setHideFinishButton(accountSetupFinished(setup));
				setHasAvatar(setup.yalemoji_set);
			} else setHideFinishButton(false);
			if(response.status === 403) { setLocked(true); setStats(null); setError(""); return; }
			if(!response.ok) throw new Error("Could not load discovery insights. Please try again.");
			setStats(await response.json()); setLocked(false); setError("");
		} catch(err) { setError((err as Error).message); }
	}, []);
	useEffect(() => {
		void load();
		const refresh = () => { void load(); };
		window.addEventListener("discovery-profile-updated", refresh);
		return () => window.removeEventListener("discovery-profile-updated", refresh);
	}, [load]);
	useEffect(() => {
		if(hasAvatar !== false) return;
		const refresh = () => { if(document.visibilityState !== "hidden") void load(); };
		window.addEventListener("focus", refresh);
		return () => window.removeEventListener("focus", refresh);
	}, [hasAvatar, load]);

	if(hasAvatar === null) return error ? <section className={styles.stats_expanded}>
		<p role="alert" className={styles.field_error}>{error} <button type="button" onClick={() => void load()}>Try again</button></p>
	</section> : null;
	if(!hasAvatar) return <MissingAvatarInsights />;
	if(locked) return <LockedInsights>
		<p>Answer two discovery questions to unlock your insights.</p>
		<Button onClick={() => openSetup(() => {}, true)}>Finish your profile</Button>
	</LockedInsights>;

	return <section className={`${styles.stats_section} ${styles.stats_expanded}`} aria-labelledby="discovery-stats-heading">
		<h2 id="discovery-stats-heading">Discovery insights</h2>
		<div className={styles.stats_card}>
			{stats && <InsightMetrics stats={stats} />}
			{!hideFinishButton && <Button onClick={() => openSetup(() => {}, true)}>Finish your profile</Button>}
			{error && <p role="alert" className={styles.field_error}>{error} <button type="button" onClick={() => void load()}>Try again</button></p>}
		</div>
	</section>;
}

export function MissingAvatarInsights() {
	return <LockedInsights>
		<p>Create your Yalemoji to begin unlocking discovery insights.</p>
		<YaleMojiLink className={`${buttonStyles.button} ${styles.create_yalemoji}`} href="https://yalemoji.com/create?ref=yalies" target="_blank" rel="noopener noreferrer">
			Create your Yalemoji
		</YaleMojiLink>
	</LockedInsights>;
}

function LockedInsights({ children }: { children: React.ReactNode }) {
	return <section className={`${styles.stats_section} ${styles.stats_expanded}`} aria-labelledby="discovery-stats-heading">
		<h2 id="discovery-stats-heading">Discovery insights</h2>
		<div className={styles.stats_card}>
			<InsightMetrics stats={null} />
			<div className={styles.stats_lock}>{children}</div>
		</div>
	</section>;
}

function InsightMetrics({ stats }: { stats: DiscoveryStats | null }) {
	const classYears = stats ? stats.by_class_year?.slice().reverse() : [];
	const byShare = classYears?.slice().sort((a, b) => b.percentage - a.percentage) ?? [];
	const college = stats ? stats.top_college : { name: "College", percentage: 0 };
	const shield = stats && college && COLLEGE_SHIELDS[COLLEGE_ABBREVIATIONS[college.name]];

	return <div className={styles.stats_metrics} aria-hidden={!stats}>
		<div className={styles.stats_totals}>
			<div>
				<p>You appeared in</p>
				<strong className={styles.stat_number}>{stats?.searches_this_week.toLocaleString() ?? "00"}</strong>
				<p>{stats?.searches_this_week === 1 ? "search" : "searches"} this week</p>
			</div>
			<div>
				<p>Searches were by</p>
				<strong className={styles.stat_number}>{stats?.unique_searchers.toLocaleString() ?? "00"}</strong>
				<p>{stats?.unique_searchers === 1 ? "unique person" : "unique people"}</p>
			</div>
		</div>
		{classYears && <div className={styles.stats_details}>
			<div>
				<p>Discovery by class year</p>
				<div className={styles.year_track} style={{
					gridTemplateColumns: classYears.map(({ percentage }) => `minmax(0, ${percentage}fr)`).join(" "),
				}}>
					{!stats && <span className={styles.year_segment} data-rank="1" />}
					{classYears.map(cohort => {
						const { year, percentage } = cohort;
						const detail = `Class of ${year} accounted for ${percentage}% of unique searchers.`;
						return <Fragment key={year}>
							<span className={styles.year_segment} data-rank={byShare.indexOf(cohort) + 1}
								role="img" aria-label={detail} tabIndex={percentage ? 0 : undefined}>
								<span className={styles.year_label}>
									<span className={styles.short_year}>’{String(year).slice(-2)}</span>
									<span className={styles.full_year}>{year}</span>
									<span className={styles.year_percentage}> ({percentage}%)</span>
								</span>
							</span>
							<span className={styles.year_detail} aria-hidden="true">{detail}</span>
						</Fragment>;
					})}
				</div>
			</div>
			{college && <div>
				<p>Most searches coming from</p>
				<strong className={styles.top_college}>
					{shield && <img src={shield} alt="" width={26} height={30} />}
					{COLLEGE_SHORT_NAMES[college.name] ?? college.name}
				</strong>
				<p>{college.percentage}% of all searches this week.</p>
			</div>}
		</div>}
		<span className={styles.stats_caption}>Last 7 days (excludes your own searches)</span>
	</div>;
}
