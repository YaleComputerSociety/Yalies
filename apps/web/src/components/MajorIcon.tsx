import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
	faBolt, faBook, faBrain, faChartColumn, faChartLine, faGlobe, faTree,
	faLaptop, faDna, faDraftingCompass, faFlask, faLandmark, faPalette, faCity, faMusic,
} from "@fortawesome/free-solid-svg-icons";
import { getMajorIconKind, type MajorIconKind } from "@/helpers/majorIconKind";

const icons: Record<Exclude<MajorIconKind, "planet">, IconDefinition> = {
	computer: faLaptop,
	flask: faFlask,
	brain: faBrain,
	dna: faDna,
	bars: faChartColumn,
	line: faChartLine,
	tree: faTree,
	globe: faGlobe,
	bolt: faBolt,
	government: faLandmark,
	drafting: faDraftingCompass,
	palette: faPalette,
	city: faCity,
	music: faMusic,
	book: faBook,
};

const colors: Record<MajorIconKind, string> = {
	computer: "--major-laptop",
	flask: "--major-green",
	planet: "--major-planet",
	brain: "--major-brain",
	dna: "--major-dna",
	bars: "--major-chart",
	bolt: "--major-bolt",
	tree: "--major-green",
	line: "--major-green",
	globe: "--major-gold",
	government: "--major-gold",
	drafting: "--major-drafting",
	palette: "--major-palette",
	city: "--major-city",
	music: "--major-music",
	book: "--major-book",
};

export function majorColor(major: string) {
	return `var(${colors[getMajorIconKind(major)]})`;
}

export default function MajorIcon({ major }: { major: string }) {
	const kind = getMajorIconKind(major);
	const style = { color: majorColor(major) };
	if(kind === "planet") {
		return <svg style={style} viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false">
			<circle cx="12" cy="12" r="6" fill="currentColor" />
			<ellipse cx="12" cy="12" rx="11" ry="3.7" transform="rotate(-28 12 12)"
				fill="none" stroke="currentColor" strokeWidth="1.8" />
		</svg>;
	}
	return <FontAwesomeIcon icon={icons[kind]} style={style} />;
}
