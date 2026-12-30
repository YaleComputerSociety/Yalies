import { Op, type WhereOptions } from "sequelize";

type Day = { month: number; day: number };
const daysIn = (month: number) => new Date(2000, month, 0).getDate();

// "M" is a whole month, "M-D" an exact date, and "M-D..M-D" an inclusive range.
// A range may cross the new year, as in "12-20..1-5".
export function parseBirthDate(value: string): { from: Day; to: Day } | null {
	const match = /^(\d{1,2})(?:-(\d{1,2})(?:\.\.(\d{1,2})-(\d{1,2}))?)?$/.exec(value);
	if(!match) return null;
	const [month, day, endMonth, endDay] = match.slice(1).map(part => part === undefined ? undefined : Number(part));
	const from = { month: month!, day: day ?? 1 };
	const to = { month: endMonth ?? month!, day: endDay ?? day ?? daysIn(month!) };
	const valid = [from, to].every(date => date.month >= 1 && date.month <= 12 && date.day >= 1 && date.day <= 31);
	return valid && (from.month !== to.month || from.day <= to.day) ? { from, to } : null;
}

export function birthDateWhere(value: string): WhereOptions | null {
	const range = parseBirthDate(value);
	if(!range) return null;
	const { from, to } = range;
	// A whole month also finds people whose day is unknown.
	if(!value.includes("-")) return { birth_month: from.month };
	if(from.month === to.month) return { birth_month: from.month, birth_day: { [Op.between]: [from.day, to.day] } };
	const between: number[] = [];
	for(let month = from.month % 12 + 1; month !== to.month; month = month % 12 + 1) between.push(month);
	return { [Op.or]: [
		{ birth_month: from.month, birth_day: { [Op.gte]: from.day } },
		// An empty list compares with NULL, which an exclusion could not negate.
		...(between.length ? [{ birth_month: { [Op.in]: between } }] : []),
		{ birth_month: to.month, birth_day: { [Op.lte]: to.day } },
	] };
}
