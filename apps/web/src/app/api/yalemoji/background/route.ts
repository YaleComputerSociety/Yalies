// The public asset bucket has no CORS headers, so the browser cannot inspect a
// background itself. Report only whether it is plain white, never the SVG.
const MAX_BACKGROUND_BYTES = 64 * 1024;
const PLAIN_WHITE = /^\s*<svg\b[^>]*>\s*<rect\b[^>]*\bfill="(?:#fff(?:fff)?|white)"[^>]*\/>\s*<\/svg>\s*$/i;

export async function GET(request: Request) {
	let source: URL;
	try {
		source = new URL(new URL(request.url).searchParams.get("url") || "");
		if(source.protocol !== "https:" || source.host !== "storage.googleapis.com"
			|| source.username || source.password || source.search || source.hash
			|| !/^\/yalemoji-avatars\/avatars\/[a-zA-Z0-9_-]+\/[1-9]\d*\/background\.svg$/.test(source.pathname)) {
			return new Response("Invalid background URL", { status: 400 });
		}
	} catch {
		return new Response("Invalid background URL", { status: 400 });
	}
	try {
		const response = await fetch(source, { redirect: "error", signal: AbortSignal.timeout(5000), cache: "force-cache" });
		if(!response.ok || Number(response.headers.get("content-length")) > MAX_BACKGROUND_BYTES) {
			return new Response("Background unavailable", { status: 502 });
		}
		return Response.json({ white: PLAIN_WHITE.test(await response.text()) }, { headers: {
			"Cache-Control": "public, max-age=31536000, immutable",
		} });
	} catch {
		return new Response("Background unavailable", { status: 502 });
	}
}
