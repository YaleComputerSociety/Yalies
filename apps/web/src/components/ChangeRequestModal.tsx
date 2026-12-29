"use client";

import { useEffect, useLayoutEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";
import {
	API, US_STATES, COUNTRY_ALIASES, isUnitedStates, locationRequestError,
	PROFILE_REVIEW_FIELDS, PROFILE_TEXT_LIMIT, requestedProfileFields, type ProfileChanges,
} from "yalies-shared";
import { API_URL } from "@/consts";
import { choice, searchChoices, searchMajors } from "@/helpers/majorSearch";
import ProfilePicker from "./ProfilePicker";
import inputStyles from "./input.module.scss";
import buttonStyles from "./button.module.scss";
import styles from "./changerequestmodal.module.scss";

const states = Object.keys(US_STATES).sort((a, b) => US_STATES[a].localeCompare(US_STATES[b]))
	.map(code => choice(code, US_STATES[code]));

function countryChoices(values: string[]) {
	const others = values.filter(value => value.trim() && !isUnitedStates(value)).sort((a, b) => a.localeCompare(b));
	return [choice("United States", "US", "USA"), ...others.map(value =>
		choice(value, ...Object.keys(COUNTRY_ALIASES).filter(alias => COUNTRY_ALIASES[alias] === value)))];
}

export default function ChangeRequestModal({ onSubmit, onCancel }: {
	onSubmit: (changes: ProfileChanges) => Promise<void>;
	onCancel: () => void;
}) {
	const [form, setForm] = useState<ProfileChanges>({});
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");

	const [countries, setCountries] = useState(() => countryChoices([]));
	const [countryError, setCountryError] = useState(false);

	useEffect(() => {
		const controller = new AbortController();
		fetch(API_URL + API.filters, { signal: controller.signal, cache: "no-store" })
			.then(async response => {
				if(!response.ok) throw new Error();
				const filters = await response.json();
				setCountries(countryChoices(filters.address_country));
			})
			.catch(() => { if(!controller.signal.aborted) setCountryError(true); });
		return () => controller.abort();
	}, []);

	useLayoutEffect(() => {
		const root = document.documentElement;
		root.classList.add(styles.scroll_lock);
		return () => {
			root.classList.remove(styles.scroll_lock);
		};
	}, []);

	const review = requestedProfileFields(form);
	const international = !!review.address_country && !isUnitedStates(review.address_country);
	const count = Object.keys(review).length;
	const locationError = locationRequestError(review);
	const canSubmit = !locationError && !submitting && (count > 0 || !!form.major);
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
					<ProfilePicker label="Major" searchOptions={searchMajors} value={form.major ?? ""} onChange={major => setForm({ ...form, major })} />
					<ProfilePicker label="Country" value={review.address_country ?? ""}
						searchOptions={query => searchChoices(query, countries)}
						onChange={country => setForm({ ...form, address_country: country,
							...(!isUnitedStates(country) && { address: "", address_state: "" }) })} />
					{PROFILE_REVIEW_FIELDS.map(({ key, label }) => {
						if(key === "address_country" || (international && (key === "address" || key === "address_state"))) return null;
						if(key === "address_state") return <ProfilePicker key={key} label={label}
							value={form.address_state ?? ""} display={code => US_STATES[code]}
							searchOptions={query => searchChoices(query, states)}
							onChange={state => setForm({ ...form, address_state: state })} />;
						return (
							<label key={key}>
								{label}
								<input className={inputStyles.input} maxLength={PROFILE_TEXT_LIMIT} value={form[key] ?? ""}
									onChange={event => setForm({ ...form, [key]: event.target.value })} />
							</label>
						);
					})}
				</fieldset>
				{countryError && <p role="alert">Could not load other countries. Reopen this form to retry.</p>}
				{locationError && <p role="status">{locationError}</p>}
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
