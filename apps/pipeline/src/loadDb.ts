import { Sequelize, QueryTypes } from "sequelize";
import { createHash } from "crypto";
import { decode } from "html-entities";
import { EnrichedStudent, DbRow } from "./types.js";
import { parseLocation } from "./parseLocation.js";
import { YALE_COLLEGE, YALE_COLLEGE_CODE } from "yalies-shared";
import { findStudentsWithInvalidMajor, normalizeAllowedMajor } from "./allowedMajors.js";

const MONTH_MAP: Record<string, number> = {
	"Jan": 1, "Feb": 2, "Mar": 3, "Apr": 4, "May": 5, "Jun": 6,
	"Jul": 7, "Aug": 8, "Sep": 9, "Oct": 10, "Nov": 11, "Dec": 12,
};

function parseBirthday(bday?: string): { month?: number; day?: number } {
	if (!bday) return {};
	const match = bday.match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})$/);
	if (match) {
		return { month: MONTH_MAP[match[1]], day: parseInt(match[2]) };
	}
	return {};
}

function parseYear(yearStr?: string, yearDir?: number): number | undefined {
	if (yearDir) return yearDir;
	if (yearStr) {
		const match = yearStr.match(/^'(\d{2})$/);
		if (match) return 2000 + parseInt(match[1]);
	}
	return undefined;
}

function cleanStr(value?: string | number | null): string | undefined {
	if (value === null || value === undefined) return undefined;
	const str = decode(String(value).trim());
	return str.length > 0 ? str : undefined;
}

export function toDbRow(student: EnrichedStudent): DbRow {
	const major = normalizeAllowedMajor(student.major);
	if (findStudentsWithInvalidMajor([student]).length > 0) {
		throw new Error(`Refusing unapproved major: ${student.major}`);
	}
	const { month: birthMonth, day: birthDay } = parseBirthday(student.birthday);
	const year = parseYear(student.year, student.year_directory);
	const upi = student.upi;
	const photoId = student.photo_id;

	let image: string | undefined;
	if (photoId && photoId !== "0") {
		image = `https://storage.googleapis.com/yalies-photos/${photoId}.jpg`;
	}

	let address = student.student_address || student.address || "";
	if (address) {
		address = address.replace(/ \| /g, "\n");
	}

	const cleanedAddress = cleanStr(address);
	const { address_state, address_country } = parseLocation(cleanedAddress);

	return {
		id: upi || 0,
		netid: cleanStr(student.netid)?.toLowerCase(),
		upi,
		email: cleanStr(student.email),
		mailbox: cleanStr(student.mailbox),
		phone: cleanStr(student.phone_directory || student.phone),
		first_name: cleanStr(student.first_name_directory || student.first_name) || "",
		preferred_name: cleanStr(student.preferred_name),
		middle_name: cleanStr(student.middle_name),
		last_name: cleanStr(student.last_name) || "",
		suffix: cleanStr(student.suffix),
		pronouns: cleanStr(student.pronouns),
		school: cleanStr(student.school) || YALE_COLLEGE,
		school_code: cleanStr(student.school_code) || YALE_COLLEGE_CODE,
		year,
		curriculum: cleanStr(student.curriculum),
		college: cleanStr(student.college_directory || student.college),
		college_code: cleanStr(student.college_code),
		image,
		birth_month: birthMonth,
		birth_day: birthDay,
		major,
		address: cleanedAddress,
		address_state: address_state ?? undefined,
		address_country: address_country ?? undefined,
		organization: cleanStr(student.organization),
		organization_code: cleanStr(student.organization_code),
		unit: cleanStr(student.unit),
		postal_address: cleanStr(student.postal_address),
	};
}

export async function loadToDatabase(
	students: EnrichedStudent[],
	databaseUrl: string,
	options: {
		dryRun?: boolean;
		force?: boolean;
		confirmationToken?: string;
		requireConfirmation?: boolean;
		targetLabel?: "development" | "production";
	} = {},
): Promise<{ planToken: string; existingCount: number; backupTable?: string }> {
	const dryRun = options.dryRun ?? true;
	const force = options.force ?? false;
	const requireConfirmation = options.requireConfirmation ?? true;
	const invalidMajors = findStudentsWithInvalidMajor(students);
	if (invalidMajors.length > 0) {
		const examples = invalidMajors
			.slice(0, 5)
			.map((student) => `${student.full_name} (${student.major})`)
			.join(", ");
		throw new Error(
			`Refusing to load ${invalidMajors.length} students with a major outside the approved allowlist: ${examples}`,
		);
	}
	console.log(`Loading ${students.length} students into database...`);

	const sequelize = new Sequelize(databaseUrl, { logging: false });
	const ycReplacements = { yc: YALE_COLLEGE, ycCode: YALE_COLLEGE_CODE };

	try {
		await sequelize.authenticate();
		console.log("Connected to database");

		// Pre-check
		const [existingResult] = await sequelize.query<{ count: string }>(
			"SELECT COUNT(*) as count FROM person WHERE school = :yc OR school_code = :ycCode",
			{ type: QueryTypes.SELECT, replacements: ycReplacements },
		);
		const existingCount = parseInt(existingResult.count);
		console.log(`Existing ${YALE_COLLEGE} rows: ${existingCount}`);

		const existingProfilePhotos = await sequelize.query<{ netid: string; image: string }>(
			"SELECT netid, image FROM person " +
			"WHERE netid IS NOT NULL AND image LIKE :profilePhotoPrefix",
			{
				type: QueryTypes.SELECT,
				replacements: {
					profilePhotoPrefix: "https://storage.googleapis.com/yalies-photos/profile-photos/%",
				},
			},
		);
		const profilePhotoByNetid = new Map(
			existingProfilePhotos.map(({ netid, image }) => [netid.toLowerCase(), image]),
		);
		const buildDbRow = (student: EnrichedStudent): DbRow => {
			const row = toDbRow(student);
			const approvedProfilePhoto = row.netid ? profilePhotoByNetid.get(row.netid) : undefined;
			if (approvedProfilePhoto) row.image = approvedProfilePhoto;
			return row;
		};
		if (profilePhotoByNetid.size > 0) {
			console.log(`Preserving ${profilePhotoByNetid.size} approved profile photo overrides`);
		}

		const [targetResult] = await sequelize.query<{
			database_name: string;
			database_user: string;
			database_host: string;
		}>(
			"SELECT current_database() AS database_name, current_user AS database_user, " +
			"COALESCE(inet_server_addr()::text, 'local') AS database_host",
			{ type: QueryTypes.SELECT },
		);
		const targetDescription = `${targetResult.database_user}@${targetResult.database_host}/${targetResult.database_name}`;
		console.log(`Database target: ${targetDescription}`);
		if (options.targetLabel) console.log(`Operator target label: ${options.targetLabel}`);

		const planToken = `APPLY-${createHash("sha256")
			.update(JSON.stringify({
				targetDescription,
				existingCount,
				students: students.map(buildDbRow),
			}))
			.digest("hex")
			.slice(0, 12)
			.toUpperCase()}`;

		if (dryRun) {
			console.log(`DRY RUN: Would delete ${existingCount} rows and insert ~${students.length}`);
			console.log(`Plan token: ${planToken}`);
			console.log(`To apply this exact plan, re-run with --apply --target <development|production> --confirm ${planToken}`);
			return { planToken, existingCount };
		}

		if (requireConfirmation && options.confirmationToken !== planToken) {
			throw new Error(
				`Confirmation token missing or stale. Run the load without --apply first, then pass --confirm ${planToken}`,
			);
		}

		// Safety guard: refuse to replace a healthy roster with a much smaller
		// one (e.g. a partial scrape from an expired cookie) unless forced.
		// Runs after the dry-run return so a preview is never blocked.
		if (!force && existingCount > 0 && students.length < existingCount * 0.8) {
			throw new Error(
				`Refusing to sync: new set (${students.length}) is under 80% of existing ` +
				`${YALE_COLLEGE} rows (${existingCount}). Re-run with --force to override.`,
			);
		}

		const transaction = await sequelize.transaction();
		let backupTable: string | undefined;

		try {
			// Serialize replacement with directory writes; ordinary reads can continue.
			await sequelize.query("LOCK TABLE person IN SHARE ROW EXCLUSIVE MODE", { transaction });
			// Older databases may have no profile table or no recorded major choices yet.
			const [schema] = await sequelize.query<{ available: boolean }>(
				`SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('user_profile')
				 AND attname = 'selected_major' AND NOT attisdropped) AS available`,
				{ type: QueryTypes.SELECT, transaction },
			);
			const choices = schema.available ? await sequelize.query<{ netid: string; selected_major: string }>(
				"SELECT netid, selected_major FROM user_profile WHERE selected_major IS NOT NULL",
				{ type: QueryTypes.SELECT, transaction },
			) : [];
			const selectedMajors = new Map(choices.map(choice => [choice.netid, choice.selected_major]));

			// Step 1: preserve the exact replaced roster in Postgres. The backup is
			// committed atomically with the replacement and remains available if a
			// post-load validation reveals a problem.
			const timestamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
			backupTable = `person_backup_yc_${timestamp}_${planToken.slice(-6).toLowerCase()}`;
			await sequelize.query(
				`CREATE TABLE "${backupTable}" AS ` +
				"SELECT * FROM person WHERE school = :yc OR school_code = :ycCode",
				{ transaction, replacements: ycReplacements },
			);
			console.log(`Created database backup table: ${backupTable}`);

			// Step 2: Delete existing rows
			await sequelize.query(
				"DELETE FROM person WHERE school = :yc OR school_code = :ycCode",
				{ transaction, replacements: ycReplacements },
			);
			console.log(`Deleted existing ${YALE_COLLEGE} rows`);

			// Step 3: Insert new students
			let inserted = 0;
			const seenIds = new Set<number>();
			const idConflicts: string[] = [];

			for (const student of students) {
				const row = buildDbRow(student);
				if (row.netid) row.major = selectedMajors.get(row.netid) ?? row.major;

				// Generate stable ID for students without UPI
				if (!row.id) {
					const nameKey = `${YALE_COLLEGE_CODE}_${row.first_name}_${row.last_name}_${row.year || ""}_${row.college || ""}`;
					row.id = Math.abs(hashCode(nameKey)) % (2 ** 31 - 1);
				}

				// Handle duplicate IDs
				if (seenIds.has(row.id)) {
					const baseId = row.id;
					let counter = 1;
					while (seenIds.has(row.id)) {
						row.id = (baseId + counter) % (2 ** 31 - 1);
						counter++;
					}
					idConflicts.push(`${row.first_name} ${row.last_name}`);
				}
				seenIds.add(row.id);

				// Build insert query with only non-null values
				const entries = Object.entries(row).filter(([, v]) => v !== undefined && v !== null);
				const columns = entries.map(([k]) => k).join(", ");
				const placeholders = entries.map(([k]) => `:${k}`).join(", ");
				const replacements = Object.fromEntries(entries);

				await sequelize.query(
					`INSERT INTO person (${columns}) VALUES (${placeholders})`,
					{ replacements, transaction },
				);
				inserted++;
			}

			await transaction.commit();

			console.log(`Inserted ${inserted} students`);
			if (idConflicts.length > 0) {
				console.log(`Resolved ${idConflicts.length} ID conflicts: ${idConflicts.slice(0, 5).join(", ")}...`);
			}

			// Step 4: Verify
			const [totalResult] = await sequelize.query<{ count: string }>(
				"SELECT COUNT(*) as count FROM person",
				{ type: QueryTypes.SELECT },
			);
			const [ycResult] = await sequelize.query<{ count: string }>(
				"SELECT COUNT(*) as count FROM person WHERE school = :yc",
				{ type: QueryTypes.SELECT, replacements: ycReplacements },
			);
			const [netidResult] = await sequelize.query<{ count: string }>(
				"SELECT COUNT(*) as count FROM person WHERE school = :yc AND netid IS NOT NULL",
				{ type: QueryTypes.SELECT, replacements: ycReplacements },
			);

			console.log("\nDatabase summary:");
			console.log(`  Total rows: ${totalResult.count}`);
			console.log(`  ${YALE_COLLEGE} rows: ${ycResult.count}`);
			console.log(`  ${YALE_COLLEGE} with netid: ${netidResult.count}`);
			console.log(`  Non-${YALE_COLLEGE} rows: ${parseInt(totalResult.count) - parseInt(ycResult.count)}`);
			console.log(`  Recovery table: ${backupTable}`);
			return { planToken, existingCount, backupTable };
		} catch (e) {
			await transaction.rollback();
			throw e;
		}
	} finally {
		await sequelize.close();
	}
}

function hashCode(str: string): number {
	let hash = 0;
	for (let i = 0; i < str.length; i++) {
		const char = str.charCodeAt(i);
		hash = ((hash << 5) - hash) + char;
		hash |= 0; // Convert to 32-bit integer
	}
	return hash;
}
