export const MOBILE_WIDTH = 700;

export const API_URL = process.env.NEXT_PUBLIC_YALIES_API_URL as string;

// Only the universal management origin may be linked, without permission parameters.
const tetherOrigin = process.env.NEXT_PUBLIC_TETHER_URL || "https://tether.yalies.io";
if(tetherOrigin !== "https://tether.yalies.io" && !(process.env.NODE_ENV === "development"
	&& /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(tetherOrigin) && new URL(tetherOrigin).origin === tetherOrigin)) {
	throw new Error("Invalid Tether management origin");
}
export const TETHER_URL = tetherOrigin;

export const isMobile = () => typeof window !== "undefined" && window.innerWidth < MOBILE_WIDTH;

export const COLLEGE_SHIELDS: Record<string, string> = {
	"BF": "/shields/BF.png",
	"BK": "/shields/BK.png",
	"BR": "/shields/BR.png",
	"DC": "/shields/DC.png",
	"ES": "/shields/ES.png",
	"GH": "/shields/GH.png",
	"JE": "/shields/JE.png",
	"MC": "/shields/MC.png",
	"MY": "/shields/MY.png",
	"PC": "/shields/PC.png",
	"SM": "/shields/SM.png",
	"SY": "/shields/SY.png",
	"TC": "/shields/TC.png",
	"TD": "/shields/TD.png",
};
