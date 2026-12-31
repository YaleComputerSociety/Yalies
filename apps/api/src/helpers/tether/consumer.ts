import express from "express";
import { NETID_REGEX } from "yalies-shared";
import CAS from "../cas.js";
import { asyncRoute } from "../loadControl.js";
import PeopleRouter from "../routes/peopleRouter.js";
import type { ReadResult, TetherReader } from "./client.js";

// Also usable by trusted background jobs without an Express session.
export async function friendsFor(reader: TetherReader | undefined, owner: string): Promise<ReadResult<string[]>> {
	if(!reader || !NETID_REGEX.test(owner)) return { status: "unavailable" };
	try {
		const result = await reader.friends(owner);
		if(result.status !== "available") return { status: result.status };
		const { friends } = result.data;
		if(!Array.isArray(friends) || friends.some(f => typeof f?.netId !== "string"
			|| (f.name !== null && typeof f.name !== "string"))) return { status: "unavailable" };
		// Never reconstruct names withheld by CourseTable via directory matching.
		const ids = friends.flatMap(f => f.name?.trim() && NETID_REGEX.test(f.netId) ? [f.netId] : []);
		return { status: "available", data: [...new Set(ids)] };
	} catch {
		return { status: "unavailable" };
	}
}

export function consumer(session: express.RequestHandler[], reader?: TetherReader) {
	const router = express.Router({ strict: true, caseSensitive: true });
	const people = new PeopleRouter();
	const authenticated = [...session, CAS.requireAuthenticationSessionOnly];
	router.get("/status", ...authenticated, asyncRoute(async (req: express.Request, res) => {
		if(!reader?.status) return res.status(503).json({ error: "unavailable" });
		const { participating, friends } = await reader.status(req.netid);
		res.json({ participating, friends });
	}));
	router.post("/friends", ...authenticated, express.json({ limit: "16kb" }), asyncRoute(async (req: express.Request, res) => {
		if(!req.is("application/json")) return res.sendStatus(400);
		const result = await friendsFor(reader, req.netid);
		if(result.status === "limited") return res.set("Retry-After", "60").status(429).json({ error: "limited" });
		if(result.status !== "available") {
			return res.status(result.status === "unavailable" ? 503 : 403).json({ error: result.status });
		}
		if(!result.data.length) return res.json([]);
		await people.getPeople(req, res, false, result.data);
	}));
	return router;
}
