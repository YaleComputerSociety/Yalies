// Run once after all plaintext-writing instances have drained. Resume by rerunning.
import { Sequelize, QueryTypes } from "sequelize";
import { searchKeys } from "../build/helpers/searchPrivacy.js";

if (!process.env.SEARCH_LOG_KEY) throw new Error("Configure SEARCH_LOG_KEY first");
const keys = searchKeys();
const db = new Sequelize(process.env.DATABASE_URL, { logging: false });
try {
  while (await db.transaction(async transaction => {
    const rows = await db.query(`SELECT ctid::text AS pointer, query FROM recents
      WHERE request_hash IS NULL OR request_hash NOT LIKE 'v1:%'
      LIMIT 250 FOR UPDATE`, { type: QueryTypes.SELECT, transaction });
    for (const row of rows) {
      await db.query("UPDATE recents SET query = $sealed, request_hash = 'v1:legacy' WHERE ctid = $pointer::tid",
        { bind: { sealed: keys.seal(row.query ?? ""), pointer: row.pointer }, transaction });
    }
    return rows.length;
  })) { /* Commit each batch before taking more locks. */ }
} catch {
  console.error("Search migration stopped. Check schema and access before resuming.");
  process.exitCode = 1;
} finally {
  await db.close();
}
