import { QueryTypes, Sequelize } from "sequelize";
import { Person, YaleMojiAvatar, YALE_COLLEGE, type YaleMojiPortrait } from "yalies-shared";

function isAssetUrl(value: unknown): value is string {
	if(typeof value !== "string") return false;
	try {
		const url = new URL(value);
		return url.protocol === "https:" && !url.username && !url.password;
	} catch {
		return false;
	}
}

function getApiOrigin(): URL {
	const origin = new URL(process.env.YALEMOJI_API_URL || "https://www.yalemoji.com");
	const local = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
	if(origin.username || origin.password
		|| (origin.protocol !== "https:" && !(origin.protocol === "http:" && local && process.env.NODE_ENV === "development"))) {
		throw new Error("Invalid Yalemoji API URL");
	}
	return origin;
}

function parseAvatar(value: unknown): YaleMojiAvatar | undefined {
	if(!value || typeof value !== "object") return undefined;
	const avatar = value as Partial<YaleMojiAvatar>;
	if(typeof avatar.version !== "number" || !Number.isSafeInteger(avatar.version) || avatar.version < 1
		|| !isAssetUrl(avatar.png_url) || !isAssetUrl(avatar.svg_url) || !isAssetUrl(avatar.background_url)) return undefined;
	return {
		version: avatar.version,
		png_url: avatar.png_url,
		svg_url: avatar.svg_url,
		background_url: avatar.background_url,
	};
}

// Only the backend sends the app key. Browsers receive public, opaque asset URLs.
// null means Yalemoji confirmed no avatar; undefined means the lookup was unavailable.
export async function getYaleMojiAvatar(netid: string): Promise<YaleMojiAvatar | null | undefined> {
	const key = process.env.YALEMOJI_API_KEY;
	if(!key || !/^[a-z][a-z0-9]*$/i.test(netid)) return undefined;
	try {
		const response = await fetch(new URL(`/api/v1/users/${encodeURIComponent(netid.toLowerCase())}`, getApiOrigin()), {
			headers: { Authorization: `Bearer ${key}` },
			signal: AbortSignal.timeout(3000),
			redirect: "error",
		});
		if(response.status === 404) return null;
		if(!response.ok) throw new Error(`Yalemoji status ${response.status}`);
		const { avatar } = await response.json() as { avatar?: unknown };
		const parsed = parseAvatar(avatar);
		if(!parsed) throw new Error("Invalid Yalemoji avatar response");
		return parsed;
	} catch {
		// An optional avatar service must not prevent profile/login from working.
		console.warn("[Yalemoji] Avatar lookup unavailable; using profile initials.");
		return undefined;
	}
}

export async function getYaleMojiAvatars(netids: string[], withoutHair?: Set<string>): Promise<Map<string, YaleMojiAvatar | null>> {
	const avatars = new Map<string, YaleMojiAvatar | null>();
	const key = process.env.YALEMOJI_API_KEY;
	const normalized = [...new Set(netids.map(netid => netid.trim().toLowerCase()))]
		.filter(netid => /^[a-z][a-z0-9]*$/.test(netid));
	if(!key || !normalized.length) return avatars;
	try {
		const origin = getApiOrigin();
		// The lookup API accepts at most 100 identities per request.
		for(let offset = 0; offset < normalized.length; offset += 100) {
			const batch = normalized.slice(offset, offset + 100);
			const response = await fetch(new URL("/api/v1/lookup", origin), {
				method: "POST",
				headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
				body: JSON.stringify({ netids: batch, include_hair: withoutHair ? true : undefined }),
				signal: AbortSignal.timeout(3000),
				redirect: "error",
			});
			if(!response.ok) throw new Error(`Yalemoji status ${response.status}`);
			const { users, has_hair } = await response.json() as { users?: Record<string, unknown>; has_hair?: Record<string, unknown> };
			if(!users || typeof users !== "object" || Array.isArray(users)) throw new Error("Invalid Yalemoji lookup response");
			for(const netid of batch) {
				if(!Object.hasOwn(users, netid)) continue;
				const avatar = users[netid] === null ? null : parseAvatar(users[netid]);
				if(avatar !== undefined) avatars.set(netid, avatar);
				if(avatar && has_hair?.[netid] === false) withoutHair?.add(netid);
			}
		}
	} catch {
		console.warn("[Yalemoji] Batch lookup unavailable; using default avatars.");
	}
	return avatars;
}

export async function withYaleMojiAvatars(people: Person[], sql: Sequelize): Promise<Person[]> {
	const netids = people.flatMap(person => person.netid ? [person.netid.trim().toLowerCase()] : []);
	const rows = netids.length ? await sql.query<{ netid: string; avatar: YaleMojiAvatar | null; background_url: string }>(`
		SELECT saved.netid,
			CASE WHEN profile.show_yalemoji IS NOT FALSE THEN saved.avatar END AS avatar,
			saved.avatar->>'background_url' AS background_url
		FROM yalemoji_avatar AS saved
		LEFT JOIN user_profile AS profile ON profile.netid = saved.netid
		WHERE saved.netid = ANY(CAST($netids AS text[]))
	`, { bind: { netids }, type: QueryTypes.SELECT }) : [];
	const avatars = new Map(rows.map(row => [row.netid, row]));
	return people.map(person => {
		const entry = person.netid ? avatars.get(person.netid.trim().toLowerCase()) : undefined;
		const avatar = person.user_profile?.show_yalemoji !== false ? entry?.avatar ?? null : null;
		return {
			...person,
			yalemoji: avatar,
			...(!avatar && entry?.background_url && { yalemoji_background_url: entry.background_url }),
		};
	});
}

const SYNC_INTERVAL_MS = 2 * 60 * 60 * 1000;

// Join the bulk sync snapshot to current visibility choices at read time.
export function getYaleMojiPortraits(sql: Sequelize) {
	return sql.query<YaleMojiPortrait>(`
		SELECT src, label FROM (
			SELECT DISTINCT ON (a.netid) a.avatar->>'png_url' AS src,
				upper(left(coalesce(nullif(trim(p.preferred_name), ''), trim(p.first_name)), 1)
					|| left(trim(p.last_name), 1)) || ' ’' || right(p.year::text, 2) AS label
			FROM yalemoji_avatar a
			JOIN person p ON lower(trim(p.netid)) = a.netid
			LEFT JOIN user_profile u ON u.netid = a.netid
			WHERE u.show_yalemoji IS NOT FALSE AND p.school = $school
				AND p.year IS NOT NULL AND trim(p.first_name) <> '' AND trim(p.last_name) <> ''
				AND a.avatar->>'png_url' LIKE 'https://%'
			ORDER BY a.netid, p.id
		) visible ORDER BY random() LIMIT 96
	`, { bind: { school: YALE_COLLEGE }, type: QueryTypes.SELECT });
}

export const YALEMOJI_SYNC_SETUP_SQL = `
	CREATE TABLE IF NOT EXISTS yalemoji_avatar (
		netid TEXT PRIMARY KEY,
		avatar JSONB NOT NULL
	);
	CREATE TABLE IF NOT EXISTS yalemoji_sync (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		last_attempt TIMESTAMPTZ
	);
	ALTER TABLE yalemoji_sync ADD COLUMN IF NOT EXISTS school TEXT;
	INSERT INTO yalemoji_sync (id) VALUES (1) ON CONFLICT DO NOTHING;
`;

// Privacy is read from the current profile. The synced avatar itself stays internal.
const visibilityTier = `COALESCE((
	SELECT CASE WHEN profile.show_yalemoji IS FALSE THEN 1 ELSE 0 END
	FROM yalemoji_avatar AS avatar
	LEFT JOIN user_profile AS profile ON profile.netid = avatar.netid
	WHERE avatar.netid = lower(btrim("DirectoryPerson"."netid"))
), 2)`;

export const YALEMOJI_SEARCH_RANK = Sequelize.literal(visibilityTier);
// Two positions per visibility tier: a photo URL first, then a missing photo.
export const CARD_SEARCH_RANK = Sequelize.literal(`${visibilityTier} * 2
	+ CASE WHEN NULLIF(btrim("DirectoryPerson"."image"), '') IS NULL THEN 1 ELSE 0 END`);

export function startYaleMojiSync(sql: Sequelize) {
	if(!process.env.YALEMOJI_API_KEY) return;
	let running = false;
	const tick = async () => {
		if(running) return;
		running = true;
		try {
			const synced = await sql.transaction(async transaction => {
				const [state] = await sql.query<{ id: number }>(`
					SELECT id FROM yalemoji_sync WHERE id = 1
					AND (school IS DISTINCT FROM $school OR last_attempt IS NULL OR last_attempt <= now() - INTERVAL '2 hours')
					FOR UPDATE SKIP LOCKED
				`, { bind: { school: YALE_COLLEGE }, type: QueryTypes.SELECT, transaction });
				if(!state) return;
				await sql.query("UPDATE yalemoji_sync SET school = $school, last_attempt = now() WHERE id = 1",
					{ bind: { school: YALE_COLLEGE }, transaction });
				const rows = await sql.query<{ netid: string }>(`
					SELECT DISTINCT lower(btrim(netid)) AS netid FROM person
					WHERE school = $school AND lower(btrim(netid)) ~ '^[a-z][a-z0-9]*$' ORDER BY netid
				`, { bind: { school: YALE_COLLEGE }, type: QueryTypes.SELECT, transaction });
				const withoutHair = new Set<string>();
				const avatars = await getYaleMojiAvatars(rows.map(row => row.netid), withoutHair);
				if(avatars.size !== rows.length) {
					console.warn("[Yalemoji] Incomplete directory sync. Retaining the previous snapshot.");
					return;
				}
				const snapshot = [...avatars].flatMap(([netid, avatar]) => avatar ? [{ netid, avatar }] : []);
				await sql.query("DELETE FROM yalemoji_avatar", { transaction });
				await sql.query(`
					INSERT INTO yalemoji_avatar (netid, avatar)
					SELECT netid, avatar FROM jsonb_to_recordset(CAST($snapshot AS jsonb)) AS item(netid text, avatar jsonb)
				`, { bind: { snapshot: JSON.stringify(snapshot) }, transaction });
				// Missing profiles default to visible. Never undo an existing opt-out.
				if(withoutHair.size) await sql.query(`
					INSERT INTO user_profile (netid, show_yalemoji)
					SELECT unnest(CAST($netids AS text[])), FALSE
					ON CONFLICT (netid) DO UPDATE SET show_yalemoji = FALSE
					WHERE user_profile.show_yalemoji IS NOT FALSE
				`, { bind: { netids: [...withoutHair] }, transaction });
				return { people: rows.length, avatars: snapshot.length };
			});
			if(synced) console.log(`[Yalemoji] Synced ${synced.avatars} avatars across ${synced.people} ${YALE_COLLEGE} directory accounts.`);
		} catch(error) {
			console.error("[Yalemoji] Directory sync failed.", error);
		} finally {
			running = false;
		}
	};
	void tick();
	// Check the shared clock so a replacement instance can take over a due sync.
	setInterval(() => void tick(), SYNC_INTERVAL_MS / 120).unref();
}
