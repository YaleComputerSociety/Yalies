import { QueryTypes, Sequelize } from "sequelize";

// Reads the tokens Yalies already collects instead of calling Tether, which limits
// all of Yalies to 120 requests a minute. Undefined means the answer is not known.
export async function isTetherConnected(db: Sequelize, netid: string, env = process.env): Promise<boolean | undefined> {
	if(env.TETHER_ENABLED !== "true" || !env.TETHER_API_KEY || env.PREVIEW_READ_ONLY === "true") return undefined;
	try {
		const rows = await db.query("SELECT 1 FROM tether_token WHERE netid=$1", { bind: [netid], type: QueryTypes.SELECT });
		return rows.length > 0;
	} catch {
		console.warn("Tether connection lookup unavailable");
		return undefined;
	}
}

// Keeps the first time someone chose Not Now.
export async function declineTether(db: Sequelize, netid: string) {
	await db.query(`INSERT INTO user_profile (netid, tether_declined_at) VALUES ($1, now())
		ON CONFLICT (netid) DO UPDATE SET tether_declined_at = COALESCE(user_profile.tether_declined_at, excluded.tether_declined_at)`,
	{ bind: [netid] });
}
