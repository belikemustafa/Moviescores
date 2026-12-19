import type { Env } from "./types";

interface MemEntry {
  value: string;
  expiresAt: number;
}

const memCache = new Map<string, MemEntry>();
const MAX_MEM_ENTRIES = 500;

export async function getCached<T>(env: Env, key: string, now = Date.now()): Promise<T | null> {
  const mem = memCache.get(key);
  if (mem) {
    if (mem.expiresAt > now) {
      try {
        return JSON.parse(mem.value) as T;
      } catch {
        memCache.delete(key);
      }
    } else {
      memCache.delete(key);
    }
  }

  if (!env.CACHE_DB) return null;

  try {
    const row = await env.CACHE_DB.prepare(
      "SELECT value, expires_at FROM cache WHERE key = ?1"
    )
      .bind(key)
      .first<{ value: string; expires_at: number }>();

    if (!row || row.expires_at <= now) {
      return null;
    }

    setMem(key, row.value, row.expires_at);
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function setCached(
  env: Env,
  key: string,
  value: unknown,
  ttlSeconds: number,
  now = Date.now()
): Promise<void> {
  const serialized = JSON.stringify(value);
  const expiresAt = now + ttlSeconds * 1000;
  setMem(key, serialized, expiresAt);

  if (!env.CACHE_DB) return;

  try {
    await env.CACHE_DB.prepare(
      "INSERT INTO cache (key, value, expires_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at"
    )
      .bind(key, serialized, expiresAt)
      .run();
  } catch {
    // Non-fatal: cache write errors must never break API responses
  }
}

export async function pruneExpiredCache(env: Env, now = Date.now()): Promise<number> {
  for (const [k, v] of memCache) {
    if (v.expiresAt <= now) memCache.delete(k);
  }
  if (!env.CACHE_DB) return 0;
  try {
    const res = await env.CACHE_DB.prepare("DELETE FROM cache WHERE expires_at <= ?1")
      .bind(now)
      .run();
    return res.meta?.changes ?? 0;
  } catch {
    return 0;
  }
}

export async function isQuotaExhausted(env: Env, provider: string): Promise<boolean> {
  const flag = await getCached<boolean>(env, `quota:${provider}`);
  return flag === true;
}

export async function markQuotaExhausted(
  env: Env,
  provider: string,
  now = Date.now()
): Promise<void> {
  const d = new Date(now);
  const nextMidnightUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5, 0);
  const ttlSeconds = Math.max(300, Math.ceil((nextMidnightUtc - now) / 1000));
  await setCached(env, `quota:${provider}`, true, ttlSeconds, now);
}

function setMem(key: string, value: string, expiresAt: number): void {
  if (memCache.size >= MAX_MEM_ENTRIES) {
    const oldest = memCache.keys().next().value;
    if (oldest) memCache.delete(oldest);
  }
  memCache.set(key, { value, expiresAt });
}

export function clearMemoryCacheForTests(): void {
  memCache.clear();
}
