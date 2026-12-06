import type { RequestHandler } from "express";

export function positiveIntegerEnv(name: string, fallback: number): number {
	const value = Number(process.env[name] ?? fallback);
	if(!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
	return value;
}

// Bound work before session reads and route queries enter the database pool.
export function limitConcurrentRequests(max: number): RequestHandler {
	let active = 0;
	return (_req, res, next) => {
		if(active >= max) {
			res.set("Retry-After", "2");
			res.set("Cache-Control", "no-store");
			res.status(503).json({ error: "Server busy. Please try again shortly." });
			return;
		}
		active++;
		let released = false;
		const release = () => {
			if(released) return;
			released = true;
			active--;
		};
		res.once("finish", release);
		res.once("close", release);
		next();
	};
}

// Express 4 does not forward rejected route promises automatically.
export function asyncRoute(handler: RequestHandler): RequestHandler {
	return async (req, res, next) => {
		try { await handler(req, res, next); } catch(error) { next(error); }
	};
}

export function singleFlightCache<T>(loader: () => Promise<T>, ttl: number): () => Promise<T> {
	let cached: { value: T; expires: number } | undefined;
	let pending: Promise<T> | undefined;
	return () => {
		if(cached && Date.now() < cached.expires) return Promise.resolve(cached.value);
		if(!pending) {
			pending = (async () => {
				// Defer execution until pending has been assigned, including synchronous failures.
				await Promise.resolve();
				try {
					const value = await loader();
					cached = { value, expires: Date.now() + ttl };
					return value;
				} finally { pending = undefined; }
			})();
		}
		return pending;
	};
}
