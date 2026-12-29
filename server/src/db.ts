import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { serverLog } from './debugLog.ts';

let cacheHitCount = 0;

const SERVER_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_DB_PATH = resolve(SERVER_DIR, 'data', 'movify.db');

type Migration = {
  version: number;
  sql: string;
};

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS taste (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        value TEXT NOT NULL,
        normalized_value TEXT NOT NULL,
        title_ref TEXT,
        strength TEXT NOT NULL DEFAULT 'usually',
        source TEXT NOT NULL DEFAULT 'said',
        quote TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_taste_norm ON taste (normalized_value);
      CREATE INDEX IF NOT EXISTS idx_taste_title_ref ON taste (title_ref);
      CREATE INDEX IF NOT EXISTS idx_taste_kind ON taste (kind);

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages (conversation_id, created_at);

      CREATE TABLE IF NOT EXISTS cache (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_cache_expires ON cache (expires_at);
    `,
  },
  {
    version: 2,
    sql: `
      ALTER TABLE messages ADD COLUMN web_tainted INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 3,
    sql: `
      ALTER TABLE taste ADD COLUMN reason TEXT;
    `,
  },
];

export function openDatabase(dbPath: string = DEFAULT_DB_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrateDatabase(db);
  return db;
}

function migrateDatabase(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: number }>;
  const applied = new Set(appliedRows.map((row) => row.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.exec(migration.sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        migration.version,
        Date.now(),
      );
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

export function cacheGet<T>(db: DatabaseSync, key: string, now: number = Date.now()): T | undefined {
  const row = db
    .prepare('SELECT value, expires_at FROM cache WHERE key = ?')
    .get(key) as { value: string; expires_at: number } | undefined;

  if (!row) return undefined;
  if (row.expires_at <= now) {
    db.prepare('DELETE FROM cache WHERE key = ?').run(key);
    return undefined;
  }

  if (++cacheHitCount >= 50) { serverLog('cache.hits-summary', { hits: cacheHitCount }); cacheHitCount = 0; }
  try {
    return JSON.parse(row.value) as T;
  } catch {
    db.prepare('DELETE FROM cache WHERE key = ?').run(key);
    return undefined;
  }
}

export function cacheSet(
  db: DatabaseSync,
  key: string,
  value: unknown,
  ttlMs: number,
  now: number = Date.now(),
): void {
  const expiresAt = now + ttlMs;
  db.prepare(
    `INSERT INTO cache (key, value, expires_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`,
  ).run(key, JSON.stringify(value), expiresAt);
}

export function pruneExpiredCache(db: DatabaseSync, now: number = Date.now()): number {
  const result = db.prepare('DELETE FROM cache WHERE expires_at <= ?').run(now);
  return Number(result.changes);
}
