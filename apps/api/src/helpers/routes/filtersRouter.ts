import express, {Request, Response} from "express";
import PersonModel from "../models/PersonModel.js";
import { col, fn } from "sequelize";
import { DEFAULT_FILTER_FIELDS } from "yalies-shared";

import { singleFlightCache } from "../loadControl.js";

const loadFilters = singleFlightCache(async () => {
	const filters: Record<string, unknown[]> = {};
	// One query at a time leaves pool capacity for authenticated searches.
	for(const category of DEFAULT_FILTER_FIELDS) {
		const values = await PersonModel.findAll({
			attributes: [[fn("DISTINCT", col(category)), category]],
			order: [[category, "ASC"]],
		});
		filters[category] = values.map(v => v.get(category)).filter(v => v !== null);
	}
	return filters;
}, 5 * 60 * 1000);

export default class FiltersRouter {
	getRouter = () => {
		const router = express.Router();
		router.get("/", this.getFilters);
		return router;
	};

	getFilters = async (req: Request, res: Response) => {
		try {
			res.status(200).json(await loadFilters());
		} catch (e) {
			console.error(e);
			res.set("Cache-Control", "no-store");
			res.status(500).send("Error fetching filters");
		}
	};
};
