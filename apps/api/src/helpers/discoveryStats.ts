import { QueryTypes, type Sequelize } from "sequelize";
import { VALID_COLLEGES, YALE_COLLEGE, YALE_COLLEGE_CODE, type DiscoveryStats } from "yalies-shared";

type Searcher = { appearances: number; year: number | null; college: string | null };

const campusDate = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "numeric", year: "numeric" });

export function summarizeDiscovery(searchers: Searcher[], now = new Date()): DiscoveryStats {
	const total = searchers.reduce((sum, row) => sum + row.appearances, 0);
	const stats: DiscoveryStats = { searches_this_week: total, unique_searchers: searchers.length };
	if(searchers.length <= 4) return stats;

	// The graduating class remains current through May in New Haven.
	const [month, year] = campusDate.format(now).split("/").map(Number);
	const senior = month > 5 ? year + 1 : year;
	const counts = [0, 0, 0, 0];
	let eligible = 0;
	const colleges = new Map<string, number>();
	for(const row of searchers) {
		if(row.year !== null && row.year >= senior && row.year <= senior + 3) {
			counts[row.year - senior]++;
			eligible++;
		}
		if(row.college) colleges.set(row.college, (colleges.get(row.college) ?? 0) + row.appearances);
	}
	stats.by_class_year = counts.map((count, index) => ({
		year: senior + index,
		percentage: eligible ? Math.round(100 * count / eligible) : 0,
	}));
	let highest = 0;
	for(const name of VALID_COLLEGES) {
		const appearances = colleges.get(name) ?? 0;
		if(appearances > highest) {
			highest = appearances;
			stats.top_college = { name, percentage: Math.round(100 * appearances / total) };
		}
	}
	return stats;
}

export async function getDiscoveryStats(db: Sequelize, netid: string): Promise<DiscoveryStats> {
	// Keep one row per searcher even when directory records are missing or duplicated.
	const searchers = await db.query<Searcher>(`
		WITH searchers AS (
			SELECT LOWER(netid) AS searcher, COUNT(*)::int AS appearances
			FROM recents
			WHERE results @> ARRAY[CAST($netid AS TEXT)]
			AND timestamp >= NOW() - INTERVAL '7 days'
			AND LOWER(netid) <> LOWER(CAST($netid AS TEXT))
			GROUP BY LOWER(netid)
		)
		SELECT DISTINCT ON (s.searcher) s.appearances, p.college,
			CASE WHEN p.school = $school OR p.school_code = $code THEN p.year END AS year
		FROM searchers s
		LEFT JOIN person p ON LOWER(p.netid) = s.searcher
		ORDER BY s.searcher, p.id
	`, { bind: { netid, school: YALE_COLLEGE, code: YALE_COLLEGE_CODE }, type: QueryTypes.SELECT });
	return summarizeDiscovery(searchers);
}
