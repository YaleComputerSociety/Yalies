import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

export async function GET(request: Request) {
	if(process.env.NODE_ENV !== "development" || !["localhost", "127.0.0.1"].includes(new URL(request.url).hostname)) {
		return new Response(null, { status: 404 });
	}
	const cookie = request.headers.get("cookie");
	if(!cookie) return new Response(null, { status: 401 });
	const session = await fetch("http://127.0.0.1:1337/v3/profile/me", {
		headers: { cookie }, cache: "no-store", redirect: "error",
	});
	if(!session.ok) return new Response(null, { status: 401 });

	const sample = resolve(process.cwd(), "../../.config/local/preview-avatars.json");
	// Local invitations use the same sample with or without the preview URL.
	// Fall back to the synced directory after one interval.
	const file = await stat(sample).catch(() => null);
	if(!file || Date.now() - file.mtimeMs >= 2 * 60 * 60 * 1000) return new Response(null, { status: 404 });
	const data = await readFile(sample, "utf8").catch(() => null);
	if(!data) return new Response(null, { status: 404 });
	const portraits = JSON.parse(data);
	for(let i = portraits.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[portraits[i], portraits[j]] = [portraits[j], portraits[i]];
	}
	return Response.json(portraits, { headers: {
		"Content-Type": "application/json", "Cache-Control": "private, no-store",
	} });
}
