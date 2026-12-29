import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";

// Development and unconfigured instances never persist plaintext. An ephemeral
// key also limits duplicate suppression to this worker until a shared key is set.
const ephemeral = randomBytes(32);

export function searchKeys(config = process.env.SEARCH_LOG_KEY) {
	if(config !== undefined && !/^[0-9a-f]{64}$/i.test(config)) {
		throw new Error("SEARCH_LOG_KEY must be 32 bytes encoded as hex");
	}
	const root = config ? Buffer.from(config, "hex") : ephemeral;
	const derive = (purpose: string) => Buffer.from(hkdfSync("sha256", root, "yalies-search-v1", purpose, 32));
	const encryption = derive("query");
	const deduplication = derive("request");
	return {
		seal(query: string, owner?: string) {
			const nonce = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", encryption, nonce);
			if(owner) cipher.setAAD(Buffer.from(owner));
			const data = Buffer.concat([nonce, cipher.update(query, "utf8"), cipher.final(), cipher.getAuthTag()]);
			return "v1:" + data.toString("base64");
		},
		openHistory(value: string, owner: string) {
			if(!owner || !value.startsWith("v1:")) return null;
			try {
				const bytes = Buffer.from(value.slice(3), "base64");
				const decipher = createDecipheriv("aes-256-gcm", encryption, bytes.subarray(0, 12));
				decipher.setAAD(Buffer.from(owner));
				decipher.setAuthTag(bytes.subarray(-16));
				return Buffer.concat([decipher.update(bytes.subarray(12, -16)), decipher.final()]).toString();
			} catch {
				return null;
			}
		},
		requestHash(key: string) {
			return "v1:" + createHmac("sha256", deduplication).update(key).digest("hex");
		},
	};
}
