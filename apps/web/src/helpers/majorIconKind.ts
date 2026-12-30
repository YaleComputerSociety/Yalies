export type MajorIconKind = "computer" | "flask" | "planet" | "brain" | "dna"
	| "bars" | "bolt" | "line" | "tree" | "globe" | "government" | "drafting" | "palette" | "city" | "music" | "book";

// Match the original major names, so editing a card's acronym doesn't change its icon.
export function getMajorIconKind(major: string): MajorIconKind {
	// Math takes precedence for joint majors such as CS & Math and Econ & Math.
	if(/mathematics|statistics/i.test(major)) return "bars";
	if(/environmental studies/i.test(major)) return "tree";
	if(/global affairs/i.test(major)) return "globe";
	if(/architecture|urban studies/i.test(major)) return "city";
	if(/music/i.test(major)) return "music";
	if(/\barts?\b|film and media studies|theater/i.test(major)) return "palette";
	if(/computer science|computing|comp sci/i.test(major)) return "computer";
	if(/astronomy|astrophysics|planetary/i.test(major)) return "planet";
	if(/psychology|cognitive science|neuroscience/i.test(major)) return "brain";
	if(/biology|devbio|biophysics|biochem|biomedical/i.test(major)) return "dna";
	if(/chemistry|chemical/i.test(major)) return "flask";
	if(/electrical|elec engineering/i.test(major)) return "bolt";
	if(/political science|politics/i.test(major)) return "government";
	if(/economics/i.test(major)) return "line";
	if(/engineering|physics/i.test(major)) return "drafting";
	// Broader search categories.
	if(/^tech/i.test(major)) return "computer";
	if(/^(?:stem|sciences)$/i.test(major)) return "flask";
	if(/life sciences/i.test(major)) return "dna";
	if(/environment/i.test(major)) return "tree";
	if(/social sciences/i.test(major)) return "government";
	return "book";
}
