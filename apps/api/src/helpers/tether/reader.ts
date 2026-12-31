import { createHmac } from "node:crypto";
import { QueryTypes, Sequelize } from "sequelize";
import { NETID_REGEX } from "yalies-shared";
import { searchKeys } from "../searchPrivacy.js";
import type { ReadResult, TetherReader } from "./client.js";
import { random } from "./config.js";

type Saved = { delivery: number; token: string };
type Delivery = { id: number; code: string };

class TetherError extends Error {
	constructor(readonly status: number, readonly code: string) { super(`Tether returned ${status} ${code}`); }
}

// Collects one token per approving student from Tether's delivery stream.
export function createReader(db: Sequelize, origin: string, apiKey: string): TetherReader & { sync(gap: number): Promise<boolean> } {
	// Tokens only work with the API key, so a replaced key can safely make them unreadable.
	const vault = searchKeys(createHmac("sha256", apiKey).update("yalies-tether-tokens").digest("hex"));

	async function call<T>(method: "GET" | "POST", path: string, token?: string, body?: object): Promise<T> {
		const res = await fetch(origin + path, {
			method, redirect: "error", signal: AbortSignal.timeout(15000), body: body && JSON.stringify(body),
			headers: { authorization: "Bearer " + apiKey, "content-type": "application/json", ...(token && { "tether-user-token": token }) },
		});
		const data = await res.json().catch(() => null) as { error?: unknown } | null;
		if(!res.ok) throw new TetherError(res.status, String(data?.error ?? "UNKNOWN"));
		return data as T;
	}
	async function saved(owner: string): Promise<Saved | undefined> {
		const [row] = await db.query<{ delivery: string; token: string }>("SELECT delivery,token FROM tether_token WHERE netid=$1",
			{ bind: [owner], type: QueryTypes.SELECT });
		const token = row && vault.openHistory(row.token, owner);
		// An unreadable token is reported as invalid and replaced like any other.
		return row && { delivery: Number(row.delivery), token: token ?? "" };
	}

	// Redeeming replaces a student's token, so only the lease holder may redeem and store.
	async function exclusive(gap: number, work: (lease: string, cursor: number) => Promise<void>) {
		const lease = random();
		const [row] = await db.query<{ cursor: string }>(
			"UPDATE tether_sync SET lease=$1,lease_until=now()+interval '60 seconds',checked=now() "
			+ "WHERE lease_until<=now() AND checked<=now()-$2*interval '1 second' RETURNING cursor",
			{ bind: [lease, gap], type: QueryTypes.SELECT });
		if(!row) return false;
		let pause = 0;
		try {
			await work(lease, Number(row.cursor));
		} catch(error) {
			if(error instanceof TetherError && error.status === 429) pause = 60;
			throw error;
		} finally {
			await db.query("UPDATE tether_sync SET lease=NULL,lease_until=now()+$2*interval '1 second' WHERE lease=$1", { bind: [lease, pause] });
		}
		return true;
	}
	// Collection stops for a minute after a 429, so a missing token says nothing about the student's choice.
	async function paused() {
		const rows = await db.query("SELECT 1 FROM tether_sync WHERE lease IS NULL AND lease_until>now()", { type: QueryTypes.SELECT });
		return rows.length > 0;
	}
	async function page(after: number) {
		const result = await call<{ codes: Delivery[]; next: number }>("POST", "/connections", undefined, { after });
		if(!Array.isArray(result?.codes) || !Number.isSafeInteger(result.next) || result.next < after) throw new Error("Invalid Tether delivery page");
		return result;
	}
	async function collect(lease: string, { id, code }: Delivery) {
		const renewed = await db.query("UPDATE tether_sync SET lease_until=now()+interval '60 seconds' WHERE lease=$1 AND lease_until>now() RETURNING id",
			{ bind: [lease], type: QueryTypes.SELECT });
		if(!renewed.length) throw new Error("Tether lease expired");
		const { netId, token } = await call<{ netId: string; token: string }>("POST", "/token", undefined, { code });
		if(typeof netId !== "string" || !NETID_REGEX.test(netId) || typeof token !== "string" || !token) throw new Error("Invalid Tether token");
		await db.query("INSERT INTO tether_token(netid,delivery,token) VALUES ($1,$2,$3) "
			+ "ON CONFLICT (netid) DO UPDATE SET delivery=excluded.delivery,token=excluded.token", { bind: [netId, id, vault.seal(token, netId)] });
	}

	// One page of up to 20 students per call leaves most of the shared rate limit for searches.
	const sync = (gap: number) => exclusive(gap, async (lease, cursor) => {
		const { codes, next } = await page(cursor);
		for(const delivery of codes) await collect(lease, delivery);
		// Advance only after the whole page is stored. A failed page is collected again.
		await db.query("UPDATE tether_sync SET cursor=$2 WHERE lease=$1", { bind: [lease, next] });
	});

	async function connect(owner: string) {
		// Someone else may have just checked. Wait briefly so a student returning from Tether is not missed.
		if(!await sync(3) && !await paused()) {
			await new Promise(resolve => setTimeout(resolve, 3200));
			await sync(3);
		}
		const row = await saved(owner);
		if(!row && await paused()) throw new TetherError(429, "PAUSED");
		return row;
	}
	async function replace(owner: string, old: Saved) {
		const current = await saved(owner);
		if(current && (current.delivery !== old.delivery || current.token !== old.token)) return current;
		let found = false;
		const ran = await exclusive(0, async lease => {
			const delivery = (await page(old.delivery - 1)).codes.find(d => d.id === old.delivery);
			if(delivery) {
				await collect(lease, delivery);
				found = true;
			} else await db.query("DELETE FROM tether_token WHERE netid=$1 AND delivery=$2", { bind: [owner, old.delivery] });
		});
		if(!ran) throw await paused() ? new TetherError(429, "PAUSED") : new Error("Tether token refresh is busy");
		// A student who reconnected has a newer delivery.
		if(!found) await sync(0);
		return saved(owner);
	}

	async function attempt<T>(owner: string, method: "GET" | "POST", path: string): Promise<ReadResult<T>> {
		let row = await saved(owner) ?? await connect(owner);
		if(!row) return { status: "disabled" };
		for(let retried = false; ; retried = true) {
			try {
				return { status: "available", data: await call<T>(method, path, row.token) };
			} catch(error) {
				if(!(error instanceof TetherError)) throw error;
				if(error.status === 403) return { status: "disabled" };
				if(error.code !== "INVALID_USER_TOKEN") throw error;
				if(retried) return { status: "revoked" };
				row = await replace(owner, row);
				if(!row) return { status: "revoked" };
			}
		}
	}
	async function read<T>(owner: string, method: "GET" | "POST", path: string): Promise<ReadResult<T>> {
		try {
			return await attempt<T>(owner, method, path);
		} catch(error) {
			if(error instanceof TetherError && error.status === 429) return { status: "limited" };
			throw error;
		}
	}

	return {
		sync,
		friends: owner => read(owner, "GET", "/v1/coursetable/friends"),
		worksheet: (owner, season) => read(owner, "GET", "/v1/coursetable/worksheet?" + new URLSearchParams({ season })),
		wishlist: owner => read(owner, "GET", "/v1/coursetable/wishlist"),
		async status(owner) {
			const result = await read<{ scopes: string[] }>(owner, "POST", "/connection");
			if(result.status !== "available") return { participating: false, friends: result.status };
			return { participating: true, friends: result.data.scopes.includes("coursetable/friends") ? "available" : "disabled" };
		},
	};
}
