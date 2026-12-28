import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const DEFAULT_PATH = join(import.meta.dirname, '..', 'cache.sqlite')

const database = new DatabaseSync(process.env.MUSIC_AGENT_CACHE ?? DEFAULT_PATH, { timeout: 2_000 })
database.exec(
  'CREATE TABLE IF NOT EXISTS cache (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at INTEGER NOT NULL) STRICT',
)
database.prepare('DELETE FROM cache WHERE expires_at <= ?').run(Date.now())

const select = database.prepare('SELECT value FROM cache WHERE key = ? AND expires_at > ?')
const upsert = database.prepare('INSERT OR REPLACE INTO cache (key, value, expires_at) VALUES (?, ?, ?)')

export const readCache = (key: string): unknown => {
  const row = select.get(key, Date.now())
  return row === undefined ? undefined : JSON.parse(String(row.value))
}

export const writeCache = (key: string, value: unknown, ttlMs: number): void => {
  upsert.run(key, JSON.stringify(value), Date.now() + ttlMs)
}
