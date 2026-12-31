import { directoryVisibilitySql } from "./directoryVisibility.js";
import { DIRECTORY_REVISION_SQL } from "./directoryRevision.js";
import { DIRECTORY_OVERRIDE_SCHEMA_SQL } from "yalies-shared";
import { positiveIntegerEnv } from "./loadControl.js";
import { Sequelize } from "sequelize";
import PersonModel from "./models/PersonModel.js";
import SessionModel from "./models/SessionModel.js";
import APIKeyModel from "./models/APIKeyModel.js";
import DiscoveryProfileModel from "./models/DiscoveryProfileModel.js";
import { DISCOVERY_SETUP_SQL } from "./discoveryProfile.js";
import UserProfileModel from "./models/UserProfileModel.js";
import ProfileLikeModel from "./models/ProfileLikeModel.js";
import SavedContactModel from "./models/SavedContactModel.js";
import SavedListModel from "./models/SavedListModel.js";
import SavedListMemberModel from "./models/SavedListMemberModel.js";
import SavedListDefaultModel from "./models/SavedListDefaultModel.js";
import DataChangeRequestModel from "./models/DataChangeRequestModel.js";
import { NOTIFICATION_SCHEMA_SQL } from "./notifications.js";
import { NAME_SEARCH_SETUP_SQL } from "./nameSearch.js";

import { YALEMOJI_SYNC_SETUP_SQL } from "./yalemojiAvatar.js";

export const SEQUELIZE_DEFINITION_OPTIONS = {
	paranoid: false,
	createdAt: false,
	updatedAt: false,
	deletedAt: false,
};

export const RECENTS_SETUP_SQL = `
	-- Explicit submissions only. Discovery activity also includes prefetched pages.
	CREATE TABLE IF NOT EXISTS directory_history (
		netid TEXT NOT NULL,
		term TEXT NOT NULL,
		initials BOOLEAN NOT NULL,
		searched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
	);
	ALTER TABLE directory_history ADD COLUMN IF NOT EXISTS natural_mode BOOLEAN NOT NULL DEFAULT FALSE;
	CREATE INDEX IF NOT EXISTS directory_history_owner_time ON directory_history (netid, searched_at DESC);

	CREATE TABLE IF NOT EXISTS recents (
		id BIGSERIAL PRIMARY KEY,
		netid VARCHAR(255) NOT NULL,
		name TEXT,
		query TEXT NOT NULL,
		search_mode TEXT,
		results TEXT[],
		timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
		clear BOOLEAN NOT NULL DEFAULT FALSE
	);
	ALTER TABLE recents ADD COLUMN IF NOT EXISTS search_mode TEXT;
	ALTER TABLE recents ADD COLUMN IF NOT EXISTS results TEXT[];
	ALTER TABLE recents ADD COLUMN IF NOT EXISTS timestamp TIMESTAMPTZ;
	ALTER TABLE recents ADD COLUMN IF NOT EXISTS request_hash TEXT;
	CREATE INDEX IF NOT EXISTS recents_results_gin ON recents USING gin (results);
	CREATE INDEX IF NOT EXISTS recents_request_time ON recents (request_hash, timestamp)
		WHERE request_hash IS NOT NULL;

	-- Different workers can miss the same page concurrently. Only serialize
	-- identical viewer/page requests, without storing the filters themselves.
	CREATE OR REPLACE FUNCTION record_directory_search(
		viewer TEXT, term TEXT, mode TEXT, matches TEXT[], request_id TEXT, ttl_ms INTEGER
	) RETURNS INTEGER AS $$
	DECLARE age_ms INTEGER;
	BEGIN
		PERFORM pg_advisory_xact_lock(hashtextextended(request_id, 0));
		SELECT GREATEST(0, EXTRACT(EPOCH FROM (NOW() - timestamp)) * 1000)::INTEGER
			INTO age_ms FROM recents WHERE request_hash = request_id
				AND timestamp > NOW() - ttl_ms * INTERVAL '1 millisecond'
			ORDER BY timestamp DESC LIMIT 1;
		IF FOUND THEN RETURN age_ms; END IF;
		INSERT INTO recents (netid, name, query, search_mode, results, request_hash, timestamp)
		VALUES (viewer, (SELECT concat_ws(' ', first_name, last_name) FROM person
			WHERE LOWER(netid) = LOWER(viewer) LIMIT 1), term, mode, matches, request_id, NOW());
		RETURN 0;
	END;
	$$ LANGUAGE plpgsql;
`;

export default class DB {
	#sql: Sequelize;

	constructor() {
		this.#sql = new Sequelize(process.env.DATABASE_URL, {
			logging: false,
			pool: { max: positiveIntegerEnv("DB_POOL_MAX", 5), min: 0,
				acquire: positiveIntegerEnv("DB_POOL_ACQUIRE_MS", 10000), idle: 10000 },
		});
		this.registerModels();
	}

	initializeDb = async () => {
		await this.testConnection();
		await this.setupDb();
	};

	setupDb = async () => {
		try {
			await this.#sql.query(NAME_SEARCH_SETUP_SQL);
			await this.#sql.query(NOTIFICATION_SCHEMA_SQL);
			await this.#sql.query(DIRECTORY_OVERRIDE_SCHEMA_SQL);
			await this.#sql.query(DIRECTORY_REVISION_SQL);
			await this.#sql.query(`
				CREATE OR REPLACE FUNCTION first_last_name(text, text)
				RETURNS text AS $$
					SELECT concat_ws(' ', $1, $2);
				$$ LANGUAGE SQL IMMUTABLE;
			`);
			await this.#sql.query(`
				DO $$
				BEGIN
					IF to_regclass('first_last_search_trgm') IS NULL
						AND to_regclass('first_last_fuzzy') IS NOT NULL THEN
						ALTER INDEX first_last_fuzzy RENAME TO first_last_search_trgm;
					END IF;
				END $$;

				CREATE INDEX IF NOT EXISTS first_last_search_trgm
					ON person
					USING gin (first_last_name(first_name, last_name) gin_trgm_ops);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS user_profile (
					netid VARCHAR(255) PRIMARY KEY,
					linkedin_url VARCHAR(255),
					instagram_url VARCHAR(255),
					classes TEXT[],
					updated_at TIMESTAMP
				);
			`);
			await this.#sql.query(RECENTS_SETUP_SQL);
			await this.#sql.transaction(transaction => this.#sql.query(YALEMOJI_SYNC_SETUP_SQL, { transaction }));
			await this.#sql.query(DISCOVERY_SETUP_SQL);
			await this.#sql.query(`
				ALTER TABLE user_profile
				ADD COLUMN IF NOT EXISTS description TEXT,
				ADD COLUMN IF NOT EXISTS interests TEXT[],
				ADD COLUMN IF NOT EXISTS show_yalemoji BOOLEAN NOT NULL DEFAULT TRUE,
				ADD COLUMN IF NOT EXISTS tether_declined_at TIMESTAMPTZ;
			`);
			await this.#sql.query(`
				ALTER TABLE person
				ADD COLUMN IF NOT EXISTS address_state VARCHAR(255),
				ADD COLUMN IF NOT EXISTS address_country VARCHAR(255);
			`);
			await this.#sql.query(directoryVisibilitySql());
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS idx_person_school ON person (school);
				CREATE INDEX IF NOT EXISTS idx_person_year ON person (year);
				CREATE INDEX IF NOT EXISTS idx_person_college ON person (college);
				CREATE INDEX IF NOT EXISTS idx_person_major ON person (major);
				CREATE INDEX IF NOT EXISTS idx_person_address_country ON person (address_country);
				CREATE INDEX IF NOT EXISTS idx_person_netid ON person (netid);
				CREATE INDEX IF NOT EXISTS idx_person_netid_lower ON person (LOWER(netid));
				CREATE INDEX IF NOT EXISTS idx_person_image_null ON person ((image IS NULL));
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS profile_like (
					liker_netid VARCHAR(255) NOT NULL,
					liked_netid VARCHAR(255) NOT NULL,
					created_at TIMESTAMP DEFAULT NOW(),
					PRIMARY KEY (liker_netid, liked_netid)
				);
			`);
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS profile_like_liked_netid
				ON profile_like (liked_netid);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS friendship (
					requester_netid VARCHAR(255) NOT NULL,
					requested_netid VARCHAR(255) NOT NULL,
					status VARCHAR(20) NOT NULL DEFAULT 'pending',
					created_at TIMESTAMP DEFAULT NOW(),
					PRIMARY KEY (requester_netid, requested_netid)
				);
			`);
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS friendship_requested_netid
				ON friendship (requested_netid);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS saved_contact (
					owner_netid VARCHAR(255) NOT NULL,
					saved_netid VARCHAR(255) NOT NULL,
					note TEXT,
					created_at TIMESTAMP DEFAULT NOW(),
					PRIMARY KEY (owner_netid, saved_netid)
				);
			`);
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS saved_contact_owner_netid
				ON saved_contact (owner_netid);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS saved_list (
					id SERIAL PRIMARY KEY,
					owner_netid VARCHAR(255) NOT NULL,
					name VARCHAR(100) NOT NULL,
					created_at TIMESTAMP DEFAULT NOW()
				);
			`);
			await this.#sql.query(`
				ALTER TABLE saved_list ADD COLUMN IF NOT EXISTS description VARCHAR(160);
				CREATE UNIQUE INDEX IF NOT EXISTS saved_list_owner_name
				ON saved_list (owner_netid, LOWER(name));
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS saved_list_member (
					list_id INTEGER NOT NULL REFERENCES saved_list (id) ON DELETE CASCADE,
					owner_netid VARCHAR(255) NOT NULL,
					saved_netid VARCHAR(255) NOT NULL,
					created_at TIMESTAMP DEFAULT NOW(),
					PRIMARY KEY (list_id, saved_netid),
					FOREIGN KEY (owner_netid, saved_netid)
						REFERENCES saved_contact (owner_netid, saved_netid) ON DELETE CASCADE
				);
			`);
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS saved_list_member_owner
				ON saved_list_member (owner_netid, saved_netid);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS saved_list_default (
					owner_netid VARCHAR(255) PRIMARY KEY,
					list_id INTEGER REFERENCES saved_list (id) ON DELETE SET NULL
				);
			`);
			await this.#sql.query(`
				CREATE TABLE IF NOT EXISTS data_change_request (
					id SERIAL PRIMARY KEY,
					requester_netid VARCHAR(255) NOT NULL,
					target_netid VARCHAR(255) NOT NULL,
					status VARCHAR(20) NOT NULL DEFAULT 'pending',
					requested_changes JSONB NOT NULL,
					admin_notes TEXT,
					created_at TIMESTAMP DEFAULT NOW(),
					resolved_at TIMESTAMP,
					resolved_by VARCHAR(255)
				);
			`);
			await this.#sql.query(`
				CREATE INDEX IF NOT EXISTS idx_dcr_status ON data_change_request (status);
				CREATE INDEX IF NOT EXISTS idx_dcr_requester ON data_change_request (requester_netid);
			`);
		} catch (error) {
			console.error("Error setting up database:", error);
			throw error;
		}
		console.log("Database setup complete");
	};

	getSql = () => this.#sql;

	testConnection = async () => {
		try {
			await this.#sql.authenticate();
			console.log("Connected to the database");
		} catch (error) {
			console.error("Unable to connect to the database:", error);
			throw error;
		}
	};

	registerModels = () => {
		PersonModel.initModel(this.#sql);
		SessionModel.initModel(this.#sql);
		APIKeyModel.initModel(this.#sql);
		UserProfileModel.initModel(this.#sql);
		DiscoveryProfileModel.initModel(this.#sql);
		ProfileLikeModel.initModel(this.#sql);
		SavedContactModel.initModel(this.#sql);
		SavedListModel.initModel(this.#sql);
		SavedListMemberModel.initModel(this.#sql);
		SavedListDefaultModel.initModel(this.#sql);
		DataChangeRequestModel.initModel(this.#sql);
	};
};
