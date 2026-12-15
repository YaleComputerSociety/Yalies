"use client";

import { useLayoutEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import { PROFILE_REVIEW_FIELDS, PROFILE_TEXT_LIMIT, reviewText, type ProfileChanges } from "yalies-shared";
import MajorPicker from "./MajorPicker";
import inputStyles from "./input.module.scss";
import buttonStyles from "./button.module.scss";
import styles from "./changerequestmodal.module.scss";

export default function ChangeRequestModal({ onSubmit, onCancel }: {
	onSubmit: (changes: ProfileChanges) => Promise<void>;
	onCancel: () => void;
}) {
	const [form, setForm] = useState<ProfileChanges>({});
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");

	useLayoutEffect(() => {
		const root = document.documentElement;
		root.classList.add(styles.scroll_lock);
		return () => {
			root.classList.remove(styles.scroll_lock);
		};
	}, []);

	const review = reviewText(form);
	const count = Object.keys(review).length;
	const canSubmit = !submitting && (count > 0 || !!form.major);
	const submitLabel = count ? `Submit Request (${count} ${count === 1 ? "field" : "fields"})`
		: form.major ? "Update Major" : "Submit Request";

	const submit = async () => {
		if(!canSubmit) return;
		setSubmitting(true);
		setError("");
		try {
			await onSubmit(form.major ? { ...review, major: form.major } : review);
		} catch(e) {
			setError(e instanceof Error ? e.message : "Failed to submit request");
			setSubmitting(false);
		}
	};

	return (
		<div className={styles.backdrop}
			onClick={event => { if(event.target === event.currentTarget && !submitting) onCancel(); }}>
			<div className={styles.modal} role="dialog" aria-labelledby="update-title" aria-describedby="update-help">
				<button type="button" aria-label="Close" className={styles.close_button} onClick={onCancel} disabled={submitting}>
					<FontAwesomeIcon icon={faXmark} />
				</button>
				<h2 id="update-title" className={styles.title}>Request Info Update</h2>
				<p id="update-help" className={styles.subtitle}>
					Your major updates immediately when you submit. An admin reviews name and location changes.
				</p>
				<fieldset disabled={submitting} className={styles.fields}>
					<MajorPicker value={form.major ?? ""} onChange={major => setForm({ ...form, major })} />
					{PROFILE_REVIEW_FIELDS.map(({ key, label }) => (
						<label key={key} className={key === "address" ? styles.full : undefined}>
							{label}
							<input className={inputStyles.input} maxLength={PROFILE_TEXT_LIMIT} value={form[key] ?? ""}
								onChange={event => setForm({ ...form, [key]: event.target.value })} />
						</label>
					))}
				</fieldset>
				{error && <div className={styles.error} role="alert">{error}</div>}
				<div className={styles.actions}>
					<button className={buttonStyles.button} type="button" onClick={submit} disabled={!canSubmit}>
						{submitting ? "Submitting…" : submitLabel}
					</button>
					<button className={`${buttonStyles.button} ${buttonStyles.secondary}`} type="button" disabled={submitting} onClick={onCancel}>
						Cancel
					</button>
				</div>
			</div>
		</div>
	);
}
