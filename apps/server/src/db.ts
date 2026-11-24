import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

/**
 * SQLite via sql.js (WebAssembly): no native build step, so it runs on any
 * host with Node. The whole database lives in memory and is flushed to disk
 * shortly after every write. Fine for a hobby-sized player base.
 */
export class Db {
  private saveTimer: NodeJS.Timeout | null = null;

  private constructor(
    private readonly sql: Database,
    private readonly file: string | null,
  ) {}

  /** `file = null` gives a throwaway in-memory database (tests). */
  static async open(file: string | null): Promise<Db> {
    const SQL = await initSqlJs();
    const bytes = file && fs.existsSync(file) ? fs.readFileSync(file) : undefined;
    const db = new Db(new SQL.Database(bytes), file);
    db.migrate();
    return db;
  }

  private migrate() {
    this.sql.run(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        username    TEXT UNIQUE COLLATE NOCASE,
        name        TEXT NOT NULL,
        pass_hash   TEXT,
        is_guest    INTEGER NOT NULL DEFAULT 1,
        created_at  INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash  TEXT PRIMARY KEY,
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at  INTEGER NOT NULL,
        last_seen   INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS stats (
        user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        game        TEXT NOT NULL,
        rounds      INTEGER NOT NULL DEFAULT 0,
        wins        INTEGER NOT NULL DEFAULT 0,
        tongits     INTEGER NOT NULL DEFAULT 0,
        fights_won  INTEGER NOT NULL DEFAULT 0,
        burned      INTEGER NOT NULL DEFAULT 0,
        points      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (user_id, game)
      );
    `);
  }

  all<T>(query: string, params: SqlValue[] = []): T[] {
    const stmt = this.sql.prepare(query);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) rows.push(stmt.getAsObject() as T);
      return rows;
    } finally {
      stmt.free();
    }
  }

  get<T>(query: string, params: SqlValue[] = []): T | undefined {
    return this.all<T>(query, params)[0];
  }

  /** Run a write. Returns the last inserted row id. */
  run(query: string, params: SqlValue[] = []): number {
    this.sql.run(query, params);
    this.scheduleSave();
    const row = this.sql.exec('SELECT last_insert_rowid()')[0];
    return Number(row?.values[0]?.[0] ?? 0);
  }

  private scheduleSave() {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.saveNow(), 1000);
  }

  /** Write atomically: temp file then rename, so a crash never leaves half a database. */
  saveNow() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, this.sql.export());
    fs.renameSync(tmp, this.file);
  }
}
