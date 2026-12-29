type Gem = { name: string; deep: string; mid: string; bright: string; glow: string; tone: string; toneDark: string; text: string };

// One birthstone per month, January first. Each chip blends deep, mid, bright and glow.
// Tone colors the outline and label. Text is for the full-strength chip on the birthday.
export const BIRTHSTONES: readonly Gem[] = [
	{ name: "Garnet", deep: "#4d0610", mid: "#8f1420", bright: "#c22a22", glow: "#b8322c", tone: "#8f1420", toneDark: "#f08a80", text: "#fff" },
	{ name: "Amethyst", deep: "#3f1580", mid: "#6c35b8", bright: "#8a4fd6", glow: "#8650c4", tone: "#6c35b8", toneDark: "#c9a3f5", text: "#fff" },
	{ name: "Aquamarine", deep: "#5db4e2", mid: "#8fd3f2", bright: "#b9e8fb", glow: "#e2f8ff", tone: "#1f7fb0", toneDark: "#9adcf8", text: "#073349" },
	{ name: "Diamond", deep: "#b4c0d2", mid: "#dde5f0", bright: "#f7faff", glow: "#e3d9f7", tone: "#66738a", toneDark: "#dfe7f3", text: "#232c3b" },
	{ name: "Emerald", deep: "#02402a", mid: "#04683f", bright: "#0a7a4a", glow: "#107848", tone: "#04713f", toneDark: "#6fe0a8", text: "#fff" },
	{ name: "Pearl", deep: "#d9b8a6", mid: "#f0dccf", bright: "#fff6ee", glow: "#f6cfd6", tone: "#95695a", toneDark: "#f2d3c4", text: "#46291f" },
	{ name: "Ruby", deep: "#8a0035", mid: "#c9084a", bright: "#de1f62", glow: "#d42a78", tone: "#cf0a50", toneDark: "#ff86ac", text: "#fff" },
	{ name: "Peridot", deep: "#93b81f", mid: "#b7d63c", bright: "#d6ec6c", glow: "#eef8a8", tone: "#5f7d08", toneDark: "#cfe86a", text: "#2a3803" },
	{ name: "Sapphire", deep: "#071c66", mid: "#1238ac", bright: "#2458dc", glow: "#3a62d0", tone: "#1a43c4", toneDark: "#8fb0ff", text: "#fff" },
	{ name: "Opal", deep: "#f2a0c8", mid: "#f3dcec", bright: "#a6ecdf", glow: "#ffcf9c", tone: "#b23c93", toneDark: "#f5a8dc", text: "#47123a" },
	{ name: "Topaz", deep: "#e58a12", mid: "#f5ac35", bright: "#ffcf66", glow: "#ffe6a3", tone: "#a85d00", toneDark: "#ffc45c", text: "#432300" },
	{ name: "Turquoise", deep: "#17a99a", mid: "#3fcabb", bright: "#7fe6d8", glow: "#b5f5ea", tone: "#00786e", toneDark: "#6fe6d8", text: "#00332f" },
];

// Outline and label color for each college, taken from its crest.
export const COLLEGE_TONES: Readonly<Record<string, string>> = {
	BF: "#00529b", BK: "#c41f30", BR: "#0a6596", DC: "#2f343f", ES: "#806400", GH: "#00558a", JE: "#007a55",
	MC: "#a81c2a", MY: "#00529b", PC: "#7a6000", SM: "#c02a30", SY: "#1c4f9c", TC: "#3d3d46", TD: "#c92a2c",
};
