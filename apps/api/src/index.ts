import { fileURLToPath } from "node:url";
import {configDotenv} from "dotenv";
import path from "path";
import WebServer from "./helpers/webServer.js";
import CAS from "./helpers/cas.js";
import DB from "./helpers/db.js";
import { startYaleMojiSync } from "./helpers/yalemojiAvatar.js";

if (process.env.NODE_ENV === "development") {
	const configDir = fileURLToPath(new URL("../../../.config/external", import.meta.url));
	configDotenv({ path: process.env.YALIES_API_ENV_FILE || path.join(configDir, ".env.backend.development"), override: true });
}

if(process.env.NODE_ENV === "development") console.log("******\nRunning in development mode.\n******\n\n");

new CAS();
const db = new DB();
try {
	await db.initializeDb();
	new WebServer(db);
	startYaleMojiSync(db.getSql());
} catch {
	await db.getSql().close();
	process.exitCode = 1;
}
