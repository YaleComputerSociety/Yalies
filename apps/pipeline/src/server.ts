import { fileURLToPath } from "node:url";
import path from "node:path";
import { existsSync } from "node:fs";
import { configDotenv } from "dotenv";
configDotenv({ path: process.env.YALIES_PIPELINE_ENV_FILE || fileURLToPath(new URL("../../../.config/internal/.env.data-pipeline", import.meta.url)), override: true });

import express from "express";
import cors from "cors";
import session from "express-session";
import passport from "passport";
import ConnectSessionSequelize from "connect-session-sequelize";
import { Sequelize } from "sequelize";

import CookieRouter from "./routes/CookieRouter.js";
import ScrapeRouter from "./routes/ScrapeRouter.js";
import SyncRouter from "./routes/SyncRouter.js";
import DatabaseRouter from "./routes/DatabaseRouter.js";
import CasRouter from "./routes/CasRouter.js";
import DevLoginRouter from "./routes/DevLoginRouter.js";
import { messageRouter } from "./routes/MessageRouter.js";
import AdminRouter from "./routes/AdminRouter.js";
import { initializeAdminAccess } from "./helpers/adminAccess.js";
import requireAdmin from "./helpers/requireAdmin.js";
import devIdentity from "./helpers/devIdentity.js";
import { PIPELINE_ROUTES, NOTIFICATION_SCHEMA_SQL, DIRECTORY_OVERRIDE_SCHEMA_SQL } from "yalies-shared";

import SessionModel from "./models/SessionModel.js";
import AdminModel from "./models/AdminModel.js";

const REQUIRED_ENV = ["DATABASE_URL", "SESSION_SECRET", "DASHBOARD_URL"];
const missingEnv = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missingEnv.length > 0) {
	console.error(`FATAL: missing required env vars: ${missingEnv.join(", ")}. See ONBOARDING.md.`);
	process.exit(1);
}
if (process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "development") {
	throw new Error("AUTH_MODE=dev is only allowed in development");
}
const dashboardOrigin = new URL(process.env.DASHBOARD_URL!).origin;
if (process.env.NODE_ENV !== "development" && !dashboardOrigin.startsWith("https://")) {
	throw new Error("Production DASHBOARD_URL must use HTTPS");
}

const sequelize = new Sequelize(process.env.DATABASE_URL!, { logging: false });
SessionModel.initModel(sequelize);
AdminModel.initModel(sequelize);

if (process.env.AUTH_MODE !== "dev") {
	const { default: CAS } = await import("./helpers/cas.js");
	new CAS();
} else {

	passport.serializeUser((user: Express.User, done) => done(null, user));
	passport.deserializeUser((user: Express.User, done) => done(null, user as Express.User));
}

const SequelizeStore = ConnectSessionSequelize(session.Store);

const app = express();
const PORT = parseInt(process.env.PORT || "8080", 10);

app.set("trust proxy", 1);

// Restrict cross-origin credentialed requests to the known dashboard origin(s)
// rather than reflecting any origin (the API has full write access to prod data).
const allowedOrigins = [dashboardOrigin];
app.use(cors({
	credentials: true,
	origin: (origin, callback) => {
		// Allow same-origin / tools with no Origin header, and whitelisted origins.
		if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
		return callback(new Error(`Origin not allowed: ${origin}`));
	},
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use((req, res, next) => {
	if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
		const origin = req.get("Origin");
		if (origin && !allowedOrigins.includes(origin)) return res.status(403).json({ error: "Untrusted request origin" });
	}
	return next();
});
app.use((req, res, next) => {
	res.set("Cache-Control", "no-store");
	next();
});

app.use(session({
	name: "yalies.pipeline.sid",
	secret: process.env.SESSION_SECRET!,
	resave: false,
	saveUninitialized: false,
	cookie: {
		httpOnly: true,
		secure: process.env.NODE_ENV !== "development",
		sameSite: "lax",
		maxAge: 12 * 60 * 60 * 1000,
	},
	store: new SequelizeStore({
		db: sequelize,
		table: "SessionModel",
		checkExpirationInterval: 15 * 60 * 1000,
		extendDefaultFields: (defaults, session) => {
			return {
				data: defaults.data,
				expires: defaults.expires,
				netid: session.netid,
			};
		},
	}),
}));
app.use(passport.initialize());
app.use(passport.session());

if (process.env.AUTH_MODE === "dev") {
	if (process.env.NODE_ENV !== "development") {
		console.error("FATAL: AUTH_MODE=dev is not allowed outside of development. Set AUTH_MODE=cas for production.");
		process.exit(1);
	}
	console.log("[Auth] Using dev login bypass (AUTH_MODE=dev)");
	app.use(devIdentity(process.env.DEV_NETID));
	const devLoginRouter = new DevLoginRouter();
	app.use(PIPELINE_ROUTES.auth, devLoginRouter.getRouter());
} else {
	console.log("[Auth] Using Yale CAS login (AUTH_MODE=cas)");
	const casRouter = new CasRouter();
	app.use(PIPELINE_ROUTES.auth, casRouter.getRouter());
}

app.get("/health", (_req, res) => {
	res.json({ status: "ok" });
});

const cookieRouter = new CookieRouter();
const scrapeRouter = new ScrapeRouter();
const syncRouter = new SyncRouter();
const databaseRouter = new DatabaseRouter();
const adminRouter = new AdminRouter();

app.use(PIPELINE_ROUTES.messages, requireAdmin, messageRouter(sequelize));
app.use(PIPELINE_ROUTES.admins, requireAdmin, adminRouter.getRouter());
app.use(PIPELINE_ROUTES.cookie, requireAdmin, cookieRouter.getRouter());
app.use(PIPELINE_ROUTES.scrape, requireAdmin, scrapeRouter.getRouter());
app.use(PIPELINE_ROUTES.sync, requireAdmin, syncRouter.getRouter());
app.use(PIPELINE_ROUTES.database, requireAdmin, databaseRouter.getRouter());

// The production image hosts the exported dashboard beside its API. All data
// routes above require a current admin-table entry, including existing sessions.
if (process.env.DASHBOARD_STATIC_DIR) {
	const directory = path.resolve(process.env.DASHBOARD_STATIC_DIR);
	if (!existsSync(path.join(directory, "index.html"))) throw new Error("Dashboard export is missing");
	app.use(process.env.DASHBOARD_BASE_PATH || "/", express.static(directory, { extensions: ["html"] }));
}

// Global error handler — always return JSON, never leak stack traces to clients.
app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
	console.error("[unhandled error]", err);
	if (res.headersSent) return next(err);
	res.status(500).json({ error: "Internal server error" });
});

async function initDb() {
	try {
		await sequelize.authenticate();
		console.log("Connected to the database");

		await initializeAdminAccess(sequelize);
		await sequelize.query(NOTIFICATION_SCHEMA_SQL);
		await sequelize.query(DIRECTORY_OVERRIDE_SCHEMA_SQL);
		await sequelize.query(`
			CREATE TABLE IF NOT EXISTS session (
				sid VARCHAR(255) PRIMARY KEY,
				netid VARCHAR(255),
				expires TIMESTAMP,
				data TEXT
			);
		`);

	} catch (error) {
		console.error("Database initialization error:", error);
		throw error;
	}
}

process.on("unhandledRejection", (reason) => {
	console.error("[unhandledRejection]", reason);
});

const start = async () => {
	await initDb();
	app.listen(PORT, () => {
		console.log(`Yalies scraper API server listening on port ${PORT}`);
	});
};
start().catch(() => process.exit(1));
