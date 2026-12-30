import { createHash, randomBytes } from "node:crypto";

export const random = () => randomBytes(32).toString("base64url");
export const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
export const opaque = (s: unknown): s is string => typeof s === "string" && /^[\w-]{43}$/.test(s);

export function configuration(env = process.env) {
	if(env.TETHER_ENABLED !== "true") return;
	const dev = env.NODE_ENV === "development";
	const { TETHER_PUBLIC_URL: origin, TETHER_CALLBACK_URL: callback, FRONTEND_URL: frontend,
		YALIES_TETHER_CLIENT_SECRET: secret } = env;
	const valid = (value: string, production: string) => dev
		? /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(value) && new URL(value).origin === value
		: value === production;
	if(!valid(origin, "https://tether.yalies.io") || !valid(frontend, "https://yalies.io")
		|| callback !== origin + "/auth/yalies/callback" || !/^\S{32,}$/.test(secret || "")
		|| (!dev && (env.AUTH_MODE !== "cas" || !env.SESSION_SECRET || env.SESSION_SECRET.length < 32)) || secret === env.SESSION_SECRET) {
		throw new Error("Invalid Tether identity configuration");
	}
	return { dev, origin, callback, secret, frontend };
}

export type Config = NonNullable<ReturnType<typeof configuration>>;
