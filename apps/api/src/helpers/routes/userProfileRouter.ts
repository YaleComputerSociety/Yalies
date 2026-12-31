import { discoveryFieldsCompleted, ALLOWED_MAJORS, SAVE_DIRECTORY_OVERRIDES_SQL, PROFILE_TEXT_LIMIT, isReviewField, requestedProfileFields, locationRequestError, type ProfileChangeResult } from "yalies-shared";
import { QueryTypes } from "sequelize";
import { getDiscoveryStats } from "../discoveryStats.js";
import express, { Request, Response } from "express";
import multer from "multer";
import { Storage } from "@google-cloud/storage";
import path from "path";
import fs from "fs";
import os from "os";
import { randomUUID } from "crypto";
import CAS from "../cas.js";
import DiscoveryProfileModel from "../models/DiscoveryProfileModel.js";
import { parseDiscoveryUpdate } from "../discoveryProfile.js";
import { getAccountSetup } from "../accountSetup.js";
import UserProfileModel from "../models/UserProfileModel.js";
import PersonModel, { DirectoryPerson } from "../models/PersonModel.js";
import { getVisibility, saveVisibility } from "../directoryVisibility.js";
import DataChangeRequestModel from "../models/DataChangeRequestModel.js";
import { detectFace, compareFaces, shouldRunFacecheck } from "../facecheck.js";
import { getYaleMojiAvatar, getYaleMojiPortraits } from "../yalemojiAvatar.js";
import { asyncRoute } from "../loadControl.js";
import { declineTether, isTetherConnected } from "../tether/invitation.js";

const GCS_BUCKET_NAME = "yalies-photos";
// On Cloud Run we authenticate via the attached runtime service account
// (Application Default Credentials). Only use an explicit key file when one is
// actually configured (e.g. local dev with GOOGLE_APPLICATION_CREDENTIALS set);
// never fall back to a hardcoded path that doesn't exist in the container.
const GCS_KEY_FILENAME = process.env.GOOGLE_APPLICATION_CREDENTIALS;
const PENDING_PHOTO_PREFIX = "pending-profile-photos/";
const PHOTO_TYPES: Record<string, { extension: string; signature: (buffer: Buffer) => boolean }> = {
	"image/jpeg": {
		extension: "jpg",
		signature: (buffer) => buffer.length >= 3
			&& buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff,
	},
	"image/png": {
		extension: "png",
		signature: (buffer) => buffer.length >= 8
			&& buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
	},
	"image/webp": {
		extension: "webp",
		signature: (buffer) => buffer.length >= 12
			&& buffer.subarray(0, 4).toString("ascii") === "RIFF"
			&& buffer.subarray(8, 12).toString("ascii") === "WEBP",
	},
};
const SOCIAL_HOSTS = {
	linkedin: new Set(["linkedin.com", "www.linkedin.com"]),
	instagram: new Set(["instagram.com", "www.instagram.com"]),
};

type SocialPlatform = keyof typeof SOCIAL_HOSTS;

function normalizeExternalUrl(url: string) {
	const trimmedUrl = url.trim();
	if(/^https?:\/\//i.test(trimmedUrl)) return trimmedUrl;
	if(trimmedUrl.startsWith("//")) return `https:${trimmedUrl}`;
	return `https://${trimmedUrl.replace(/^\/+/, "")}`;
}

function normalizeSocialUrl(platform: SocialPlatform, value: unknown) {
	if(value === undefined) return undefined;
	if(value === null) return null;
	if(typeof value !== "string") return null;

	const trimmedUrl = value.trim();
	if(!trimmedUrl) return null;
	const normalizedUrl = normalizeExternalUrl(trimmedUrl);

	try {
		const parsedUrl = new URL(normalizedUrl);
		if(parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") return null;
		if(!SOCIAL_HOSTS[platform].has(parsedUrl.hostname.toLowerCase())) return null;
		return normalizedUrl;
	} catch {
		return null;
	}
}

const upload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: 5 * 1024 * 1024 }, 
	fileFilter: (_req, file, cb) => {
		if(PHOTO_TYPES[file.mimetype]) cb(null, true);
		else cb(new Error("Upload a JPEG, PNG, or WebP image"));
	},
});

function bucketObjectFromUrl(url: string): string | null {
	try {
		const parsed = new URL(url);
		if(parsed.hostname !== "storage.googleapis.com") return null;
		const prefix = `/${GCS_BUCKET_NAME}/`;
		if(!parsed.pathname.startsWith(prefix)) return null;
		return decodeURIComponent(parsed.pathname.slice(prefix.length));
	} catch {
		return null;
	}
}

// Run multer and turn its rejections into JSON responses. Without this, multer
// errors (file too large, non-image) fall through to Express's default handler,
// which returns an HTML 500 the frontend can't parse.
const uploadPhotoMiddleware = (req: Request, res: Response, next: express.NextFunction) => {
	upload.single("photo")(req, res, (err: unknown) => {
		if(err instanceof multer.MulterError) {
			if(err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Photo must be under 5MB" });
			return res.status(400).json({ error: err.message });
		}
		if(err instanceof Error) return res.status(415).json({ error: err.message });
		return next();
	});
};

export default class UserProfileRouter {
	#gcs: Storage;

	constructor() {
		this.#gcs = new Storage(GCS_KEY_FILENAME ? { keyFilename: GCS_KEY_FILENAME } : {});
	}

	getRouter = () => {
		const router = express.Router();
		router.use("/me/photo", (_req, res, next) => {
			if(process.env.PHOTO_STORAGE_ENABLED === "false") {
				return res.status(503).json({ error: "Photo storage is disabled in this environment." });
			}
			return next();
		});
		router.get("/me/setup", CAS.requireAuthenticationSessionOnly, this.getMySetup);
		router.get("/me/discovery", CAS.requireAuthenticationSessionOnly, this.getMyDiscoveryProfile);
		router.put("/me/discovery", CAS.requireAuthenticationSessionOnly, this.updateMyDiscoveryProfile);
		router.get("/me/discovery/stats", CAS.requireAuthenticationSessionOnly, this.getMyDiscoveryStats);
		router.put("/me/visibility", CAS.requireAuthenticationSessionOnly, this.updateVisibility);
		router.get("/me/full", CAS.requireAuthenticationSessionOnly, this.getMyFullProfile);
		router.get("/me/yalemoji", CAS.requireAuthenticationSessionOnly, this.getMyYaleMoji);
		router.get("/me/yalemoji/portraits", CAS.requireAuthenticationSessionOnly, asyncRoute(async (_req, res) => {
			res.set("Cache-Control", "private, no-store");
			res.json(await getYaleMojiPortraits(PersonModel.sequelize!));
		}));
		router.get("/me", CAS.requireAuthenticationSessionOnly, this.getMyProfile);
		router.put("/me", CAS.requireAuthenticationSessionOnly, this.updateMyProfile);
		// PUT makes browsers check the origin first, unlike a plain POST.
		router.put("/me/tether-declined", CAS.requireAuthenticationSessionOnly, asyncRoute(async (req: Request, res) => {
			await declineTether(UserProfileModel.sequelize!, req.netid);
			res.sendStatus(204);
		}));
		router.post("/me/photo", CAS.requireAuthenticationSessionOnly, uploadPhotoMiddleware, this.uploadPhoto);
		router.get("/me/photo/download", CAS.requireAuthenticationSessionOnly, this.downloadMyPhoto);
		router.post("/me/change-request", CAS.requireAuthenticationSessionOnly, this.submitChangeRequest);
		router.get("/:netid", CAS.requireAuthentication, this.getProfile);
		return router;
	};

	getMySetup = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		try {
			const setup = await getAccountSetup(req.netid);
			if(!setup) return res.status(503).json({ error: "Could not check your Yalemoji. Please try again." });
			return res.status(200).json(setup);
		} catch {
			return res.status(500).json({ error: "Could not check account setup. Please try again." });
		}
	};

	getMyDiscoveryProfile = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		try {
			const profile = await DiscoveryProfileModel.findByPk(req.netid);
			return res.status(200).json(profile?.toPrivateObject() ?? {});
		} catch(error) {
			console.error("Error fetching discovery profile", error);
			return res.status(500).json({ error: "Could not load discovery profile." });
		}
	};

	updateMyDiscoveryProfile = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		let update;
		try {
			update = parseDiscoveryUpdate(req.body);
		} catch(error) {
			return res.status(400).json({ error: (error as Error).message });
		}
		try {
			const values = "skip" in update ? { [`skip_${update.skip}`]: true }
				: { ...update, ...Object.fromEntries(Object.keys(update).map(field => [`skip_${field}`, false])) };
			const [profile] = await DiscoveryProfileModel.upsert({ ...values, netid: req.netid, updated_at: new Date() });
			return res.status(200).json(profile.toPrivateObject());
		} catch(error) {
			console.error("Error saving discovery profile", error);
			return res.status(500).json({ error: "Could not save discovery choice." });
		}
	};

	getMyDiscoveryStats = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		try {
			const [avatar, discovery] = await Promise.all([
				getYaleMojiAvatar(req.netid), DiscoveryProfileModel.findByPk(req.netid),
			]);
			if(avatar === undefined) return res.status(503).json({ error: "Could not check your Yalemoji. Please try again." });
			if(!avatar || discoveryFieldsCompleted(discovery?.toPrivateObject()) < 2) {
				return res.status(403).json({ error: "Finish your profile to unlock discovery insights.", code: "discovery_profile_required" });
			}
			return res.status(200).json(await getDiscoveryStats(DiscoveryProfileModel.sequelize!, req.netid));
		} catch(error) {
			console.error("Error fetching discovery stats", error);
			return res.status(500).json({ error: "Could not load discovery stats." });
		}
	};

	updateVisibility = async (req: Request, res: Response) => {
		const { field, visible } = req.body ?? {};
		if((field !== "major" && field !== "location") ||
			typeof visible !== "boolean" || Object.keys(req.body).length !== 2) {
			return res.status(400).send("Choose a major or location visibility setting.");
		}
		try {
			return res.status(200).json(await saveVisibility(req.netid, field, visible));
		} catch(error) {
			console.error("Error saving directory visibility", error);
			return res.status(500).send("Could not save visibility.");
		}
	};

	getMyFullProfile = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		try {
			const [profile, person, visibility, pendingRequests, connected] = await Promise.all([
				UserProfileModel.findByPk(req.netid),
				PersonModel.findOne({ where: { netid: req.netid } }),
				getVisibility(req.netid),
				DataChangeRequestModel.findAll({
					where: { requester_netid: req.netid, status: "pending" },
					order: [["created_at", "DESC"]],
				}),
				isTetherConnected(UserProfileModel.sequelize!, req.netid),
			]);
			const pendingPhotoRequest = pendingRequests.find((request) => {
				const image = request.requested_changes?.image;
				return typeof image === "string" && bucketObjectFromUrl(image)?.startsWith(PENDING_PHOTO_PREFIX);
			});
			return res.status(200).json({
				profile: { ...(profile?.toSanitizedObject() ?? { netid: req.netid }), directory_visibility: visibility,
					...connected !== undefined && { tether: { connected, declined: !!profile?.tether_declined_at } } },
				person: person ? person.toSanitizedObject() : null,
				photo_request: pendingPhotoRequest ? {
					id: pendingPhotoRequest.id,
					status: pendingPhotoRequest.status,
					created_at: pendingPhotoRequest.created_at,
					preview_image: pendingPhotoRequest.requested_changes.image,
				} : null,
			});
		} catch(e) {
			console.error(e);
			return res.status(500).send("Error fetching full profile");
		}
	};

	getMyYaleMoji = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		const yalemoji = await getYaleMojiAvatar(req.netid);
		if(yalemoji === undefined) return res.status(503).json({ error: "Yalemoji lookup unavailable" });
		return res.status(200).json({ netid: req.netid, yalemoji });
	};

	getMyProfile = async (req: Request, res: Response) => {
		try {
			const profile = await UserProfileModel.findByPk(req.netid);
			if(!profile) {
				return res.status(200).json({ netid: req.netid });
			}
			return res.status(200).json(profile.toSanitizedObject());
		} catch(e) {
			console.error(e);
			return res.status(500).send("Error fetching profile");
		}
	};

	updateMyProfile = async (req: Request, res: Response) => {
		const { description, interests, linkedin_url, instagram_url, classes, show_yalemoji } = req.body;
		if(show_yalemoji !== undefined && typeof show_yalemoji !== "boolean") {
			return res.status(400).send("show_yalemoji must be a boolean.");
		}
		const normalizedLinkedinUrl = normalizeSocialUrl("linkedin", linkedin_url);
		const normalizedInstagramUrl = normalizeSocialUrl("instagram", instagram_url);

		if(linkedin_url !== undefined && normalizedLinkedinUrl === null && linkedin_url !== null && String(linkedin_url).trim() !== "") {
			return res.status(400).send("LinkedIn URL must be on linkedin.com.");
		}
		if(instagram_url !== undefined && normalizedInstagramUrl === null && instagram_url !== null && String(instagram_url).trim() !== "") {
			return res.status(400).send("Instagram URL must be on instagram.com.");
		}

		try {
			const [profile] = await UserProfileModel.upsert({
				netid: req.netid,
				...description !== undefined && { description },
				...interests !== undefined && { interests },
				...linkedin_url !== undefined && { linkedin_url: normalizedLinkedinUrl },
				...instagram_url !== undefined && { instagram_url: normalizedInstagramUrl },
				...classes !== undefined && { classes },
				...show_yalemoji !== undefined && { show_yalemoji },
				updated_at: new Date(),
			});
			return res.status(200).json(profile.toSanitizedObject());
		} catch(e) {
			console.error(e);
			return res.status(500).send("Error updating profile");
		}
	};

	uploadPhoto = async (req: Request, res: Response) => {
		if(!req.file) {
			return res.status(400).send("No photo uploaded");
		}
		const photoType = PHOTO_TYPES[req.file.mimetype];
		if(!photoType || !photoType.signature(req.file.buffer)) {
			return res.status(415).json({ error: "The uploaded file is not a valid JPEG, PNG, or WebP image." });
		}

		const avatar = await getYaleMojiAvatar(req.netid);
		if(avatar === undefined) return res.status(503).json({ error: "Could not check your Yalemoji. Please try again." });
		if(!avatar) return res.status(403).json({ error: "Create your Yalemoji before requesting a photo change." });

		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "yalies-photo-"));
		const newPhotoPath = path.join(tmpDir, "new.jpg");
		let pendingObjectName: string | null = null;

		try {
			const person = await PersonModel.findOne({ where: { netid: req.netid } });
			if(!person) {
				return res.status(403).send("Person not found in directory");
			}

			const pendingRequests = await DataChangeRequestModel.findAll({
				where: { requester_netid: req.netid, status: "pending" },
			});
			const existingPhotoRequest = pendingRequests.find((request) => {
				const image = request.requested_changes?.image;
				return typeof image === "string" && bucketObjectFromUrl(image)?.startsWith(PENDING_PHOTO_PREFIX);
			});
			if(existingPhotoRequest) {
				return res.status(409).json({
					error: "You already have a profile photo awaiting review.",
					request_id: existingPhotoRequest.id,
				});
			}

			const canFacecheck = await shouldRunFacecheck();
			if(canFacecheck) {
				fs.writeFileSync(newPhotoPath, req.file.buffer);

				const detectResult = await detectFace(newPhotoPath);
				if(!detectResult.has_face) {
					return res.status(400).json({
						error: "No face detected in the uploaded photo. Please upload a clear photo of your face.",
					});
				}

				if(person.image) {
					try {
						const existingPhotoPath = path.join(tmpDir, "existing.jpg");
						const existingFilename = bucketObjectFromUrl(person.image);
						if(!existingFilename) throw new Error("Current photo is not stored in the Yalies photo bucket");

						const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
						const [existingBuffer] = await bucket.file(existingFilename).download();
						fs.writeFileSync(existingPhotoPath, existingBuffer);

						const existingDetect = await detectFace(existingPhotoPath);
						if(existingDetect.has_face) {
							const compareResult = await compareFaces(existingPhotoPath, newPhotoPath);
							if(!compareResult.is_match) {
								return res.status(400).json({
									error: "The uploaded photo does not appear to be the same person as your current photo.",
									similarity: compareResult.similarity,
								});
							}
						}
					} catch(compareErr) {
						// Couldn't read/verify the existing photo — skip the
						// same-person check rather than blocking a valid upload.
						console.warn("[photo upload] Skipping comparison to existing photo:", compareErr);
					}
				}
			}

			const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
			pendingObjectName = `${PENDING_PHOTO_PREFIX}${req.netid}/${randomUUID()}.${photoType.extension}`;
			const gcsFile = bucket.file(pendingObjectName);

			console.log(`[photo upload] Queuing ${req.file.buffer.length} bytes at gs://${GCS_BUCKET_NAME}/${pendingObjectName}`);
			await gcsFile.save(req.file.buffer, {
				contentType: req.file.mimetype,
				metadata: { cacheControl: "no-store" },
			});

			const imageUrl = `https://storage.googleapis.com/${GCS_BUCKET_NAME}/${pendingObjectName}`;
			const request = await DataChangeRequestModel.create({
				requester_netid: req.netid,
				target_netid: req.netid,
				status: "pending",
				requested_changes: { image: imageUrl },
			});
			pendingObjectName = null;

			return res.status(202).json({
				status: "pending",
				request_id: request.id,
				request: {
					id: request.id,
					created_at: request.created_at,
				},
				preview_image: imageUrl,
			});
		} catch(e) {
			console.error("[photo upload] Error:", e);
			if(pendingObjectName) {
				try {
					await this.#gcs.bucket(GCS_BUCKET_NAME).file(pendingObjectName).delete({ ignoreNotFound: true });
				} catch(cleanupError) {
					console.warn("[photo upload] Could not clean up pending object:", cleanupError);
				}
			}
			return res.status(500).json({ error: "Error uploading photo" });
		} finally {

			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	};

	downloadMyPhoto = async (req: Request, res: Response) => {
		try {
			const person = await PersonModel.findOne({ where: { netid: req.netid } });
			if(!person?.image) {
				return res.status(404).send("No photo found");
			}

			const filename = bucketObjectFromUrl(person.image);
			if(!filename) return res.status(400).send("Photo is not stored in the Yalies photo bucket");

			const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
			const file = bucket.file(filename);
			const [[buffer], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
			const extension = filename.split(".").pop()?.toLowerCase() || "jpg";

			res.set("Content-Type", metadata.contentType || "application/octet-stream");
			res.set("Content-Disposition", `attachment; filename="${person.first_name}_${person.last_name}.${extension}"`);
			return res.send(buffer);
		} catch(e) {
			console.error(e);
			return res.status(500).send("Error downloading photo");
		}
	};

	submitChangeRequest = async (req: Request, res: Response) => {
		const changes = req.body?.requested_changes;
		if(!changes || typeof changes !== "object" || Array.isArray(changes)) {
			return res.status(400).send("requested_changes must be an object");
		}

		for(const [key, value] of Object.entries(changes)) {
			if(key !== "major" && !isReviewField(key)) {
				return res.status(400).send(`Field "${key}" is not allowed`);
			}
			if(typeof value !== "string" || value.includes("\0") || value.trim().length > PROFILE_TEXT_LIMIT) {
				return res.status(400).send(`Field "${key}" must be text of up to ${PROFILE_TEXT_LIMIT} characters`);
			}
		}
		const major: string | null = changes.major?.trim() || null;
		if(major && !ALLOWED_MAJORS.includes(major)) {
			return res.status(400).send("Choose a major from the list.");
		}
		const review = requestedProfileFields(changes);
		const locationError = locationRequestError(review);
		if(locationError) return res.status(400).send(locationError);
		const needsReview = Object.keys(review).length > 0;
		if(!major && !needsReview) return res.status(400).send("No fields to change");

		try {
			// U.S. locations are always available. Other choices come from /filters.
			if(review.address_country && review.address_country !== "United States" && !await DirectoryPerson.findOne({
				attributes: ["address_country"], where: { address_country: review.address_country },
			})) return res.status(400).send("Choose a country from the list.");

			// Both writes must succeed before a mixed submission can be confirmed.
			const result = await PersonModel.sequelize!.transaction(async transaction => {
				if(major) {
					const [updated] = await PersonModel.update({ major }, { where: { netid: req.netid }, transaction });
					if(!updated) return null;
					if(updated !== 1) throw new Error("Ambiguous directory entry");
					await PersonModel.sequelize!.query(SAVE_DIRECTORY_OVERRIDES_SQL, {
						transaction, replacements: { netid: req.netid, fields: JSON.stringify({ major }) },
					});
				}
				const request = needsReview ? await DataChangeRequestModel.create({
					requester_netid: req.netid,
					target_netid: req.netid,
					status: "pending",
					requested_changes: major ? { ...review, published_major: major } : review,
				}, { transaction }) : null;
				return { published_major: major, request_id: request?.id ?? null } satisfies ProfileChangeResult;
			});
			if(!result) return res.status(404).send("Person not found in directory");
			return res.status(needsReview ? 201 : 200).json(result);
		} catch(e) {
			console.error(e);
			return res.status(500).send("Could not save your changes. Please try again.");
		}
	};

	getProfile = async (req: Request, res: Response) => {
		const { netid } = req.params;

		try {
			const profile = await UserProfileModel.findByPk(netid);
			if(!profile) {
				return res.status(200).json({ netid });
			}
			return res.status(200).json(profile.toSanitizedObject());
		} catch(e) {
			console.error(e);
			return res.status(500).send("Error fetching profile");
		}
	};
}
