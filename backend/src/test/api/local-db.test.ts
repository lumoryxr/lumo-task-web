/**
 * Desktop (local SQLite file) database mode.
 *
 * The Windows app's first launch looked frozen after the installer's Finish:
 * the window waits for the bundled backend, which runs ~140 schema writes on a
 * fresh database before it listens. In SQLite's default rollback-journal mode
 * every one of those auto-commits creates, fsyncs and deletes a `-journal`
 * file — the slowest thing you can do on NTFS with real-time antivirus
 * scanning. Local mode therefore runs in WAL mode: a commit appends to one
 * long-lived `-wal` file instead.
 */
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function bootLocal(dbPath: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, LUMO_DB_PATH: dbPath };
  delete env.TURSO_DATABASE_URL;
  delete env.TURSO_SYNC_URL;
  const r = spawnSync(process.execPath, ["--import", "tsx/esm", "src/test/fixtures/local-journal-mode.ts"], {
    env,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as { mode: string; tables: number; firstMs: number };
}

describe("local (desktop) database file", () => {
  test("runs in WAL journal mode after boot, and stays usable across reboots", () => {
    const dir = mkdtempSync(join(tmpdir(), "lumo-local-db-"));
    try {
      const dbPath = join(dir, "lumo.db");
      const first = bootLocal(dbPath);
      assert.equal(first.mode, "wal");
      assert.ok(first.tables > 10, "schema created");
      // A second launch on the same file keeps WAL and the schema.
      const second = bootLocal(dbPath);
      assert.equal(second.mode, "wal");
      assert.equal(second.tables, first.tables);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
