/**
 * Geocodio test exporter for Yalies.
 * Place in apps/pipeline/src/geocodeLocations.ts.
 * Reads person with SELECT only. Writes a separate, gitignored CSV and local JSON cache.
 *
 * From the repository root:
 *   npm run build -w yalies-data-pipeline
 *   GEOCODIO_API_KEY=... DATABASE_URL=... node apps/pipeline/build/geocodeLocations.js --dry-run
 *   GEOCODIO_API_KEY=... DATABASE_URL=... node apps/pipeline/build/geocodeLocations.js --max-lookups 100
 *
 * Re-run the second command on subsequent days to fill deferred entries; completed
 * lookups are reused from output/geocoded_us.cache.json.
 */

import { configDotenv } from "dotenv";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { promises as fs } from "node:fs";
import { parseArgs } from "node:util";
import { QueryTypes, Sequelize } from "sequelize";

configDotenv({
  path: fileURLToPath(new URL("../../../.config/internal/.env.data-pipeline", import.meta.url)),
});

type Person = {
  id: number;
  netid: string | null;
  address: string | null;
  address_state: string | null;
  address_country: string | null;
};

type Prepared = {
  person: Person;
  query: string;
  expectedState?: string;
  expectedZip?: string;
  skipReason?: "missing_address" | "non_us" | "state_only_or_unknown";
};

type GeocodeResult = {
  status: string;
  lat?: number;
  lon?: number;
  accuracy?: number;
  accuracyType?: string;
  matchedAddress?: string;
};

type ApiMatch = {
  location?: { lat?: number; lng?: number };
  address_components?: {
    country?: string;
    city?: string;
    state_province?: string;
    postal_code?: string;
  };
  accuracy?: number;
  accuracy_type?: string;
  formatted_address?: string;
};

type ApiBatchItem = { response?: { results?: ApiMatch[] }; query?: string };
type ApiResponse = { results?: Record<string, ApiBatchItem> };

const STATE_CODES: Record<string, string> = {
  ALABAMA: "AL", ALASKA: "AK", ARIZONA: "AZ", ARKANSAS: "AR", CALIFORNIA: "CA",
  COLORADO: "CO", CONNECTICUT: "CT", DELAWARE: "DE", FLORIDA: "FL", GEORGIA: "GA",
  HAWAII: "HI", IDAHO: "ID", ILLINOIS: "IL", INDIANA: "IN", IOWA: "IA",
  KANSAS: "KS", KENTUCKY: "KY", LOUISIANA: "LA", MAINE: "ME", MARYLAND: "MD",
  MASSACHUSETTS: "MA", MICHIGAN: "MI", MINNESOTA: "MN", MISSISSIPPI: "MS",
  MISSOURI: "MO", MONTANA: "MT", NEBRASKA: "NE", NEVADA: "NV",
  "NEW HAMPSHIRE": "NH", "NEW JERSEY": "NJ", "NEW MEXICO": "NM", "NEW YORK": "NY",
  "NORTH CAROLINA": "NC", "NORTH DAKOTA": "ND", OHIO: "OH", OKLAHOMA: "OK",
  OREGON: "OR", PENNSYLVANIA: "PA", "RHODE ISLAND": "RI", "SOUTH CAROLINA": "SC",
  "SOUTH DAKOTA": "SD", TENNESSEE: "TN", TEXAS: "TX", UTAH: "UT", VERMONT: "VT",
  VIRGINIA: "VA", WASHINGTON: "WA", "WEST VIRGINIA": "WV", WISCONSIN: "WI",
  WYOMING: "WY", "DISTRICT OF COLUMBIA": "DC",
};
const CODES = new Set(Object.values(STATE_CODES));
const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const statePattern = [...Object.keys(STATE_CODES), ...CODES]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegex)
  .join("|");

function stateCode(value: string | null | undefined): string | undefined {
  const s = (value ?? "").trim().replace(/\./g, "").toUpperCase();
  return STATE_CODES[s] ?? (CODES.has(s) ? s : undefined);
}

function normalize(s: string): string {
  return s.replace(/\s*\|\s*|\s*\n\s*/g, ", ").replace(/\s+/g, " ").trim();
}

function isUsCountry(value: string | null): boolean {
  return /^(US|USA|UNITED STATES|UNITED STATES OF AMERICA|U\.S\.|U\.S\.A\.)$/i.test(
    (value ?? "").trim(),
  );
}

function prepare(person: Person): Prepared {
  const raw = normalize(person.address ?? "");
  const base = { person, query: raw };
  const locality = raw.replace(/,\s*(?:US|USA|United States(?: of America)?)$/i, "");
  if (!raw) return { ...base, skipReason: "missing_address" };

  // Respect the directory's parsed country, and explicit country names in free text.
  const knownCountry = person.address_country?.trim();
  if (knownCountry && !isUsCountry(knownCountry)) {
    return { ...base, skipReason: "non_us" };
  }
  if (/\b(?:Canada|Mexico|United Kingdom|Australia|France|Germany|India|China|Japan|Taiwan|Singapore)\b/i.test(raw)
    && !/\b(?:United States|USA)\b/i.test(raw)) {
    return { ...base, skipReason: "non_us" };
  }

  // US ZIP or ZIP+4 (including the undashed 9-digit representation).
  const zipMatch = locality.match(/(?:^|[\s,])(\d{5})(?:[- ]?(\d{4}))?(?=\s*$)/);
  const zip5 = zipMatch?.[1];

  // Recognize 'City, ST', 'City, State Name', 'City ST' and city+state+ZIP.
  const explicit = new RegExp(
    `(?:^|,\\s*)([A-Za-z][A-Za-z .'-]{1,60}?)\\s*,\\s*(${statePattern})(?=\\s|,|$)`,
    "i",
  ).exec(locality);
  const implicit = explicit ? null : new RegExp(
    `(?:^|,\\s*)([A-Za-z][A-Za-z .'-]{1,60}?)\\s+(${statePattern})(?=\\s|,|$)`,
    "i",
  ).exec(locality);
  const cityMatch = explicit ?? implicit;
  const inlineState = stateCode(cityMatch?.[2]);
  const parsedState = stateCode(person.address_state);
  const expectedState = inlineState ?? parsedState;

  if (zip5) {
    // ZIP alone is sufficiently specific; preserve ZIP+4 in the request.
    const query = /^\d{9}$/.test(locality) ? `${locality.slice(0, 5)}-${locality.slice(5)}, USA`
      : `${locality}, USA`;
    return { person, query, expectedState, expectedZip: zip5 };
  }
  if (cityMatch && cityMatch[1].trim().length >= 2) {
    return { person, query: `${locality}, USA`, expectedState };
  }

  // A city name alone is ambiguous. Only send it with positive US-country evidence.
  // A matched state is enough to identify the city if the text itself is a city name.
  const cityOnly = /^[A-Za-z][A-Za-z .'\-]{1,60}$/.test(locality)
    && !stateCode(locality) && !/^(unknown|none|n\/a|united states|usa)$/i.test(locality);
  if (cityOnly && (isUsCountry(person.address_country) || parsedState)) {
    return {
      person,
      query: `${locality}${parsedState ? `, ${parsedState}` : ""}, USA`,
      expectedState: parsedState,
    };
  }
  return { ...base, skipReason: "state_only_or_unknown" };
}

function cacheKey(p: Prepared): string {
  return JSON.stringify([p.query, p.expectedState ?? "", p.expectedZip ?? ""]);
}

function validate(match: ApiMatch | undefined, p: Prepared, minAccuracy: number): GeocodeResult {
  const lat = match?.location?.lat;
  const lon = match?.location?.lng;
  if (!match || typeof lat !== "number" || typeof lon !== "number" ||
      !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { status: "no_match" };
  }
  const components = match.address_components ?? {};
  const result: GeocodeResult = {
    status: "ok",
    lat,
    lon,
    accuracy: match.accuracy,
    accuracyType: match.accuracy_type,
    matchedAddress: match.formatted_address,
  };

  if ((components.country ?? "").toUpperCase() !== "US") return { ...result, status: "country_mismatch", lat: undefined, lon: undefined };
  if (!components.city || !components.state_province ||
    /^(state|county|country)$/i.test(match.accuracy_type ?? "")) {
    return { ...result, status: "below_city_precision", lat: undefined, lon: undefined };
  }
  if (p.expectedState && stateCode(components.state_province) !== p.expectedState) {
    return { ...result, status: "state_mismatch", lat: undefined, lon: undefined };
  }
  if (p.expectedZip && components.postal_code?.slice(0, 5) !== p.expectedZip) {
    return { ...result, status: "zip_mismatch", lat: undefined, lon: undefined };
  }
  if (typeof match.accuracy !== "number" || match.accuracy < minAccuracy) {
    return { ...result, status: "low_accuracy", lat: undefined, lon: undefined };
  }
  return result;
}

async function geocodeBatch(items: Prepared[], apiKey: string, minAccuracy: number): Promise<Map<string, GeocodeResult>> {
  // IDs map the unordered object response back to the exact requested address.
  const body = Object.fromEntries(items.map((p, i) => [String(i), p.query]));
  for (let attempt = 0; attempt < 4; attempt++) {
    let response: Response;
    try {
      response = await fetch("https://api.geocod.io/v2.1/geocode", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90_000),
      });
    } catch (e) {
      if (attempt === 3) throw e;
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
      continue;
    }
    if ([429, 500, 502, 503, 504].includes(response.status) && attempt < 3) {
      const retryAfter = Number(response.headers.get("retry-after"));
      await new Promise((resolve) => setTimeout(resolve,
        Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 60_000) : 1000 * 2 ** attempt));
      continue;
    }
    if (!response.ok) throw new Error(`Geocodio HTTP ${response.status}: ${(await response.text()).slice(0, 400)}`);
    const json = await response.json() as ApiResponse;
    if (!json.results || Array.isArray(json.results)) throw new Error("Unexpected Geocodio batch response");
    const output = new Map<string, GeocodeResult>();
    for (const [i, p] of items.entries()) {
      const entry = json.results[String(i)];
      if (!entry?.response) {
        throw new Error(`Missing or malformed Geocodio result for batch entry ${i}`);
      }
      const candidates = entry.response.results ?? [];
      const bestMatching = candidates.find((candidate) => {
        const c = candidate.address_components;
        return c?.country === "US" &&
          (!p.expectedState || stateCode(c.state_province) === p.expectedState) &&
          (!p.expectedZip || c.postal_code?.slice(0, 5) === p.expectedZip);
      });
      output.set(cacheKey(p), validate(bestMatching ?? candidates[0], p, minAccuracy));
    }
    return output;
  }
  throw new Error("Geocodio request failed after retries");
}

function csvCell(value: string | number | undefined | null): string {
  let s = value === undefined || value === null ? "" : String(value);
  // Prevent CSV formula execution when opened in a spreadsheet.
  if (/^[=+@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

async function atomicWrite(filename: string, contents: string): Promise<void> {
  await fs.mkdir(path.dirname(filename), { recursive: true });
  const tmp = `${filename}.${process.pid}.tmp`;
  await fs.writeFile(tmp, contents, { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, filename);
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    "max-lookups": { type: "string", default: "100" },
    "batch-size": { type: "string", default: "100" },
    "min-accuracy": { type: "string", default: "0.8" },
    "output": { type: "string", default: "output/geocoded_us.csv" },
    "dry-run": { type: "boolean", default: false },
  } });
  const maxLookups = Number(values["max-lookups"]);
  const batchSize = Number(values["batch-size"]);
  const minAccuracy = Number(values["min-accuracy"]);
  if (!Number.isInteger(maxLookups) || maxLookups < 0 || maxLookups > 2500) {
    throw new Error("--max-lookups must be an integer between 0 and 2500; check your remaining daily allowance");
  }
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 250) {
    throw new Error("--batch-size must be an integer from 1 to 250");
  }
  if (!Number.isFinite(minAccuracy) || minAccuracy < 0 || minAccuracy > 1) {
    throw new Error("--min-accuracy must be between 0 and 1");
  }
  const dbUrl = process.env.DATABASE_URL;
  const apiKey = process.env.GEOCODIO_API_KEY;
  if (!dbUrl) throw new Error("Set DATABASE_URL or provide the existing pipeline .env.data-pipeline file");
  if (!values["dry-run"] && maxLookups > 0 && !apiKey) throw new Error("Set GEOCODIO_API_KEY");

  const sequelize = new Sequelize(dbUrl, { logging: false });
  let people: Person[];
  try {
    // SELECT only; consider granting this script a read-only database account.
    people = await sequelize.query<Person>(
      "SELECT id, netid, address, address_state, address_country FROM person ORDER BY id",
      { type: QueryTypes.SELECT },
    );
  } finally {
    await sequelize.close();
  }
  const prepared = people.map(prepare);
  const eligible = prepared.filter((p) => !p.skipReason);
  const unique = new Map<string, Prepared>();
  for (const p of eligible) if (!unique.has(cacheKey(p))) unique.set(cacheKey(p), p);
  const outputPath = path.resolve(values.output!);
  const cachePath = outputPath.replace(/\.csv$/i, "") + ".cache.json";
  let cache: Record<string, GeocodeResult> = {};
  try { cache = JSON.parse(await fs.readFile(cachePath, "utf8")) as Record<string, GeocodeResult>; }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }

  const unseen = [...unique.values()].filter((p) => !(cacheKey(p) in cache));
  const toFetch = unseen.slice(0, maxLookups);
  console.log(`People: ${people.length}; eligible people: ${eligible.length}; unique queries: ${unique.size}`);
  console.log(`Cached queries: ${unique.size - unseen.length}; new queries: ${toFetch.length}; deferred: ${unseen.length - toFetch.length}`);
  if (values["dry-run"]) return;

  // Save after each successful batch so reruns do not repeat paid lookups.
  for (let i = 0; i < toFetch.length; i += batchSize) {
    const chunk = toFetch.slice(i, i + batchSize);
    const results = await geocodeBatch(chunk, apiKey!, minAccuracy);
    for (const [key, result] of results) cache[key] = result;
    await atomicWrite(cachePath, JSON.stringify(cache, null, 2));
    console.log(`Processed ${Math.min(i + batchSize, toFetch.length)}/${toFetch.length} new queries`);
  }

  const headers = ["id", "netid", "source_address", "lookup_query", "latitude", "longitude",
    "accuracy", "accuracy_type", "matched_address", "status"];
  const lines = [headers.map(csvCell).join(",")];
  const counts = new Map<string, number>();
  for (const p of prepared) {
    const result: GeocodeResult = p.skipReason ? { status: p.skipReason } : cache[cacheKey(p)] ?? { status: "deferred" };
    counts.set(result.status, (counts.get(result.status) ?? 0) + 1);
    const vals = [p.person.id, p.person.netid, normalize(p.person.address ?? ""), p.query,
      result.lat, result.lon, result.accuracy, result.accuracyType, result.matchedAddress, result.status];
    lines.push(vals.map(csvCell).join(","));
  }
  await atomicWrite(outputPath, lines.join("\n") + "\n");
  console.log(`Wrote ${outputPath}`);
  console.log(`Status counts: ${JSON.stringify(Object.fromEntries(counts))}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
