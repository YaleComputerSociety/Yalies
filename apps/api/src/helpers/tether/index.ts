import express, { ErrorRequestHandler, RequestHandler } from "express";
import cors from "cors";
import { Sequelize } from "sequelize";
import { limitConcurrentRequests } from "../loadControl.js";
import { configuration } from "./config.js";
import type { TetherReader } from "./client.js";
import { consumer } from "./consumer.js";
import { identity } from "./identity.js";
import { provider } from "./provider.js";
import { createReader } from "./reader.js";

export function mountTether(app: express.Express, db: Sequelize, session: RequestHandler[], reader?: TetherReader) {
	const paths = ["/v3/tether", "/api/tether"];
	const config = configuration();
	const counts = new Map<string, number>();
	let minute = 0;
	// Before the limits, so the site can read a 429 instead of seeing a failed connection.
	if(config && process.env.PREVIEW_READ_ONLY !== "true") {
		app.use(["/v3/tether/status", "/v3/tether/friends"], (req, res, next) => {
			if(req.headers.origin && req.headers.origin !== config.frontend) return res.sendStatus(403);
			next();
		}, cors({ origin: config.frontend, credentials: true }));
	}
	app.use(paths, (req, res, next) => {
		res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" });
		if(!config || process.env.PREVIEW_READ_ONLY === "true" || req.method === "HEAD") return res.sendStatus(404);
		if(!config.dev && !req.secure) return res.sendStatus(400);
		const now = Math.floor(Date.now() / 60000);
		if(now !== minute) { counts.clear(); minute = now; }
		const bucket = req.ip + ":" + req.path.split("/")[1].slice(0, 32);
		const count = (counts.get(bucket) || 0) + 1;
		if(count > 120 || counts.size >= 20000) return res.set("Retry-After", "60").sendStatus(429);
		counts.set(bucket, count);
		next();
	}, limitConcurrentRequests(12));

	if(config && process.env.PREVIEW_READ_ONLY !== "true") {
		app.use("/api/tether", provider());
		app.use("/v3/tether", identity(db, config, session));
		if(!reader && process.env.TETHER_API_KEY) {
			const live = createReader(db, config.origin, process.env.TETHER_API_KEY);
			reader = live;
			setInterval(() => live.sync(25).catch(error => console.warn("Tether sync failed:", error.message)), 30000).unref();
		}
		app.use("/v3/tether", consumer(session, reader));
		const cleanup = async () => {
			try {
				for(const table of ["tether_login", "tether_code"]) {
					await db.query("DELETE FROM " + table + " WHERE expires <= now()");
				}
			} catch { console.warn("Tether cleanup unavailable"); }
		};
		setInterval(cleanup, 300000).unref();
	}
	// Stop here before the admin proxy, legacy credentialed CORS and error logger.
	app.use(paths, (_req, res) => res.sendStatus(404));
	const redact: ErrorRequestHandler = (error, _req, res, _next) => {
		if(res.headersSent) return _next(new Error("Tether request failed"));
		const invalid = error.status >= 400 && error.status < 500;
		res.status(invalid ? 400 : 503).json({ error: invalid ? "invalid_request" : "unavailable" });
	};
	app.use(paths, redact);
}
