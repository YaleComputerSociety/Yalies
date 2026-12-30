import { createPublicKey } from "node:crypto";
import express from "express";
import { jwtVerify } from "jose";
import { NETID_REGEX } from "yalies-shared";
import { asyncRoute } from "../loadControl.js";
import { DirectoryPerson } from "../models/PersonModel.js";

const fields = {
	profile: ["first_name", "last_name"],
	academic: ["year", "major"],
	college: ["college"],
};

export function provider(publicKey = process.env.TETHER_PUBLIC_KEY, registrations = process.env.TETHER_PROVIDER_GRANTS) {
	const router = express.Router({ strict: true, caseSensitive: true });
	if(!publicKey || !registrations) return router;
	const key = createPublicKey({ key: Buffer.from(publicKey, "base64"), format: "der", type: "spki" });
	if(key.asymmetricKeyType !== "ed25519") throw new Error("Invalid Tether public key");
	const allowed = new Set(registrations.split(",").map(pair => pair.trim()));
	for(const [endpoint, attributes] of Object.entries(fields)) {
		if(![...allowed].some(pair => pair.endsWith(":" + endpoint))) continue;
		const path = "/api/tether/" + endpoint;
		// These registrations have no query parameters. Reject even redundant encodings.
		router.get("/" + endpoint, asyncRoute(async (req, res, next) => {
			if(req.method !== "GET" || req.originalUrl !== path || !req.headers.authorization?.startsWith("Bearer ")) return res.sendStatus(401);
			try {
				const { payload } = await jwtVerify(req.headers.authorization.slice(7), key, {
					algorithms: ["EdDSA"], issuer: "tether", audience: "yalies", typ: "JWT",
					requiredClaims: ["iat", "exp", "sub"], maxTokenAge: 60,
				});
				if(payload.aud !== "yalies" || payload.path !== path || typeof payload.app !== "string"
					|| !/^[a-z0-9_-]+$/.test(payload.app) || !allowed.has(payload.app + ":" + endpoint)
					|| typeof payload.sub !== "string" || !NETID_REGEX.test(payload.sub)
					|| payload.exp > payload.iat + 60) return res.sendStatus(401);
				res.locals.subject = payload.sub;
			} catch {
				return res.sendStatus(401);
			}
			next();
		}), asyncRoute(async (_req, res) => {
			const person = await DirectoryPerson.findOne({ where: { netid: res.locals.subject }, attributes, raw: true });
			if(!person) return res.sendStatus(404);
			res.json(Object.fromEntries(attributes.flatMap(field => {
				const value = person[field as keyof DirectoryPerson];
				return value == null ? [] : [[field, value]];
			})));
		}));
	}
	return router;
}
