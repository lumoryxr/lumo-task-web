const fs = require("fs");

/**
 * SQLite sidecar files that belong to a database file. The desktop database
 * runs in WAL mode (backend `prepareLocalDatabase`), so recent commits can sit
 * in `<db>-wal` until SQLite checkpoints them into `<db>`; `<db>-shm` is only
 * an index of that WAL and is rebuilt on open.
 */
const DB_SIDECARS = ["-wal", "-shm"];

/**
 * Copy a database to a new path, WAL included, for "move my database". Call it
 * only while no process has the source open (the backend is stopped first), so
 * the main file and its WAL are a consistent pair. Stale sidecars already at
 * the destination are removed first: SQLite would otherwise try to pair a
 * foreign WAL with the copied file. The source is left in place as a backup.
 */
function copyDatabaseFiles(fromDbPath, toDbPath) {
  for (const suffix of DB_SIDECARS) {
    fs.rmSync(toDbPath + suffix, { force: true });
  }
  fs.copyFileSync(fromDbPath, toDbPath);
  const wal = fromDbPath + "-wal";
  if (fs.existsSync(wal)) fs.copyFileSync(wal, toDbPath + "-wal");
}

module.exports = { DB_SIDECARS, copyDatabaseFiles };
