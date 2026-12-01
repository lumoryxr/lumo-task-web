/**
 * Moving the desktop database (electron/dbFiles.cjs).
 *
 * The local database runs in SQLite WAL mode, so recent writes can still live
 * in the `<db>-wal` sidecar rather than in `<db>` itself. Moving the database
 * must carry the sidecar along, or the newest tasks would be lost; and a stale
 * sidecar already sitting at the destination must not be paired with the
 * copied file.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { copyDatabaseFiles, DB_SIDECARS } = require("../../../electron/dbFiles.cjs") as {
  copyDatabaseFiles: (from: string, to: string) => void;
  DB_SIDECARS: string[];
};

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "lumo-dbfiles-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("copyDatabaseFiles", () => {
  it("copies the database and its WAL sidecar", () => {
    const from = join(dir, "a", "lumo.db");
    const to = join(dir, "b", "lumo.db");
    mkdirSync(join(dir, "a"));
    mkdirSync(join(dir, "b"));
    writeFileSync(from, "main");
    writeFileSync(`${from}-wal`, "recent writes");
    copyDatabaseFiles(from, to);
    expect(readFileSync(to, "utf8")).toBe("main");
    expect(readFileSync(`${to}-wal`, "utf8")).toBe("recent writes");
    // The source stays as a safety copy.
    expect(existsSync(from)).toBe(true);
  });

  it("works for a database with no sidecar, and clears stale sidecars at the destination", () => {
    const from = join(dir, "lumo.db");
    const toDir = join(dir, "dest");
    mkdirSync(toDir);
    const to = join(toDir, "lumo.db");
    writeFileSync(from, "main");
    writeFileSync(`${to}-wal`, "someone else's wal");
    writeFileSync(`${to}-shm`, "stale index");
    copyDatabaseFiles(from, to);
    expect(readFileSync(to, "utf8")).toBe("main");
    expect(existsSync(`${to}-wal`)).toBe(false);
    expect(existsSync(`${to}-shm`)).toBe(false);
  });

  it("knows the SQLite sidecar names", () => {
    expect(DB_SIDECARS).toEqual(["-wal", "-shm"]);
  });
});
