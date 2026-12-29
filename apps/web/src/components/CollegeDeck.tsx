"use client";

import { useEffect, useState } from "react";
import { API, type Person, YALE_COLLEGE } from "yalies-shared";
import { getProfile } from "@/hooks/useProfileCache";
import { API_URL } from "@/consts";
import PeopleGrid from "./PeopleGrid";

export default function CollegeDeck({ netid, seed }: { netid: string; seed: number }) {
	const [group, setGroup] = useState<{ college: string; people: Person[] }>();
	useEffect(() => {
		const controller = new AbortController();
		async function load() {
			const profile = await getProfile();
			const college = profile?.person?.college;
			if(!college || profile?.profile.netid !== netid || controller.signal.aborted) return;
			const response = await fetch(`${API_URL}${API.people}`, {
				method: "POST", credentials: "include", signal: controller.signal,
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ filters: { school: YALE_COLLEGE, college: [college] },
					page: 0, page_size: 16, random_seed: seed, yalemoji_browse: true }),
			});
			if(!response.ok) return;
			const rows: Person[] = await response.json();
			if(!controller.signal.aborted) setGroup({ college, people: rows.filter(p => p.netid !== netid) });
		}
		void load().catch(() => { /* Optional section. The main directory stays usable. */ });
		return () => controller.abort();
	}, [netid, seed]);

	return group?.people.length ? <PeopleGrid people={group.people} layout="deck"
		sectionTitle={`People in ${group.college}`} hasReachedEnd loadMoreFunction={() => {}} /> : null;
}
