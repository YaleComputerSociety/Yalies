import { timingSafeEqual } from "node:crypto";
import express, { Request, Response } from "express";
import passport from "passport";
import { QueryTypes, Sequelize } from "sequelize";
import { NETID_REGEX } from "yalies-shared";
import { asyncRoute } from "../loadControl.js";
import type { RequestUser } from "../types.js";
import { Config, hash, opaque, random } from "./config.js";

type Pending = { state: string; challenge: string };
const invalid = (res: Response) => res.status(400).json({ error: "invalid_request" });

export function identity(db: Sequelize, config: Config, session: express.RequestHandler[]) {
	const router = express.Router({ strict: true, caseSensitive: true });
	const { callback, dev, secret } = config;

	async function finish(res: Response, { state, challenge }: Pending, netid?: string) {
		const target = new URL(callback);
		if(netid && NETID_REGEX.test(netid)) {
			const code = random();
			await db.query("INSERT INTO tether_code(hash,netid,client,callback,challenge) VALUES ($1,$2,'tether',$3,$4)",
				{ bind: [hash(code), netid, callback, challenge] });
			target.searchParams.set("code", code);
		} else target.searchParams.set("error", "access_denied");
		target.searchParams.set("state", state);
		return res.redirect(target.href);
	}

	router.get("/authorize", ...session, asyncRoute(async (req, res) => {
		const { state, code_challenge: challenge } = req.query;
		if(Object.keys(req.query).length !== 5 || req.query.client_id !== "tether" || req.query.redirect_uri !== callback
			|| req.query.code_challenge_method !== "S256" || !opaque(challenge)
			|| Buffer.from(challenge, "base64url").toString("base64url") !== challenge
			|| typeof state !== "string" || !/^[\w.~-]{22,256}$/.test(state)) return invalid(res);
		if(req.isAuthenticated()) return finish(res, { state, challenge }, (req.user as RequestUser).netId?.toLowerCase());

		// Separate path and HttpOnly proof per tab. Neither depends on Passport's rotating session ID.
		const id = random();
		const proof = random();
		const path = "/v3/tether/login/" + id;
		await db.query("INSERT INTO tether_login(id,browser_hash,state,challenge,callback) VALUES ($1,$2,$3,$4,$5)",
			{ bind: [id, hash(proof), state, challenge, callback] });
		res.cookie("tether_login", proof, { path, httpOnly: true, secure: !dev, sameSite: "lax", maxAge: 600000 });
		res.redirect(path);
	}));

	router.get("/login/:id", ...session, asyncRoute(async (req, res, next) => {
		const { id } = req.params;
		const proof = /(?:^|;\s*)tether_login=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || "")?.[1];
		const { ticket } = req.query;
		if(!opaque(id) || !proof || req.originalUrl.split("?")[0] !== "/v3/tether/login/" + id
			|| Object.keys(req.query).some(k => k !== "ticket")
			|| (ticket !== undefined && (typeof ticket !== "string" || !/^[\w.-]{1,512}$/.test(ticket)))) return invalid(res);
		const local = dev && process.env.AUTH_MODE === "dev";
		const consume = local || ticket || req.isAuthenticated();
		const where = "FROM tether_login WHERE id=$1 AND browser_hash=$2 AND callback=$3 AND expires>now()";
		const [pending] = await db.query<Pending>(consume ? "DELETE " + where + " RETURNING state,challenge" : "SELECT state,challenge " + where,
			{ type: QueryTypes.SELECT, bind: [id, hash(proof), callback] });
		if(!pending) return invalid(res);
		if(consume) res.clearCookie("tether_login", { path: "/v3/tether/login/" + id });
		const current = req.isAuthenticated() ? (req.user as RequestUser).netId?.toLowerCase() : undefined;
		if(current && !ticket) return finish(res, pending, current);

		// Capture the consumed transaction before logIn regenerates the session.
		const complete = async (owner?: string) => {
			try { await finish(res, pending, owner); } catch(error) { next(error); }
		};
		const login = (err: Error | null, user: RequestUser) => {
			const netid = user?.netId?.toLowerCase();
			if(err || !netid || !NETID_REGEX.test(netid)) return complete();
			// Another tab may have signed in while this ticket was in flight.
			if(current) return complete(current === netid ? current : undefined);
			req.logIn(user, error => {
				if(error) return next(error);
				req.session.netid = netid;
				req.session.save(error => error ? next(error) : void complete(netid));
			});
		};
		if(local) return login(null, { netId: process.env.DEV_NETID });
		if(!dev && (req.get("host") !== "api.yalies.io" || (req.get("x-forwarded-host") || "api.yalies.io") !== "api.yalies.io"
			|| (req.get("x-forwarded-proto") || "https") !== "https")) return invalid(res);
		passport.authenticate("cas", login)(req, res, next);
	}));

	router.post("/exchange", express.json({ limit: "2kb", inflate: false }), asyncRoute(async (req: Request, res) => {
		if(!timingSafeEqual(Buffer.from(hash(req.headers.authorization || "")), Buffer.from(hash("Bearer " + secret)))) {
			return res.status(401).json({ error: "invalid_client" });
		}
		const { code, code_verifier: verifier, client_id: client, redirect_uri: uri } = req.body || {};
		if(!req.is("application/json") || Object.keys(req.body).length !== 4 || client !== "tether" || uri !== callback
			|| !opaque(code) || typeof verifier !== "string" || !/^[\w.~-]{43,128}$/.test(verifier)) return invalid(res);
		const [row] = await db.query<{ netid: string }>(
			"DELETE FROM tether_code WHERE hash=$1 AND client=$2 AND callback=$3 AND challenge=$4 AND expires>now() RETURNING netid",
			{ bind: [hash(code), client, uri, hash(verifier)], type: QueryTypes.SELECT });
		if(!row) return invalid(res);
		res.json({ netId: row.netid });
	}));
	return router;
}
