const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' https://accounts.google.com/gsi/client",
  "style-src 'self' https://fonts.googleapis.com",
  "img-src 'self' https://image.tmdb.org data:",
  "font-src 'self' https://fonts.gstatic.com",
  "connect-src 'self' https://www.googleapis.com https://accounts.google.com",
  "frame-src https://accounts.google.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

export function applySecurityHeaders(headers: Headers): void {
  headers.set("Content-Security-Policy", CSP_HEADER);
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
}

export function jsonResponse(
  data: unknown,
  status = 200,
  cacheControl = "private, no-store"
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheControl,
  });
  applySecurityHeaders(headers);
  return new Response(JSON.stringify(data), { status, headers });
}

export function errorResponse(status: number, message: string): Response {
  return jsonResponse({ error: message }, status, "no-store");
}

// --- Strict input validators ---

export function validateQuery(raw: string | null): string | null {
  if (!raw) return null;
  // Strip control characters and collapse whitespace
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/\s+/g, " ");
  if (cleaned.length < 1 || cleaned.length > 100) return null;
  return cleaned;
}

export function validatePage(raw: string | null): number {
  if (!raw) return 1;
  if (!/^\d{1,2}$/.test(raw)) return 1;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 50 ? n : 1;
}

export function validateTmdbId(raw: string | null | undefined): number | null {
  if (!raw || !/^\d{1,9}$/.test(raw)) return null;
  const n = Number.parseInt(raw, 10);
  return n >= 1 && n <= 999_999_999 ? n : null;
}

export function validateTmdbIdList(raw: string | null, maxCount = 4): number[] | null {
  if (!raw) return null;
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > maxCount) return null;
  const ids: number[] = [];
  const seen = new Set<number>();
  for (const p of parts) {
    const id = validateTmdbId(p);
    if (id === null) return null;
    if (!seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

export function validateImdbIdList(raw: string | null, maxCount = 100): string[] | null {
  if (!raw) return null;
  const parts = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0 || parts.length > maxCount) return null;
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const p of parts) {
    if (!/^tt\d{7,9}$/.test(p)) return null;
    if (!seen.has(p)) {
      seen.add(p);
      ids.push(p);
    }
  }
  return ids;
}

// --- Defense-in-depth in-isolate sliding-window rate limiter ---

interface Bucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5_000;

export function checkRateLimit(
  ip: string,
  bucketPrefix: string,
  limit: number,
  windowMs = 60_000,
  now = Date.now()
): { allowed: boolean; retryAfterSec: number } {
  const key = `${bucketPrefix}:${ip}`;
  const existing = rateBuckets.get(key);

  if (!existing || existing.resetAt <= now) {
    if (rateBuckets.size >= MAX_BUCKETS) {
      // Evict expired entries first, else clear oldest
      for (const [k, v] of rateBuckets) {
        if (v.resetAt <= now) rateBuckets.delete(k);
      }
      if (rateBuckets.size >= MAX_BUCKETS) {
        const firstKey = rateBuckets.keys().next().value;
        if (firstKey) rateBuckets.delete(firstKey);
      }
    }
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function resetRateLimiterForTests(): void {
  rateBuckets.clear();
}
