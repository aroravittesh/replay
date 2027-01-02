import { readFile } from "node:fs/promises";
import pg from "pg";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL ?? "postgres://replay:replay@localhost:5433/replay",
});
pool.on("error", (err) => console.error("Database connection lost:", err.message));

export async function query<T extends pg.QueryResultRow>(sql: string, values: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(sql, values)).rows;
}

// All or nothing: if any step fails, none of it is saved
export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (err) {
    await db.query("ROLLBACK");
    throw err;
  } finally {
    db.release();
  }
}

export async function setUpDatabase(): Promise<void> {
  // Packaged desktop build sets REPLAY_SCHEMA (the bundle has no source tree beside it);
  // in dev the file sits next to this source.
  const schemaSource = process.env.REPLAY_SCHEMA ?? new URL("./schema.sql", import.meta.url);
  const schema = await readFile(schemaSource, "utf8");
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query(schema);
      return;
    } catch (err) {
      // Postgres may still be starting
      const code = (err as { code?: string }).code ?? "";
      if (attempt >= 10 || !["ECONNREFUSED", "ECONNRESET", "57P03", ""].includes(code)) {
        throw new Error(`Can't use the database. Is Docker running, and did you run "docker compose up -d"? (${code || (err as Error).message})`);
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
