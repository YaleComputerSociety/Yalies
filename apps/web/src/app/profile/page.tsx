"use client";
import { API_URL, COLLEGE_SHIELDS } from "@/consts";

import styles from "./profile.module.scss";
import { useSession } from "@/components/NavigationShell";

import { subscribeYaleMojiAccess } from "@/hooks/yalemojiCache";
import Button from "@/components/Button";
import { Lexend_Deca } from "next/font/google";
import { useEffect, useRef, useState } from "react";
import { Person, UserProfile, API, formatHometown, type DirectoryVisibility, type ProfileChanges, type ProfileChangeResult } from "yalies-shared";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";

import { faGraduationCap, faHouse, faBuilding, faUser, faGear, faCamera, faCloudArrowUp, faXmark } from "@fortawesome/free-solid-svg-icons";

import { getProfile, invalidateProfileCache, type PendingPhotoRequest } from "@/hooks/useProfileCache";
import { invalidateHomeCache } from "@/hooks/useHomeCache";
import MajorIcon from "@/components/MajorIcon";
import ChangeRequestModal from "@/components/ChangeRequestModal";
import EmailCopyButton from "@/components/EmailCopyButton";
import DiscoveryCards from "./DiscoveryCards";
import ProfileYaleMojiCard from "./ProfileYaleMojiCard";
import YaleMojiInvitation from "./YaleMojiInvitation";
import { getSocialUrlError, normalizeSocialUrl } from "@/utils/externalUrl";

const logoFont = Lexend_Deca({ subsets: ["latin"] });

export default function ProfilePage() {
	const { setAuthenticated } = useSession();
	const [isUnauthenticated, setUnauthenticated] = useState(false);
	const [profile, setProfile] = useState<UserProfile | null>(null);
	const [access, setAccess] = useState<"allowed" | "missing" | "error" | "loading">("loading");
	const netid = profile?.netid;
	useEffect(() => {
		if(process.env.NODE_ENV === "development" && new URLSearchParams(window.location.search).get("preview") === "no-yalemoji") {
			setAccess("missing");
			return;
		}
		if(netid) return subscribeYaleMojiAccess(netid, setAccess);
	}, [netid]);
	const [visibility, setVisibility] = useState<DirectoryVisibility>({ major: true, location: true });
	const [savingField, setSavingField] = useState<keyof DirectoryVisibility | null>(null);
	const [visibilityError, setVisibilityError] = useState("");
	const [person, setPerson] = useState<Person | null>(null);
	const [linkedinUrl, setLinkedinUrl] = useState("");
	const [instagramUrl, setInstagramUrl] = useState("");
	const [isSaving, setIsSaving] = useState(false);
	const [saveMessage, setSaveMessage] = useState("");
	const [changeMessage, setChangeMessage] = useState("");
	const [showChangeRequestModal, setShowChangeRequestModal] = useState(false);
	const [selectedPhoto, setSelectedPhoto] = useState<File | null>(null);
	const [photoPreview, setPhotoPreview] = useState("");
	const [photoUploading, setPhotoUploading] = useState(false);
	const [photoMessage, setPhotoMessage] = useState("");
	const [photoRequest, setPhotoRequest] = useState<PendingPhotoRequest | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const applyProfileData = (
		data: UserProfile,
		personData: Person | null,
		pendingPhotoRequest: PendingPhotoRequest | null,
	) => {
		setProfile(data);
		if(data.directory_visibility) setVisibility(data.directory_visibility);
		setLinkedinUrl(data.linkedin_url ?? "");
		setInstagramUrl(data.instagram_url ?? "");
		if(personData) {
			setPerson(personData);
		}
		setPhotoRequest(pendingPhotoRequest);
	};

	const fetchProfile = async () => {
		try {
			const cached = await getProfile();
			if(cached) {
				setAuthenticated(true);
				applyProfileData(cached.profile, cached.person, cached.photoRequest);
				return;
			}

			setAuthenticated(false);
			setUnauthenticated(true);
		} catch(e) {
			console.error(e);
		}
	};

	const changeVisibility = async (field: keyof DirectoryVisibility, visible: boolean) => {
		if(savingField) return;
		setSavingField(field);
		setVisibilityError("");
		try {
			const response = await fetch(`${API_URL}${API.profileMeVisibility}`, {
				method: "PUT", credentials: "include", headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ field, visible }),
			});
			if(!response.ok) throw new Error();
			const saved: DirectoryVisibility = await response.json();
			if(saved[field] !== visible) throw new Error();
			setVisibility(saved);
			invalidateProfileCache();
			invalidateHomeCache();
		} catch {
			setVisibilityError(`Could not confirm ${field} visibility. Please try again.`);
		} finally {
			setSavingField(null);
		}
	};

	const saveProfile = async () => {
		setIsSaving(true);
		setSaveMessage("");
		const normalizedLinkedinUrl = normalizeSocialUrl("linkedin", linkedinUrl);
		const normalizedInstagramUrl = normalizeSocialUrl("instagram", instagramUrl);

		if(normalizedLinkedinUrl === null) {
			setSaveMessage("LinkedIn URL must be on linkedin.com.");
			setIsSaving(false);
			return;
		}
		if(normalizedInstagramUrl === null) {
			setSaveMessage("Instagram URL must be on instagram.com.");
			setIsSaving(false);
			return;
		}

		let response;
		try {
			response = await fetch(`${API_URL}${API.profileMe}`, {
				method: "PUT",
				credentials: "include",
				headers: {
					"Content-Type": "application/json",
				},
				body: JSON.stringify({
					linkedin_url: normalizedLinkedinUrl || null,
					instagram_url: normalizedInstagramUrl || null,
				}),
			});
		} catch(e) {
			console.error(e);
			setSaveMessage("Failed to save profile.");
			setIsSaving(false);
			return;
		}
		if(!response || !response.ok) {
			const errorText = response ? await response.text() : "";
			console.error("Error saving profile", errorText);
			setSaveMessage(errorText || "Failed to save profile.");
			setIsSaving(false);
			return;
		}
		const data: UserProfile = await response.json();
		setProfile(data);
		setLinkedinUrl(data.linkedin_url ?? "");
		setInstagramUrl(data.instagram_url ?? "");
		invalidateProfileCache();
		invalidateHomeCache();
		setSaveMessage("Profile saved!");
		setIsSaving(false);
	};

	const linkedinError = getSocialUrlError("linkedin", linkedinUrl);
	const instagramError = getSocialUrlError("instagram", instagramUrl);

	useEffect(() => {
		fetchProfile();
	}, []);

	useEffect(() => {
		if(!changeMessage) return;
		const timer = window.setTimeout(() => setChangeMessage(""), 3000);
		return () => window.clearTimeout(timer);
	}, [changeMessage]);

	const handleRequestDataChange = () => {
		setChangeMessage("");
		setShowChangeRequestModal(true);
	};

	const handleSubmitChangeRequest = async (changes: ProfileChanges) => {
		const response = await fetch(
			`${API_URL}${API.profileMeChangeRequest}`,
			{
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ requested_changes: changes }),
			},
		);
		if(!response.ok) {
			const text = await response.text();
			throw new Error(text || `Error ${response.status}`);
		}
		const { published_major, request_id }: ProfileChangeResult = await response.json();
		if(published_major) {
			setPerson(current => current && { ...current, major: published_major });
			invalidateProfileCache();
			invalidateHomeCache();
		}
		setShowChangeRequestModal(false);
		setChangeMessage([
			published_major && "Your major has been updated.",
			request_id && (published_major ? "Your other changes were submitted for review." : "Your changes were submitted for review."),
		].filter(Boolean).join(" "));
	};

	const clearSelectedPhoto = () => {
		if(photoPreview) URL.revokeObjectURL(photoPreview);
		setSelectedPhoto(null);
		setPhotoPreview("");
		if(fileInputRef.current) fileInputRef.current.value = "";
	};

	const handlePhotoSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
		const file = event.target.files?.[0];
		if(!file) return;
		setPhotoMessage("");
		if(!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
			setPhotoMessage("Choose a JPEG, PNG, or WebP image.");
			event.target.value = "";
			return;
		}
		if(file.size > 5 * 1024 * 1024) {
			setPhotoMessage("Photo must be under 5MB.");
			event.target.value = "";
			return;
		}
		if(photoPreview) URL.revokeObjectURL(photoPreview);
		setSelectedPhoto(file);
		setPhotoPreview(URL.createObjectURL(file));
	};

	const submitPhoto = async () => {
		if(!selectedPhoto || photoUploading) return;
		setPhotoUploading(true);
		setPhotoMessage("");
		const formData = new FormData();
		formData.append("photo", selectedPhoto);

		try {
			const response = await fetch(`${API_URL}${API.profileMePhoto}`, {
				method: "POST",
				credentials: "include",
				body: formData,
			});
			const contentType = response.headers.get("content-type") || "";
			const result = contentType.includes("application/json")
				? await response.json()
				: { error: await response.text() };
			if(!response.ok) throw new Error(result.error || "Could not submit your photo.");

			setPhotoRequest({
				id: result.request.id,
				status: "pending",
				created_at: result.request.created_at,
				preview_image: result.preview_image,
			});
			clearSelectedPhoto();
			invalidateProfileCache();
			setPhotoMessage("Photo submitted for admin review.");
		} catch(error) {
			setPhotoMessage(error instanceof Error ? error.message : "Could not submit your photo.");
		} finally {
			setPhotoUploading(false);
		}
	};

	if(access === "missing") {
		return <YaleMojiInvitation className={logoFont.className} />;
	}

	if(isUnauthenticated) {
		return (
			<>
				<div id={styles.profile_page} className={logoFont.className}>
					<p>Please sign in to view your profile.</p>
				</div>
			</>
		);
	}

	if(access !== "allowed") {
		return (
			<div id={styles.profile_page} className={logoFont.className}>
				<div className={styles.yalemoji_gate}>
					{access === "loading" && <p role="status">Loading profile…</p>}
					{access === "error" && <>
						<p role="alert">Could not check your Yalemoji.</p>
						<Button onClick={() => window.location.reload()}>Try again</Button>
					</>}
				</div>
			</div>
		);
	}

	const hometown = person && formatHometown(person);
	const displayName = person
		? `${person.preferred_name || person.first_name} ${person.last_name}`
		: profile?.netid ?? "";

	return (
		<>
			<div id={styles.profile_page} className={logoFont.className}>
				{changeMessage && (
					<div className={styles.banner} role="status">{changeMessage}</div>
				)}
				{showChangeRequestModal && (
					<ChangeRequestModal
						onSubmit={handleSubmitChangeRequest}
						onCancel={() => setShowChangeRequestModal(false)}
					/>
				)}

				<h1 className={styles.page_title}>Search, your way</h1>
				<div className={styles.profile_grid}>
					<section className={styles.information_section} aria-labelledby="information-heading">
						<h2 id="information-heading">Your information</h2>
						<div className={styles.person_card}>
							<button
								type="button"
								className={styles.settings_button}
								aria-label="Request Info Update"
								aria-haspopup="dialog"
								onClick={handleRequestDataChange}
							>
								<FontAwesomeIcon icon={faGear} />
							</button>

							<div className={styles.card_header}>
								<div className={styles.photo_section}>
									{photoPreview || person?.image ? (
										<img
											className={styles.profile_image}
											src={photoPreview || person?.image || ""}
											alt={displayName}
										/>
									) : (
										<div className={styles.photo_placeholder}>
											<FontAwesomeIcon icon={faUser} />
										</div>
									)}
									<button
										type="button"
										className={styles.photo_edit_button}
										onClick={() => fileInputRef.current?.click()}
										disabled={photoUploading || !!photoRequest}
										aria-label={photoRequest ? "Photo awaiting review" : "Choose a new profile photo"}
									>
										<FontAwesomeIcon icon={faCamera} />
										<span>{photoRequest ? "Pending" : "Change"}</span>
									</button>
									<input
										ref={fileInputRef}
										type="file"
										accept="image/jpeg,image/png,image/webp"
										onChange={handlePhotoSelect}
										className={styles.photo_file_input}
									/>
								</div>
								<div className={styles.person_details}>
									<div className={styles.name_block}>
										<span className={styles.person_name}>{displayName}</span>
										{person?.pronouns && (
											<span className={styles.pronouns}>{person.pronouns}</span>
										)}
									</div>
									<div className={styles.info_rows}>
										{person?.college && (
											<div className={styles.info_row}>
												{person.college_code && COLLEGE_SHIELDS[person.college_code] ? (
													<img
														src={COLLEGE_SHIELDS[person.college_code]}
														alt={person.college_code}
														className={styles.college_shield}
													/>
												) : (
													<FontAwesomeIcon icon={faBuilding} />
												)}
												<span>{person.college}</span>
											</div>
										)}
										{person?.year && (
											<div className={styles.info_row}>
												<FontAwesomeIcon icon={faGraduationCap} />
												<span>Class of {person.year}</span>
											</div>
										)}
										{person?.school && (
											<div className={styles.info_row}>
												<FontAwesomeIcon icon={faBuilding} />
												<span>{person.school}</span>
											</div>
										)}
										{([
											{ field: "major", text: person?.major, icon: person?.major && <MajorIcon major={person.major} /> },
											{ field: "location", text: hometown, icon: <FontAwesomeIcon icon={faHouse} /> },
										] as const).map(({ field, text, icon }) => text && (
											<div key={field} className={styles.info_row} data-hidden={!visibility[field]}>
												{icon}
												<span>{text}</span>
												<label className={styles.yalemoji_toggle} title={`Show my ${field} publicly`}>
													<input type="checkbox" role="switch" aria-label={`Show my ${field} publicly`}
														checked={visibility[field]} disabled={savingField !== null}
														onChange={event => void changeVisibility(field, event.target.checked)} />
												</label>
											</div>
										))}
										{visibilityError && <span role="alert" className={styles.field_error}>{visibilityError}</span>}
									</div>
								</div>
							</div>
							{selectedPhoto && (
								<div className={styles.photo_confirmation}>
									<div>
										<strong>Submit this photo?</strong>
										<span>An admin will review it before it replaces your current picture.</span>
									</div>
									<div className={styles.photo_confirmation_actions}>
										<button type="button" onClick={clearSelectedPhoto} disabled={photoUploading}>
											<FontAwesomeIcon icon={faXmark} /> Cancel
										</button>
										<button type="button" className={styles.photo_submit_button} onClick={submitPhoto} disabled={photoUploading}>
											<FontAwesomeIcon icon={faCloudArrowUp} />
											{photoUploading ? "Submitting…" : "Submit for review"}
										</button>
									</div>
								</div>
							)}
							{photoRequest && !selectedPhoto && (
								<div className={styles.photo_pending_notice}>
									<img src={photoRequest.preview_image} alt="Pending profile photo" />
									<div>
										<strong>Photo awaiting review</strong>
										<span>Your current photo will stay visible until an admin approves this one.</span>
									</div>
								</div>
							)}
							{photoMessage && <div className={styles.photo_message} role="status">{photoMessage}</div>}
							<div className={styles.social_fields}>
								<label className={styles.field}>
									<span>Instagram</span>
									<input type="url" placeholder="https://instagram.com/yourhandle" value={instagramUrl} onChange={e => setInstagramUrl(e.target.value)} disabled={!profile || isSaving} />
									{instagramError && <span className={styles.field_error}>{instagramError}</span>}
								</label>
								<label className={styles.field}>
									<span>LinkedIn</span>
									<input type="url" placeholder="https://linkedin.com/in/yourname" value={linkedinUrl} onChange={e => setLinkedinUrl(e.target.value)} disabled={!profile || isSaving} />
									{linkedinError && <span className={styles.field_error}>{linkedinError}</span>}
								</label>
							</div>
							<div className={styles.save_section}>
								{person?.email && <EmailCopyButton className={styles.contact_email} email={person.email} />}
								<Button onClick={saveProfile} disabled={!profile || isSaving}>{isSaving ? "Saving…" : "Save social links"}</Button>
							</div>
							{saveMessage && <span role="status" className={styles.save_message}>{saveMessage}</span>}
						</div>
					</section>
					<ProfileYaleMojiCard profile={profile} onSaved={setProfile} />
					<DiscoveryCards />
				</div>
			</div>
		</>
	);
}
