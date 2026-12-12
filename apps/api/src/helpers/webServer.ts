import { limitConcurrentRequests, positiveIntegerEnv } from "./loadControl.js";
import express, { Express } from "express";
import compression from "compression";
import { notificationRouter } from "./routes/notificationRouter.js";
import PingPongRouter from "./routes/pingPongRouter.js";
import PeopleRouter from "./routes/peopleRouter.js";
import CasRouter from "./routes/casRouter.js";
import CAS from "./cas.js";
import DevLoginRouter from "./routes/devLoginRouter.js";
import passport from "passport";
import session from "express-session";
import cors from "cors";
import FiltersRouter from "./routes/filtersRouter.js";
import DB from "./db.js";
import ConnectSessionSequelize from "connect-session-sequelize";
import APIKeyRouter from "./routes/apiKeyRouter.js";
import UserProfileRouter from "./routes/userProfileRouter.js";
import ProfileLikeRouter from "./routes/profileLikeRouter.js";
import SavedRouter from "./routes/savedRouter.js";
import SavedListRouter from "./routes/savedListRouter.js";
import { API_ROUTES } from "yalies-shared";
import { isFacecheckEnabled, setFacecheckEnabled } from "./facecheck.js";

import { isOidcPath, isOidcProtocolPath, mountOidc } from "./oidc/provider.js";
import { createAdminProxy } from "./adminProxy.js";

const SequelizeStore = ConnectSessionSequelize(session.Store);

export default class WebServer {
	#app: Express;
	#db: DB;

	constructor(db: DB) {
		this.#db = db;
		this.initializeExpress();
		mountOidc(this.#app, this.#db.getSql());
		this.initializeSubRouters();
		this.serve();
	}

	initializeExpress = () => {
		this.#app = express();
		this.#app.set("trust proxy", 1);
		if (process.env.ADMIN_SERVICE_URL) this.#app.use(createAdminProxy(process.env.ADMIN_SERVICE_URL));
		this.#app.use(compression());
		const legacyCors = cors({ credentials: true, origin: true, exposedHeaders: ["X-Yalies-Hidden-Birthdays"] });
		this.#app.use((req, res, next) => isOidcPath(req.path) ? next() : legacyCors(req, res, next));
		this.#app.get(API_ROUTES.ping, (_req, res) => res.status(200).send("pong"));
		this.#app.use(limitConcurrentRequests(positiveIntegerEnv("MAX_IN_FLIGHT_REQUESTS", 20)));
		const json = express.json();
		const form = express.urlencoded({ extended: true });
		this.#app.use((req, res, next) => isOidcProtocolPath(req.path) ? next() : json(req, res, next));
		this.#app.use((req, res, next) => isOidcPath(req.path) ? next() : form(req, res, next));
		if (process.env.PREVIEW_READ_ONLY === "true") {
			this.#app.use((req, res, next) => {
				const isSearch = req.method === "POST" && req.path.replace(/\/$/, "") === API_ROUTES.people;
				if (["GET", "HEAD", "OPTIONS"].includes(req.method) || isSearch) return next();
				return res.status(403).json({ error: "This development preview is read-only." });
			});
		}
		this.#app.use((req, res, next) => {

			res.set("Cache-Control", "no-store");
			next();
		});

		this.#app.use(session({
			secret: process.env.SESSION_SECRET,
			resave: false,
			saveUninitialized: false,
			cookie: { 
				httpOnly: true,

				secure: process.env.NODE_ENV !== "development",

				sameSite: process.env.NODE_ENV !== "development" ? "none" : false,

				maxAge: 34560000 * 1000,
			},
			store: this.createSessionStore(),
		}));
		this.#app.use(passport.initialize());
		this.#app.use(passport.session());
	};

	createSessionStore = () => {
		const store = new SequelizeStore({
			db: this.#db.getSql(),
			table: "session",
			modelKey: "SessionModel",
			checkExpirationInterval: 15 * 60 * 1000,
			extendDefaultFields: (defaults, session) => {
				return {
					data: defaults.data,
					expires: defaults.expires,
					netid: session.netid,
				};
			},
		});
		return store;
	};

	initializeSubRouters = () => {
		// Read the allow-list after the development env file has been loaded.
		const adminNetids = (process.env.ADMIN_NETIDS || "").split(",").map((s) => s.trim()).filter(Boolean);
		if (adminNetids.length === 0) {
			console.warn("[admin] ADMIN_NETIDS is empty — /v3/admin/* routes will reject everyone. Set ADMIN_NETIDS=netid1,netid2 in the backend env.");
		}
		const requireAdmin = (req: express.Request, res: express.Response, next: express.NextFunction) => {
			if (req.netid && adminNetids.includes(req.netid)) return next();
			return res.status(403).json({ error: "Admin access required" });
		};

		this.#app.use("/v3/notifications", CAS.requireAuthenticationSessionOnly, notificationRouter(this.#db.getSql()));

		const pingPongRouter = new PingPongRouter();
		this.#app.use(API_ROUTES.ping, pingPongRouter.getRouter());

		const peopleRouter = new PeopleRouter();
		this.#app.use(API_ROUTES.people, peopleRouter.getRouter());
		this.#app.use("/v2/people", peopleRouter.getRouter());

		if(process.env.AUTH_MODE === "dev") {
			console.log("[Auth] Using dev login bypass (AUTH_MODE=dev)");
			const devLoginRouter = new DevLoginRouter();
			this.#app.use(API_ROUTES.login, devLoginRouter.getRouter());
		} else {
			console.log("[Auth] Using Yale CAS login (AUTH_MODE=cas)");
			const casRouter = new CasRouter();
			this.#app.use(API_ROUTES.login, casRouter.getRouter());
		}

		const filtersRouter = new FiltersRouter();
		const filtersCacheMiddleware = (req: express.Request, res: express.Response, next: express.NextFunction) => {
			res.set("Cache-Control", "public, max-age=300");
			next();
		};
		this.#app.use(API_ROUTES.filters, filtersCacheMiddleware, filtersRouter.getRouter());
		this.#app.use("/v2/filters", filtersCacheMiddleware, filtersRouter.getRouter());

		const apiKeyRouter = new APIKeyRouter();
		this.#app.use(API_ROUTES.apiKeys, apiKeyRouter.getRouter());

		const userProfileRouter = new UserProfileRouter();
		this.#app.use(API_ROUTES.profile, userProfileRouter.getRouter());

		const profileLikeRouter = new ProfileLikeRouter();
		this.#app.use(API_ROUTES.likes, profileLikeRouter.getRouter());

		const savedRouter = new SavedRouter();
		this.#app.use(API_ROUTES.saved, savedRouter.getRouter());

		const savedListRouter = new SavedListRouter();
		this.#app.use(API_ROUTES.savedLists, savedListRouter.getRouter());

		this.#app.get(`${API_ROUTES.admin}/facecheck`, CAS.requireAuthenticationSessionOnly, requireAdmin, (_req, res) => {
			res.json({ enabled: isFacecheckEnabled() });
		});
		this.#app.put(`${API_ROUTES.admin}/facecheck`, CAS.requireAuthenticationSessionOnly, requireAdmin, (req, res) => {
			const { enabled } = req.body;
			if (typeof enabled !== "boolean") {
				return res.status(400).json({ error: "enabled must be a boolean" });
			}
			setFacecheckEnabled(enabled);
			res.json({ enabled: isFacecheckEnabled() });
		});

		this.#app.get("/", (req, res) => {
			res.status(200).send(
				"<html><body><pre>" +
				"__   __    _ _             _       <br />" +
				"\\ \\ / /_ _| (_) ___  ___  (_) ___  <br />" +
				" \\ V / _` | | |/ _ \\/ __| | |/ _ \\ <br />" +
				"  | | (_| | | |  __/\\__ \\_| | (_) |<br />" +
				"  |_|\\__,_|_|_|\\___||___(_)_|\\___/ <br />" +
				"								    <br />" +
				"</pre></body></html>",
			);
		});

		// Catch-all JSON error handler (must be registered last). Ensures clients
		// that expect JSON never receive Express's default HTML error page.
		this.#app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
			console.error("[unhandled error]", err);
			if(res.headersSent) return next(err);
			res.status(500).json({ error: "Internal server error" });
		});
	};

	serve = () => {
		this.#app.listen(Number(process.env.PORT), process.env.HOST || "0.0.0.0", () => {
			console.log(`App running on port ${process.env.PORT}`);
		});
	};
}
