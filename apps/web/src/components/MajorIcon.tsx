import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import {
	faBatteryHalf, faBook, faBrain, faBriefcase, faChartLine,
	faLaptop, faDna, faDraftingCompass, faFlask, faLandmark,
} from "@fortawesome/free-solid-svg-icons";
import { getMajorIconKind, type MajorIconKind } from "@/helpers/majorIconKind";

const icons = {
	computer: { icon: faLaptop, color: "var(--major-laptop)" },
	flask: { icon: faFlask, color: "var(--major-flask)" },
	brain: { icon: faBrain, color: "var(--major-brain)" },
	briefcase: { icon: faBriefcase, color: "var(--major-briefcase)" },
	calculator: { icon: faChartLine, color: "var(--major-chart)" },
	battery: { icon: faBatteryHalf, color: "var(--color-primary)" },
	dna: { icon: faDna, color: "var(--major-dna)" },
	drafting: { icon: faDraftingCompass, color: "var(--major-drafting)" },
	government: { icon: faLandmark, color: "var(--major-government)" },
	book: { icon: faBook, color: "var(--major-book)" },
	planet: { icon: null, color: "var(--major-planet)" },
} satisfies Record<MajorIconKind, { icon: IconDefinition | null; color: string }>;

export default function MajorIcon({ major }: { major: string }) {
	const kind = getMajorIconKind(major);
	const { icon, color } = icons[kind];
	const style = { color, opacity: kind === "battery" ? 0.5 : 1 };
	if(!icon) {
		return <svg style={style} viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true" focusable="false">
			<circle cx="12" cy="12" r="6" fill="currentColor" />
			<ellipse cx="12" cy="12" rx="11" ry="3.7" transform="rotate(-28 12 12)"
				fill="none" stroke="currentColor" strokeWidth="1.8" />
		</svg>;
	}
	return <FontAwesomeIcon icon={icon} style={style} />;
}
