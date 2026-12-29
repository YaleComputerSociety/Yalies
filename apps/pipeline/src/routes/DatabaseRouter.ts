import { Router, Request, Response, NextFunction } from "express";
import { Sequelize, QueryTypes, Transaction } from "sequelize";
import multer from "multer";
import { Storage } from "@google-cloud/storage";
import { directoryLocation, saveDirectoryOverrides } from "../helpers/directoryOverrides.js";
import {
	YALE_COLLEGE, YALE_COLLEGE_CODE, PROFILE_REVIEW_FIELDS, PROFILE_TEXT_LIMIT, isReviewField,
	reviewText, blankReviewNames, ALLOWED_MAJORS, DIRECTORY_FIELDS, type DirectoryOverrides, type DataChangeRequest,
} from "yalies-shared";

const GCS_BUCKET_NAME = "yalies-photos";
// Use an explicit key file only when configured (local dev); otherwise rely on
// Application Default Credentials (the runtime service account in the cloud).
const GCS_KEY_FILENAME = process.env.GOOGLE_APPLICATION_CREDENTIALS;
const PUBLIC_BUCKET_PREFIX = `https://storage.googleapis.com/${GCS_BUCKET_NAME}/`;
const PENDING_PHOTO_PREFIX = "pending-profile-photos/";
const APPROVED_PHOTO_PREFIX = "profile-photos/";

// Project historical requests without rewriting their original payload. Filtering here
// keeps pagination, badge counts and resolution by ID on the same set of requests.
const reviewKeys = [...PROFILE_REVIEW_FIELDS.map(field => field.key), "image"];
const reviewSource = `FROM data_change_request dcr
	JOIN LATERAL (
		SELECT CASE WHEN bool_or(key = 'image') THEN jsonb_build_object('image', dcr.requested_changes->'image')
			ELSE jsonb_object_agg(key, value) END AS requested_changes
		FROM jsonb_each(CASE WHEN jsonb_typeof(dcr.requested_changes) = 'object'
			THEN dcr.requested_changes ELSE '{}'::jsonb END)
		WHERE key IN (:reviewKeys) AND jsonb_typeof(value) = 'string'
			AND (value #>> '{}') ~ '[^[:space:]]'
	) review ON review.requested_changes IS NOT NULL`;
const reviewColumns = `dcr.id, dcr.requester_netid, dcr.target_netid, dcr.status, review.requested_changes,
	dcr.requested_changes->>'published_major' AS published_major,
	dcr.admin_notes, dcr.created_at, dcr.resolved_at, dcr.resolved_by`;

function bucketObjectFromUrl(url: unknown): string | null {
	if (typeof url !== "string") return null;
	try {
		const parsed = new URL(url);
		if (parsed.hostname !== "storage.googleapis.com") return null;
		const prefix = `/${GCS_BUCKET_NAME}/`;
		if (!parsed.pathname.startsWith(prefix)) return null;
		return decodeURIComponent(parsed.pathname.slice(prefix.length));
	} catch {
		return null;
	}
}

const upload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: 5 * 1024 * 1024 },
	fileFilter: (_req, file, cb) => {
		if (file.mimetype.startsWith("image/")) cb(null, true);
		else cb(new Error("Only image files are allowed"));
	},
});

// Translate multer rejections (oversized / non-image) into JSON responses.
const uploadPhotoMiddleware = (req: Request, res: Response, next: NextFunction) => {
	upload.single("photo")(req, res, (err: unknown) => {
		if (err instanceof multer.MulterError) {
			if (err.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: "Photo must be under 5MB" });
			return res.status(400).json({ error: err.message });
		}
		if (err instanceof Error) return res.status(415).json({ error: err.message });
		return next();
	});
};

export default class DatabaseRouter {
	#router: Router;
	#gcs: Storage;

	constructor(storage = new Storage(GCS_KEY_FILENAME ? { keyFilename: GCS_KEY_FILENAME } : {})) {
		this.#gcs = storage;
		this.#router = Router();
		this.#router.get("/overview", this.#overview);
		this.#router.get("/students", this.#students);
		this.#router.put("/students/:id", this.#updateStudent);
		this.#router.post("/students/:id/photo", uploadPhotoMiddleware, this.#uploadStudentPhoto);
		this.#router.get("/students/:id/photo/download", this.#downloadStudentPhoto);
		this.#router.delete("/students/:id", this.#deleteStudent);
		this.#router.post("/compute-locations", this.#computeLocations);
		this.#router.get("/change-requests", this.#getChangeRequests);
		this.#router.put("/change-requests/:id", this.#resolveChangeRequest);
	}

	getRouter = (): Router => this.#router;

	#getSequelize(): Sequelize {
		const databaseUrl = process.env.DATABASE_URL;
		if (!databaseUrl) throw new Error("DATABASE_URL not set");
		return new Sequelize(databaseUrl, { logging: false });
	}

	#overview = async (_req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();

			const [[totals]] = await Promise.all([
				sequelize.query<{
					total: string;
					yc: string;
					with_netid: string;
					with_email: string;
					with_image: string;
					with_location: string;
				}>(
					`SELECT
						COUNT(*) as total,
						COUNT(*) FILTER (WHERE school = :yc OR school_code = :ycCode) as yc,
						COUNT(*) FILTER (WHERE netid IS NOT NULL) as with_netid,
						COUNT(*) FILTER (WHERE email IS NOT NULL) as with_email,
						COUNT(*) FILTER (WHERE image IS NOT NULL) as with_image,
						COUNT(*) FILTER (WHERE address_country IS NOT NULL) as with_location
					FROM person`,
					{ type: QueryTypes.SELECT, replacements: { yc: YALE_COLLEGE, ycCode: YALE_COLLEGE_CODE } },
				),
			]);

			const colleges = await sequelize.query<{ name: string; count: string }>(
				`SELECT college as name, COUNT(*) as count
				FROM person
				WHERE college IS NOT NULL AND college != ''
				GROUP BY college
				ORDER BY count DESC`,
				{ type: QueryTypes.SELECT },
			);

			const years = await sequelize.query<{ year: number; count: string }>(
				`SELECT year, COUNT(*) as count
				FROM person
				WHERE year IS NOT NULL
				GROUP BY year
				ORDER BY year`,
				{ type: QueryTypes.SELECT },
			);

			const schools = await sequelize.query<{ name: string; count: string }>(
				`SELECT school as name, COUNT(*) as count
				FROM person
				WHERE school IS NOT NULL AND school != ''
				GROUP BY school
				ORDER BY count DESC`,
				{ type: QueryTypes.SELECT },
			);

			const locations = await sequelize.query<{ name: string; count: string }>(
				`SELECT address_country as name, COUNT(*) as count
				FROM person
				WHERE address_country IS NOT NULL AND address_country != ''
				GROUP BY address_country
				ORDER BY count DESC`,
				{ type: QueryTypes.SELECT },
			);

			res.json({
				totalStudents: parseInt(totals.total),
				ycStudents: parseInt(totals.yc),
				withNetid: parseInt(totals.with_netid),
				withEmail: parseInt(totals.with_email),
				withImage: parseInt(totals.with_image),
				withLocation: parseInt(totals.with_location),
				colleges: colleges.map((c) => ({ name: c.name, count: parseInt(c.count) })),
				years: years.map((y) => ({ year: y.year, count: parseInt(y.count) })),
				schools: schools.map((s) => ({ name: s.name, count: parseInt(s.count) })),
				locations: locations.map((l) => ({ name: l.name, count: parseInt(l.count) })),
			});
		} catch (e) {
			console.error("Database overview error:", e);
			res.status(500).send(`Failed to load overview: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#students = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();

			const page = Math.max(1, parseInt(req.query.page as string) || 1);
			const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 50));
			const offset = (page - 1) * pageSize;

			const search = (req.query.search as string || "").trim();
			const college = (req.query.college as string || "").trim();
			const year = (req.query.year as string || "").trim();
			const school = (req.query.school as string || "").trim();

			const conditions: string[] = [];
			const replacements: Record<string, string | number> = {};

			if (search) {
				const words = search.split(/\s+/).filter(Boolean);
				if (words.length === 1) {
					conditions.push(
						`(p.first_name ILIKE :search OR p.last_name ILIKE :search
						OR p.preferred_name ILIKE :search OR p.netid ILIKE :search
						OR p.email ILIKE :search)`,
					);
					replacements.search = `%${words[0]}%`;
					replacements.search_exact = words[0];
				} else {
					const wordConditions = words.map((w, i) => {
						const key = `sw${i}`;
						replacements[key] = `%${w}%`;
						return `(p.first_name ILIKE :${key} OR p.last_name ILIKE :${key}
							OR p.preferred_name ILIKE :${key} OR p.netid ILIKE :${key}
							OR p.email ILIKE :${key})`;
					});
					conditions.push(`(${wordConditions.join(" AND ")})`);
					replacements.search_exact = search;
				}
			}
			if (college) {
				conditions.push("p.college = :college");
				replacements.college = college;
			}
			if (year) {
				const y = parseInt(year, 10);
				if (!Number.isNaN(y)) {
					conditions.push("p.year = :year");
					replacements.year = y;
				}
			}
			if (school) {
				conditions.push("p.school = :school");
				replacements.school = school;
			}

			const whereClause = conditions.length > 0
				? `WHERE ${conditions.join(" AND ")}`
				: "";

			const [[countResult]] = await Promise.all([
				sequelize.query<{ count: string }>(
					`SELECT COUNT(*) as count FROM person p ${whereClause}`,
					{ type: QueryTypes.SELECT, replacements },
				),
			]);

			const orderClause = search
				? `ORDER BY
					CASE
						WHEN p.netid ILIKE :search_exact THEN 0
						WHEN p.email ILIKE :search_exact THEN 0
						WHEN LOWER(p.first_name || ' ' || p.last_name) = LOWER(:search_exact) THEN 0
						WHEN LOWER(p.last_name || ', ' || p.first_name) = LOWER(:search_exact) THEN 0
						WHEN p.first_name ILIKE :search_exact OR p.last_name ILIKE :search_exact THEN 1
						WHEN p.preferred_name ILIKE :search_exact THEN 1
						ELSE 2
					END,
					p.last_name, p.first_name`
				: "ORDER BY p.last_name, p.first_name";

			const students = await sequelize.query<Record<string, unknown>>(
				`SELECT p.*,
					up.linkedin_url, up.instagram_url, up.classes
				FROM person p
				LEFT JOIN user_profile up ON p.netid = up.netid
				${whereClause}
				${orderClause}
				LIMIT :limit OFFSET :offset`,
				{
					type: QueryTypes.SELECT,
					replacements: { ...replacements, limit: pageSize, offset },
				},
			);

			res.json({
				students,
				total: parseInt(countResult.count),
				page,
				pageSize,
			});
		} catch (e) {
			console.error("Database students error:", e);
			res.status(500).send(`Failed to load students: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#updateStudent = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();
			const id = parseInt(req.params.id as string);
			if (isNaN(id)) { res.status(400).send("Invalid id"); return; }

			const ALLOWED_FIELDS = [
				"netid", "upi", "email", "mailbox", "phone", "fax",
				"title", "first_name", "preferred_name", "middle_name", "last_name",
				"suffix", "pronouns", "phonetic_name", "name_recording",
				"address", "address_state", "address_country", "residence", "school", "school_code", "year", "curriculum",
				"college", "college_code", "leave", "visitor",
				"birthday", "birth_month", "birth_day",
				"major", "access_code", "organization", "organization_code",
				"unit_class", "unit_code", "unit", "postal_address",
				"office_building", "office_room", "cv", "profile", "website",
				"education", "publications",
			];

			const sets: string[] = [];
			const replacements: Record<string, string | number | boolean | null> = { id };

			for (const field of ALLOWED_FIELDS) {
				if (field in req.body) {
					const val = req.body[field];
					sets.push(`${field} = :${field}`);
					replacements[field] = (val === "" || val === undefined) ? null : val;
				}
			}

			if (sets.length === 0 && !("linkedin_url" in req.body) && !("instagram_url" in req.body) && !("classes" in req.body)) {
				res.status(400).send("No fields to update"); return;
			}

			if (sets.length > 0) {
				for (const key of DIRECTORY_FIELDS) {
					const value = replacements[key];
					if (value == null) continue;
					if (typeof value !== "string" || value.trim().length > PROFILE_TEXT_LIMIT || value.includes("\0")) {
						res.status(400).send("Invalid directory field"); return;
					}
					replacements[key] = value.trim() || null;
				}
				if (blankReviewNames(replacements).length) {
					res.status(400).send("First and last names cannot be blank."); return;
				}
				const sql = sequelize;
				const result = await sql.transaction(async transaction => {
					const [before] = await sql.query<DirectoryOverrides & { netid: string | null }>(
						"SELECT netid, first_name, last_name, address, address_state, address_country, major FROM person WHERE id = :id FOR UPDATE",
						{ type: QueryTypes.SELECT, replacements: { id }, transaction },
					);
					if (!before) return 404;
					// Older clients submit the entire student. Never pin unchanged roster fields.
					const edits: DirectoryOverrides = {};
					for (const key of DIRECTORY_FIELDS) {
						if (key in replacements && replacements[key] !== before[key]) edits[key] = replacements[key] as string | null;
					}
					if (edits.major && !ALLOWED_MAJORS.includes(edits.major)) return 400;
					const netid = "netid" in replacements ? replacements.netid as string | null : before.netid;
					const fields = await saveDirectoryOverrides(sql, transaction, netid, edits);
					if ("address" in edits) {
						const location = directoryLocation(edits.address, fields, before);
						for (const key of ["address_state", "address_country"] as const) {
							if (!(key in replacements)) sets.push(`${key} = :${key}`);
							replacements[key] = location[key];
						}
					}
					await sql.query(`UPDATE person SET ${sets.join(", ")} WHERE id = :id`,
						{ type: QueryTypes.UPDATE, replacements, transaction });
					return 200;
				});
				if (result !== 200) {
					res.status(result).send(result === 404 ? "Student not found" : "Choose an approved major."); return;
				}
			}

			const profileFields = ["linkedin_url", "instagram_url", "classes"] as const;
			const hasProfileUpdate = profileFields.some((f) => f in req.body);
			if (hasProfileUpdate) {
				const [person] = await sequelize.query<{ netid: string }>(
					"SELECT netid FROM person WHERE id = :id",
					{ type: QueryTypes.SELECT, replacements: { id } },
				);
				if (person?.netid) {

					let linkedinVal: string | null = null;
					let instagramVal: string | null = null;
					let classesVal: string[] | null = null;

					if ("linkedin_url" in req.body) {
						const v = req.body.linkedin_url;
						linkedinVal = (v && v !== "") ? String(v) : null;
					}
					if ("instagram_url" in req.body) {
						const v = req.body.instagram_url;
						instagramVal = (v && v !== "") ? String(v) : null;
					}
					if ("classes" in req.body) {
						const v = req.body.classes;
						if (Array.isArray(v) && v.length > 0) {
							classesVal = v.map((s: string) => String(s).trim()).filter(Boolean);
							if (classesVal.length === 0) classesVal = null;
						} else if (typeof v === "string" && v.trim()) {
							classesVal = v.split(",").map((s: string) => s.trim()).filter(Boolean);
							if (classesVal.length === 0) classesVal = null;
						}
					}

					const classesPg = classesVal
						? `{${classesVal.map((s) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, "\\\"")}"`).join(",")}}`
						: null;

					await sequelize.query(
						`INSERT INTO user_profile (netid, linkedin_url, instagram_url, classes, updated_at)
						VALUES (:netid, :linkedin_url, :instagram_url, :classes, NOW())
						ON CONFLICT (netid) DO UPDATE SET
							linkedin_url = :linkedin_url,
							instagram_url = :instagram_url,
							classes = :classes,
							updated_at = NOW()`,
						{ replacements: {
							netid: person.netid,
							linkedin_url: linkedinVal,
							instagram_url: instagramVal,
							classes: classesPg,
						} },
					);
				}
			}

			const [updated] = await sequelize.query<Record<string, unknown>>(
				`SELECT p.*,
					up.linkedin_url, up.instagram_url, up.classes
				FROM person p
				LEFT JOIN user_profile up ON p.netid = up.netid
				WHERE p.id = :id`,
				{ type: QueryTypes.SELECT, replacements: { id } },
			);

			res.json(updated ?? { id });
		} catch (e) {
			console.error("Update student error:", e);
			res.status(500).send(`Failed to update student: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#uploadStudentPhoto = async (req: Request, res: Response): Promise<void> => {
		if (!req.file) { res.status(400).send("No photo uploaded"); return; }

		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();
			const id = parseInt(req.params.id as string);
			if (isNaN(id)) { res.status(400).send("Invalid id"); return; }

			const [person] = await sequelize.query<{ image: string | null; netid: string | null }>(
				"SELECT image, netid FROM person WHERE id = :id",
				{ type: QueryTypes.SELECT, replacements: { id } },
			);
			if (!person) { res.status(404).send("Student not found"); return; }

			// Reuse the existing object name when it's a clean bucket object,
			// otherwise fall back to a deterministic per-student name.
			let filename = `${person.netid || id}.jpg`;
			if (person.image) {
				const candidate = bucketObjectFromUrl(person.image);
				if (candidate && !candidate.includes("..") && /^[\w./-]+\.(jpe?g|png|webp)$/i.test(candidate)) filename = candidate;
			}

			const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
			const file = bucket.file(filename);
			await file.save(req.file.buffer, { contentType: req.file.mimetype, metadata: { cacheControl: "no-store" } });

			const imageUrl = `https://storage.googleapis.com/${GCS_BUCKET_NAME}/${filename}`;
			await sequelize.query(
				"UPDATE person SET image = :image WHERE id = :id",
				{ type: QueryTypes.UPDATE, replacements: { image: imageUrl, id } },
			);

			res.json({ image: `${imageUrl}?v=${Date.now()}` });
		} catch (e) {
			console.error("Upload photo error:", e);
			res.status(500).send(`Failed to upload photo: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#downloadStudentPhoto = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();
			const id = parseInt(req.params.id as string);
			if (isNaN(id)) { res.status(400).send("Invalid id"); return; }

			const [person] = await sequelize.query<{ image: string | null; first_name: string; last_name: string }>(
				"SELECT image, first_name, last_name FROM person WHERE id = :id",
				{ type: QueryTypes.SELECT, replacements: { id } },
			);
			if (!person?.image) { res.status(404).send("No photo found"); return; }

			const filename = bucketObjectFromUrl(person.image);
			if (!filename) { res.status(400).send("Photo is not stored in the Yalies photo bucket"); return; }

			const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
			const file = bucket.file(filename);
			const [[buffer], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
			const extension = filename.split(".").pop()?.toLowerCase() || "jpg";

			res.set("Content-Type", metadata.contentType || "application/octet-stream");
			res.set("Content-Disposition", `attachment; filename="${person.first_name}_${person.last_name}.${extension}"`);
			res.send(buffer);
		} catch (e) {
			console.error("Download photo error:", e);
			res.status(500).send(`Failed to download photo: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#deleteStudent = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();
			const id = parseInt(req.params.id as string);
			if (isNaN(id)) { res.status(400).send("Invalid id"); return; }

			await sequelize.query(
				"DELETE FROM person WHERE id = :id",
				{ type: QueryTypes.DELETE, replacements: { id } },
			);

			res.json({ success: true });
		} catch (e) {
			console.error("Delete student error:", e);
			res.status(500).send(`Failed to delete student: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#computeLocations = async (_req: Request, res: Response): Promise<void> => {
		res.setHeader("Content-Type", "text/event-stream");
		res.setHeader("Cache-Control", "no-cache");
		res.setHeader("Connection", "keep-alive");
		res.flushHeaders();

		const send = (data: Record<string, unknown>) => {
			res.write(`data: ${JSON.stringify(data)}\n\n`);
		};

		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();

			// Ensure columns exist
			await sequelize.query(`
				ALTER TABLE person
				ADD COLUMN IF NOT EXISTS address_state VARCHAR(255),
				ADD COLUMN IF NOT EXISTS address_country VARCHAR(255);
			`);

			send({ type: "progress", message: "Fetching all addresses..." });

			const rows = await sequelize.query<DirectoryOverrides & { id: number; version: string; fields: DirectoryOverrides | null }>(
				`SELECT p.id, p.address, p.address_state, p.address_country, p.xmin::text AS version, o.fields FROM person p
				LEFT JOIN directory_override o ON o.netid = LOWER(TRIM(p.netid))`,
				{ type: QueryTypes.SELECT },
			);

			const total = rows.length;
			send({ type: "progress", message: `Processing ${total} records...`, total });

			let updated = 0;
			let withCountry = 0;
			let withState = 0;
			const countryCounts: Record<string, number> = {};

			// Process in batches of 500 for performance
			const BATCH_SIZE = 500;
			for (let i = 0; i < rows.length; i += BATCH_SIZE) {
				const batch = rows.slice(i, i + BATCH_SIZE);

				for (const row of batch) {
					const { address_state, address_country } = directoryLocation(row.address, row.fields ?? {}, row);
					// Skip a stale snapshot if an admin or import updated the person during this batch.
					const [, affected] = await sequelize.query(
						"UPDATE person SET address_state = :state, address_country = :country WHERE id = :id AND xmin::text = :version",
						{
							type: QueryTypes.UPDATE,
							replacements: {
								state: address_state,
								country: address_country,
								id: row.id, version: row.version,
							},
						},
					);

					if (!affected) continue;
					updated++;
					if (address_country) {
						withCountry++;
						countryCounts[address_country] = (countryCounts[address_country] || 0) + 1;
					}
					if (address_state) withState++;
				}

				send({
					type: "progress",
					message: `Processed ${Math.min(i + BATCH_SIZE, total)} / ${total}`,
					count: Math.min(i + BATCH_SIZE, total),
					total,
				});
			}

			// Build top locations summary
			const topLocations = Object.entries(countryCounts)
				.sort((a, b) => b[1] - a[1])
				.slice(0, 15)
				.map(([name, count]) => `${name}: ${count}`);

			send({
				type: "complete",
				message: `Done! Updated ${updated} records.`,
				stats: {
					total: updated,
					withCountry,
					withState,
					noLocation: updated - withCountry,
					topLocations,
				},
			});
		} catch (e) {
			console.error("Compute locations error:", e);
			send({ type: "error", message: `Failed: ${(e as Error).message}` });
		} finally {
			if (sequelize) await sequelize.close();
			res.end();
		}
	};

	#getChangeRequests = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		try {
			sequelize = this.#getSequelize();
			const status = (req.query.status as string) || "pending";
			const page = Math.max(1, parseInt(req.query.page as string) || 1);
			const pageSize = Math.min(100, Math.max(1, parseInt(req.query.pageSize as string) || 50));
			const offset = (page - 1) * pageSize;

			const [counts] = await sequelize.query<{ total: string; pending: string }>(
				`SELECT COUNT(*) FILTER (WHERE dcr.status = :status) AS total,
					COUNT(*) FILTER (WHERE dcr.status = 'pending') AS pending
				${reviewSource} WHERE dcr.status IN (:status, 'pending')`,
				{ type: QueryTypes.SELECT, replacements: { status, reviewKeys } },
			);

			const requests = await sequelize.query<DataChangeRequest>(
				`SELECT ${reviewColumns},
					p.first_name || ' ' || p.last_name as requester_name,
					p.image as current_image
				${reviewSource}
				LEFT JOIN person p ON dcr.requester_netid = p.netid
				WHERE dcr.status = :status
				ORDER BY dcr.created_at DESC, dcr.id DESC
				LIMIT :limit OFFSET :offset`,
				{ type: QueryTypes.SELECT, replacements: { status, reviewKeys, limit: pageSize, offset } },
			);

			res.json({ requests, total: Number(counts.total), pendingCount: Number(counts.pending), page, pageSize });
		} catch (e) {
			console.error("Change requests error:", e);
			res.status(500).send(`Failed to load change requests: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};

	#resolveChangeRequest = async (req: Request, res: Response): Promise<void> => {
		let sequelize: Sequelize | undefined;
		let transaction: Transaction | undefined;
		let pendingPhotoObject: string | null = null;
		let approvedPhotoObject: string | null = null;
		let priorApprovedPhotoObject: string | null = null;
		try {
			sequelize = this.#getSequelize();
			const id = parseInt(req.params.id as string);
			if (isNaN(id)) { res.status(400).send("Invalid id"); return; }

			const { status, admin_notes, modified_changes } = req.body;
			if (admin_notes != null && (typeof admin_notes !== "string" || admin_notes.length > 4000)) {
				res.status(400).json({ error: "Review notes must be text, up to 4000 characters" }); return;
			}
			if (status !== "approved" && status !== "denied") {
				res.status(400).send("Status must be 'approved' or 'denied'"); return;
			}

			transaction = await sequelize.transaction();

			// Recheck review eligibility under the lock, even for a direct request by ID.
			const [request] = await sequelize.query<DataChangeRequest>(
				`SELECT ${reviewColumns} ${reviewSource} WHERE dcr.id = :id FOR UPDATE OF dcr`,
				{ type: QueryTypes.SELECT, replacements: { id, reviewKeys }, transaction },
			);

			if (!request) {
				await transaction.rollback();
				transaction = undefined;
				res.status(404).send("Request not found");
				return;
			}
			if (request.status !== "pending") {
				await transaction.rollback();
				transaction = undefined;
				res.status(409).send("Request already resolved");
				return;
			}

			if (status === "approved") {
				// Modified approvals can be partial. Never apply omitted fields or accept
				// a replacement photo URL from the reviewer.
				const changes: Record<string, string | null> = {};
				if (modified_changes !== undefined) {
					if (!modified_changes || typeof modified_changes !== "object" || Array.isArray(modified_changes) ||
						!Object.keys(modified_changes).length) {
						await transaction.rollback();
						transaction = undefined;
						res.status(400).send("Expected text changes");
						return;
					}
					for (const [key, value] of Object.entries(modified_changes)) {
						if (!isReviewField(key) || !Object.hasOwn(request.requested_changes, key) || (value !== null &&
							(typeof value !== "string" || value.trim().length > PROFILE_TEXT_LIMIT || value.includes("\0")))) {
							await transaction.rollback();
							transaction = undefined;
							res.status(400).send("Invalid review field");
							return;
						}
						changes[key] = value?.trim() || null;
					}
				} else {
					Object.assign(changes, reviewText(request.requested_changes));
				}

				const invalidNames = blankReviewNames(changes);
				if (invalidNames.length) {
					await transaction.rollback();
					transaction = undefined;
					res.status(400).send(`${invalidNames[0].label} cannot be blank.`);
					return;
				}

				const requestedImage = request.requested_changes.image;
				if (typeof requestedImage === "string") {
					pendingPhotoObject = bucketObjectFromUrl(requestedImage);
					const expectedPrefix = `${PENDING_PHOTO_PREFIX}${request.target_netid}/`;
					if (!pendingPhotoObject?.startsWith(expectedPrefix)) {
						await transaction.rollback();
						transaction = undefined;
						res.status(400).send("Photo request does not reference a valid pending upload");
						return;
					}

					const [person] = await sequelize.query<{ image: string | null }>(
						"SELECT image FROM person WHERE netid = :target_netid",
						{ type: QueryTypes.SELECT, replacements: { target_netid: request.target_netid }, transaction },
					);
					if (!person) {
						await transaction.rollback();
						transaction = undefined;
						res.status(404).send("Target student not found");
						return;
					}

					const extension = pendingPhotoObject.split(".").pop()?.toLowerCase();
					if (!extension || !["jpg", "png", "webp"].includes(extension)) {
						await transaction.rollback();
						transaction = undefined;
						res.status(400).send("Pending photo has an unsupported file type");
						return;
					}

					const approvedObject = `${APPROVED_PHOTO_PREFIX}${request.target_netid}/${request.id}.${extension}`;
					approvedPhotoObject = approvedObject;
					const bucket = this.#gcs.bucket(GCS_BUCKET_NAME);
					await bucket.file(pendingPhotoObject).copy(bucket.file(approvedObject));
					changes.image = `${PUBLIC_BUCKET_PREFIX}${approvedObject}`;

					const currentObject = bucketObjectFromUrl(person.image);
					if (currentObject?.startsWith(`${APPROVED_PHOTO_PREFIX}${request.target_netid}/`)) {
						priorApprovedPhotoObject = currentObject;
					}
				} else {
					const people = await sequelize.query<DirectoryOverrides>(
						"SELECT address_state, address_country FROM person WHERE netid = :netid FOR UPDATE",
						{ type: QueryTypes.SELECT, replacements: { netid: request.target_netid }, transaction },
					);
					if (people.length !== 1) {
						await transaction.rollback();
						transaction = undefined;
						res.status(people.length ? 409 : 404).send("Could not identify one target student.");
						return;
					}
					const fields = await saveDirectoryOverrides(sequelize, transaction, request.target_netid, changes);
					if ("address" in changes) Object.assign(changes, directoryLocation(changes.address, fields, people[0]));
				}

				const sets = Object.keys(changes)
					.filter(field => isReviewField(field) || field === "image")
					.map(field => `${field} = :${field}`);
				await sequelize.query(
					`UPDATE person SET ${sets.join(", ")} WHERE netid = :target_netid`,
					{ type: QueryTypes.UPDATE, replacements: { ...changes, target_netid: request.target_netid }, transaction },
				);
			}

			// Update the request status (atomic with the person update above)
			await sequelize.query(
				`UPDATE data_change_request
				SET status = :status, admin_notes = :admin_notes,
					resolved_at = NOW(), resolved_by = :resolved_by
				WHERE id = :id AND status = 'pending'`,
				{
					type: QueryTypes.UPDATE,
					replacements: {
						id,
						status,
						admin_notes: admin_notes || null,
						resolved_by: req.netid || "admin",
					},
					transaction,
				},
			);

			if (status === "approved" && approvedPhotoObject) {
				const [approver] = await sequelize.query<{ first_name: string | null }>(
					"SELECT first_name FROM person WHERE lower(netid) = :netid LIMIT 1",
					{ replacements: { netid: req.netid }, type: QueryTypes.SELECT, transaction },
				);
				const label = approver?.first_name?.trim() || req.netid || "An admin";
				await sequelize.query(`INSERT INTO notification ("to", subject, message, color)
					VALUES (:to, :subject, :message, 'green')`, {
					replacements: { to: request.target_netid, subject: `${label} approved your new picture`, message: admin_notes?.trim() || "" },
					transaction,
				});
			}

			await transaction.commit();
			transaction = undefined;
			approvedPhotoObject = null;

			const requestedPhotoObject = bucketObjectFromUrl(request.requested_changes.image);
			if (requestedPhotoObject?.startsWith(PENDING_PHOTO_PREFIX)) {
				try {
					await this.#gcs.bucket(GCS_BUCKET_NAME).file(requestedPhotoObject).delete({ ignoreNotFound: true });
				} catch (cleanupError) {
					console.warn("Could not delete resolved pending profile photo:", cleanupError);
				}
			}
			if (priorApprovedPhotoObject) {
				try {
					await this.#gcs.bucket(GCS_BUCKET_NAME).file(priorApprovedPhotoObject).delete({ ignoreNotFound: true });
				} catch (cleanupError) {
					console.warn("Could not delete replaced profile photo:", cleanupError);
				}
			}

			const [updated] = await sequelize.query<DataChangeRequest>(
				`SELECT ${reviewColumns} ${reviewSource} WHERE dcr.id = :id`,
				{ type: QueryTypes.SELECT, replacements: { id, reviewKeys } },
			);

			res.json(updated);
		} catch (e) {
			if (transaction) {
				try { await transaction.rollback(); } catch { /* already committed or connection closed */ }
			}
			if (approvedPhotoObject) {
				try {
					await this.#gcs.bucket(GCS_BUCKET_NAME).file(approvedPhotoObject).delete({ ignoreNotFound: true });
				} catch { /* best-effort cleanup after a failed approval */ }
			}
			console.error("Resolve change request error:", e);
			res.status(500).send(`Failed to resolve change request: ${(e as Error).message}`);
		} finally {
			if (sequelize) await sequelize.close();
		}
	};
}
