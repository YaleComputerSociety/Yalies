"use client";

import { useState, useLayoutEffect, useRef } from "react";
import styles from "./changerequestmodal.module.scss";
import Dropdown from "./Dropdown";
import MajorIcon from "./MajorIcon";
import { ALLOWED_MAJORS } from "yalies-shared";
import Input from "./Input";
import Button from "./Button";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faXmark } from "@fortawesome/free-solid-svg-icons";

const MAJOR_OPTIONS = ALLOWED_MAJORS.map(major => ({
	value: major,
	label: major,
	icon: <MajorIcon major={major} />,
}));

const LOCATION_FIELDS = [
	{ key: "address", label: "Address" },
	{ key: "address_state", label: "State" },
	{ key: "address_country", label: "Country" },
];

export default function ChangeRequestModal({
	onSubmit,
	onCancel,
}: {
	onSubmit: (changes: Record<string, string | number | null>) => void;
	onCancel: () => void;
}) {
	const [form, setForm] = useState<Record<string, string>>({});
	const [isVisible, setIsVisible] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");
	const dialogRef = useRef<HTMLDialogElement>(null);
	const closeTimer = useRef<number>();

	useLayoutEffect(() => {
		const dialog = dialogRef.current!;
		dialog.showModal();
		const root = document.documentElement;
		root.classList.add(styles.scroll_lock);
		const frame = requestAnimationFrame(() => setIsVisible(true));
		return () => {
			cancelAnimationFrame(frame);
			window.clearTimeout(closeTimer.current);
			dialog.close();
			root.classList.remove(styles.scroll_lock);
		};
	}, []);

	const handleClose = () => {
		if (closeTimer.current !== undefined) return;
		setIsVisible(false);
		closeTimer.current = window.setTimeout(onCancel, 200);
	};

	const wrapTab = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Tab" || !event.currentTarget.contains(event.target as Node)) return;
		const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, input:enabled");
		const first = controls[0];
		const last = controls[controls.length - 1];
		if (event.shiftKey ? event.target === first : event.target === last) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	};

	const handleSubmit = async () => {
		const changes: Record<string, string | number | null> = {};
		for (const [key, value] of Object.entries(form)) {
			const trimmed = value.trim();
			if (trimmed === "") continue;

			changes[key] = trimmed;
		}

		if (Object.keys(changes).length === 0) return;

		setSubmitting(true);
		setError("");
		try {
			await onSubmit(changes);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Failed to submit request");
		}
		setSubmitting(false);
	};

	const locationCount = LOCATION_FIELDS.filter(({ key }) => form[key]?.trim()).length;
	const submitLabel = locationCount > 0
		? `Submit Request (${locationCount} ${locationCount === 1 ? "field" : "fields"})`
		: form.major ? "Save Major" : "Submit Request";

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby="change-request-title"
			className={`${styles.backdrop} ${isVisible ? styles.visible : ""}`}
			onClick={event => { if (event.target === event.currentTarget) handleClose(); }}
			onCancel={event => {
				if (event.target !== event.currentTarget) return;
				event.preventDefault();
				handleClose();
			}}
		>
			<div className={`${styles.modal} ${isVisible ? styles.visible : ""}`} onKeyDown={wrapTab}>
				<button aria-label="Close request form" className={styles.close_button} onClick={handleClose}>
					<FontAwesomeIcon icon={faXmark} />
				</button>

				<h2 id="change-request-title" className={styles.title}>Request Info Update</h2>
				<p className={styles.subtitle}>
					Fill in only the fields you want to change. Leave the rest blank.
					Your major updates immediately. An admin reviews location changes.
				</p>

				<div className={styles.fields}>
					<div className={styles.field}>
						<span className={styles.field_label}>Major</span>
						<Dropdown
							singleSelect
							label="Major"
							options={MAJOR_OPTIONS}
							value={form.major ? [form.major] : []}
							onValueChange={([major]) => setForm(prev => ({ ...prev, major: major ?? "" }))}
						/>
					</div>
					{LOCATION_FIELDS.map(field => (
						<div key={field.key} className={styles.field}>
							<label className={styles.field_label}>{field.label}</label>
							<Input
								placeholder={field.label}
								value={form[field.key] || ""}
								onChange={e => setForm(prev => ({
									...prev,
									[field.key]: e.target.value,
								}))}
							/>
						</div>
					))}
				</div>

				{error && (
					<div className={styles.error}>{error}</div>
				)}

				<div className={styles.actions}>
					<Button onClick={handleSubmit} disabled={submitting || (!form.major && locationCount === 0)}>
						{submitting ? "Saving..." : submitLabel}
					</Button>
					<Button variant="secondary" onClick={handleClose}>
						Cancel
					</Button>
				</div>
			</div>
		</dialog>
	);
}
