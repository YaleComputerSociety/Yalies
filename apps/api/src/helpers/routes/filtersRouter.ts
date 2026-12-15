import express, {Request, Response} from "express";
import { DirectoryPerson } from "../models/PersonModel.js";
import { col, fn } from "sequelize";
import { DEFAULT_FILTER_FIELDS } from "yalies-shared";
import { readDirectoryRevision } from "../directoryRevision.js";
import { singleFlightCache } from "../loadControl.js";

async function loadFilters(fields: readonly string[]) {
	const filters: Record<string, unknown[]> = {};
	for(const category of fields) {
		const values = await DirectoryPerson.findAll({
			attributes: [[fn("DISTINCT", col(category)), category]],
			order: [[category, "ASC"]],
		});
		filters[category] = values.map(v => v.get(category)).filter(v => v !== null);
	}
	return filters;
}

function filterCache(fields: readonly string[]) {
	let version: string | undefined;
	let load: () => Promise<Record<string, unknown[]>>;
	return (revision: string) => {
		// Separate loaders keep an older in-flight refresh from repopulating the new cache.
		if(version !== revision) {
			version = revision;
			load = singleFlightCache(() => loadFilters(fields), 5 * 60 * 1000);
		}
		return load();
	};
}

export default class FiltersRouter {
	private readonly loadBase = filterCache(DEFAULT_FILTER_FIELDS.filter(field => field !== "major"));
	private readonly loadMajors = filterCache(["major"]);

	constructor(private readonly readRevision = readDirectoryRevision) {}

	getRouter = () => {
		const router = express.Router();
		router.get("/", this.getFilters);
		return router;
	};

	getFilters = async (req: Request, res: Response) => {
		res.set("Cache-Control", "no-store");
		try {
			const { roster, majors } = await this.readRevision();
			// One query at a time leaves pool capacity for authenticated searches.
			const filters = await this.loadBase(roster);
			const major = await this.loadMajors(`${roster}:${majors}`);
			res.status(200).json({ ...filters, ...major });
		} catch (e) {
			console.error(e);
			res.status(500).send("Error fetching filters");
		}
	};
}
