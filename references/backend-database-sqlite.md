# Backend: SQLite Notes

Load with `backend-database.md` when the database is SQLite.

For a single-node service, an on-device store, or a local tool — not for an
app that will run more than one writer process or instance.

- **Driver (Go):** `modernc.org/sqlite` (pure Go, no CGO, so Windows and cross-compiles just work). Python: the stdlib `sqlite3` / `aiosqlite`.
- **Every connection runs the same pragmas**, set in the DSN or a connect hook, never once at startup: `journal_mode=WAL`, `busy_timeout=5000`, `foreign_keys=ON` (it is **off by default, per connection**), `synchronous=NORMAL`.
- **One writer.** Open a write pool capped at one connection (`db.SetMaxOpenConns(1)`) and a separate read-only pool for readers; start write transactions with `BEGIN IMMEDIATE` (`_txlock=immediate`) so two writers queue instead of failing with `SQLITE_BUSY` on upgrade.
- **`STRICT` tables** (`CREATE TABLE ... ) STRICT;`) so a column only accepts its declared type — without it SQLite stores anything anywhere.
- **Timestamps** are one fixed-width UTC format everywhere (`YYYY-MM-DDTHH:MM:SS.sssZ`) so text comparison and `ORDER BY` are correct. Convert at the repository boundary with one helper; never let the driver pick a format.
- **Named constraints** work inline: `CONSTRAINT UQ_device_public_id UNIQUE (public_id)`, `CONSTRAINT CK_beacon_status CHECK (...)`, `CONSTRAINT FK_device_app_user FOREIGN KEY (...)`; indexes are always `CREATE INDEX IX_...`.
- **Partial unique indexes** for "at most one active row": `CREATE UNIQUE INDEX UX_device_user_id_active ON device (user_id) WHERE status = 'active';`.
- **Idempotent writes:** `INSERT ... ON CONFLICT (...) DO NOTHING / DO UPDATE`, targeting a unique constraint; `UPDATE ... RETURNING` (3.35+) or the affected-row count decides races for conditional updates.
- **Concurrency token:** a `version INTEGER NOT NULL` column, incremented by `UPDATE ... SET version = version + 1 WHERE id = ? AND version = ?`.
- **No database identities** (`backend-setup.md` §4 doesn't apply): access control is the **file's OS permissions** (readable and writable by the service account only). The DB file, `-wal` and `-shm` live outside the web root and outside the repo (`.gitignore` covers `*.db`, `*.db-wal`, `*.db-shm`). Encryption at rest comes from the disk/volume, or SQLCipher when the file itself must be encrypted.
- **Backups** use `VACUUM INTO 'backup.db'` or the online backup API — never a plain file copy of a WAL database while it's open.
- **The local DB file is local dev data:** deleting or recreating it is "Local data loss" under the Environment Restrictions — ask first. Tests use a fresh temp file or `file::memory:?cache=shared` per test, never the dev DB.
