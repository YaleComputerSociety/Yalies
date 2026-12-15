import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
	faBatteryHalf, faBook, faBrain, faChartColumn, faChartLine, faGlobe, faTree,
	faLaptop, faDna, faDraftingCompass, faFlask, faLandmark,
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
	battery: faBatteryHalf,
	government: faLandmark,
	drafting: faDraftingCompass,
	book: faBook,
};

const colors: Record<MajorIconKind, string> = {
	computer: "--major-laptop",
	flask: "--major-green",
	planet: "--major-planet",
	brain: "--major-brain",
	dna: "--major-dna",
	bars: "--major-chart",
	battery: "--color-primary",
	tree: "--major-green",
	line: "--major-green",
	globe: "--major-gold",
	government: "--major-gold",
	drafting: "--major-drafting",
	book: "--major-book",
};

export default function MajorIcon({ major }: { major: string }) {
	const kind = getMajorIconKind(major);
	const style = { color: `var(${colors[kind]})`, opacity: kind === "battery" ? 0.5 : 1 };
	if(kind === "planet") {
		return <svg style={style} viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false">
			<circle cx="12" cy="12" r="6" fill="currentColor" />
			<ellipse cx="12" cy="12" rx="11" ry="3.7" transform="rotate(-28 12 12)"
				fill="none" stroke="currentColor" strokeWidth="1.8" />
		</svg>;
	}
	return <FontAwesomeIcon icon={icons[kind]} style={style} />;
}
