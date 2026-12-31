import { subscribeYaleMoji, subscribeYaleMojiAccess } from "@/hooks/yalemojiCache";
import type { YaleMojiAvatar } from "yalies-shared";

// Listed in belt order. "dark" lightens navy logos in dark mode.
export const PRODUCTS: { name: string; image: string; dark?: "lift" | "bright" }[] = [
	{ name: "ymeets", image: "/product-icons/ymeets.png" },
	{ name: "CourseTable", image: "/apps-panel/coursetable.svg" },
	{ name: "Yalies", image: "/apps-panel/yalies.png", dark: "lift" },
	{ name: "YaleClubs", image: "/apps-panel/yclubs.svg" },
	{ name: "YaleMeals", image: "/product-icons/yalemeals.png", dark: "bright" },
	{ name: "YaleIMs", image: "/product-icons/yaleims.png" },
	{ name: "y/labs", image: "/product-icons/ylabs.png" },
	{ name: "MajorAudit", image: "/product-icons/majoraudit.png" },
];
export type Mascot = { image: string; background?: string } | null;

const AVATAR_TIMEOUT_MS = 4000;
const IMAGE_TIMEOUT_MS = 8000;
const ATTEMPTS = 3;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
// Holding on to the images keeps them decoded until the popup draws them.
const loaded = new Map<string, HTMLImageElement>();

async function load(source: string, timeout: number) {
	if(loaded.has(source)) return;
	const image = new Image();
	await new Promise<void>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("Image timed out")), timeout);
		image.onload = () => { clearTimeout(timer); resolve(); };
		image.onerror = () => { clearTimeout(timer); reject(new Error("Image failed")); };
		image.src = source;
	});
	await image.decode().catch(() => { /* It loaded, so it can still be drawn. */ });
	loaded.set(source, image);
}

async function loadProduct(source: string) {
	for(let attempt = 1; ; attempt++) {
		try { return await load(source, IMAGE_TIMEOUT_MS); }
		catch(error) {
			if(attempt === ATTEMPTS) throw error;
			await wait(attempt * 700);
		}
	}
}

function currentAvatar(netid: string) {
	return new Promise<YaleMojiAvatar | null>(resolve => {
		let avatar: YaleMojiAvatar | null = null;
		const stops: (() => void)[] = [];
		const finish = () => { clearTimeout(timer); stops.forEach(stop => stop()); resolve(avatar); };
		const timer = setTimeout(finish, AVATAR_TIMEOUT_MS);
		stops.push(subscribeYaleMoji(netid, value => { avatar = value; }));
		stops.push(subscribeYaleMojiAccess(netid, finish));
	});
}

// The student's public Yalemoji, or null for the Yalemoji logo.
async function loadMascot(netid: string, isPublic: boolean): Promise<Mascot> {
	if(!isPublic) return null;
	try {
		const avatar = await currentAvatar(netid);
		if(!avatar) return null;
		const background = async () => {
			// A white background, or one that cannot be checked, gets the light blue tile.
			const response = await fetch(`/api/yalemoji/background?url=${encodeURIComponent(avatar.background_url)}`,
				{ signal: AbortSignal.timeout(AVATAR_TIMEOUT_MS) });
			if(!response.ok || (await response.json()).white !== false) return undefined;
			await load(avatar.background_url, AVATAR_TIMEOUT_MS);
			return avatar.background_url;
		};
		const [, tile] = await Promise.all([load(avatar.png_url, AVATAR_TIMEOUT_MS), background().catch(() => undefined)]);
		return { image: avatar.png_url, background: tile };
	} catch { return null; }
}

// Rejects unless every product icon is ready to draw.
export async function loadBelt(netid: string, isPublic: boolean): Promise<Mascot> {
	const [mascot] = await Promise.all([loadMascot(netid, isPublic), ...PRODUCTS.map(({ image }) => loadProduct(image))]);
	return mascot;
}
