import { createRequire } from 'node:module';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

// Loaded at run time, not with a static import: a static import of node:sqlite makes the whole
// bundle fail to load on a Node.js without that module, before runtimeGuard.ts can explain why.
const sqlite = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

export type SqlParam = SQLInputValue;

export class SqliteDb {
  readonly db: DatabaseSync;
  readonly filePath: string;
  private inTx = false;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.db = new sqlite.DatabaseSync(filePath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: SqlParam[] = []): { changes: number | bigint; lastInsertRowid: number | bigint } {
    const stmt = this.db.prepare(sql);
    return stmt.run(...params);
  }

  get<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): T | undefined {
    const stmt = this.db.prepare(sql);
    return stmt.get(...params) as T | undefined;
  }

  all<T extends Record<string, unknown>>(sql: string, params: SqlParam[] = []): T[] {
    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as T[];
  }

  transaction<T>(fn: () => T): T {
    if (this.inTx) {
      return fn();
    }
    this.inTx = true;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error after original failure
      }
      throw err;
    } finally {
      this.inTx = false;
    }
  }

  close(): void {
    this.db.close();
  }
}
