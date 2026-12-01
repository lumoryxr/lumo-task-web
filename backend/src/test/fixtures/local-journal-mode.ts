/**
 * Child-process fixture for local-db.test.ts: runs the migrations against the
 * local SQLite file named by LUMO_DB_PATH (desktop mode — no Turso env) and
 * prints the resulting journal mode plus how long two boots took.
 */
import { db } from "../../db/client.js";
import { runMigrations } from "../../db/migrate.js";

const t0 = performance.now();
await runMigrations();
const firstMs = performance.now() - t0;
await runMigrations();
const mode = (await db.execute("PRAGMA journal_mode")).rows[0]?.journal_mode;
const count = (await db.execute("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'")).rows[0]?.n;
process.stdout.write(JSON.stringify({ mode, tables: Number(count), firstMs: Math.round(firstMs) }));
