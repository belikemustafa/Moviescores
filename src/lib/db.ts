export interface RatingRecord {
  tmdbId: number;
  imdbId: string | null;
  title: string;
  year: number | null;
  rating: number | null; // 0..5 in 0.5 increments; null = deleted tombstone
  ratedAt: string; // ISO
  updatedAt: string; // ISO — used for sync merge
  posterPath?: string | null;
  genreIds?: number[];
  tmdbScore?: number | null;
  customScores?: Record<string, number>;
}

const DB_NAME = "score-this-db";
const DB_VERSION = 1;
const STORE_RATINGS = "ratings";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RATINGS)) {
        db.createObjectStore(STORE_RATINGS, { keyPath: "tmdbId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB unavailable"));
  });
}

export function isValidHalfStepRating(val: number): boolean {
  return Number.isFinite(val) && val >= 0 && val <= 5 && Math.round(val * 2) === val * 2;
}

export async function getAllRecords(): Promise<RatingRecord[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RATINGS, "readonly");
    const req = tx.objectStore(STORE_RATINGS).getAll();
    req.onsuccess = () => resolve((req.result as RatingRecord[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

export async function getActiveRatings(): Promise<RatingRecord[]> {
  const all = await getAllRecords();
  return all.filter((r) => r.rating !== null);
}

export async function getRecord(tmdbId: number): Promise<RatingRecord | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RATINGS, "readonly");
    const req = tx.objectStore(STORE_RATINGS).get(tmdbId);
    req.onsuccess = () => resolve((req.result as RatingRecord | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function putRecord(record: RatingRecord): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RATINGS, "readwrite");
    tx.objectStore(STORE_RATINGS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function putRecordsBatch(records: RatingRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_RATINGS, "readwrite");
    const store = tx.objectStore(STORE_RATINGS);
    for (const rec of records) {
      store.put(rec);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function saveMovieRating(
  movie: {
    tmdbId: number;
    imdbId: string | null;
    title: string;
    year: number | null;
    posterPath?: string | null;
    genreIds?: number[];
    tmdbScore?: number | null;
  },
  rating: number | null
): Promise<RatingRecord> {
  if (rating !== null && !isValidHalfStepRating(rating)) {
    throw new Error("Rating must be between 0 and 5 in 0.5 increments");
  }
  const existing = await getRecord(movie.tmdbId);
  const now = new Date().toISOString();
  const next: RatingRecord = {
    tmdbId: movie.tmdbId,
    imdbId: movie.imdbId ?? existing?.imdbId ?? null,
    title: movie.title,
    year: movie.year ?? existing?.year ?? null,
    rating,
    ratedAt: existing?.ratedAt ?? now,
    updatedAt: now,
    posterPath: movie.posterPath !== undefined ? movie.posterPath : existing?.posterPath ?? null,
    genreIds: movie.genreIds !== undefined ? movie.genreIds : existing?.genreIds,
    tmdbScore: movie.tmdbScore !== undefined ? movie.tmdbScore : existing?.tmdbScore ?? null,
    customScores: existing?.customScores,
  };
  await putRecord(next);
  return next;
}

export async function saveCustomSourceScore(
  movie: {
    tmdbId: number;
    imdbId: string | null;
    title: string;
    year: number | null;
    posterPath?: string | null;
    genreIds?: number[];
    tmdbScore?: number | null;
  },
  sourceId: string,
  value: number | null
): Promise<RatingRecord> {
  const existing = await getRecord(movie.tmdbId);
  const now = new Date().toISOString();
  const scores: Record<string, number> = { ...(existing?.customScores ?? {}) };
  if (value === null) {
    delete scores[sourceId];
  } else {
    scores[sourceId] = value;
  }
  const next: RatingRecord = {
    tmdbId: movie.tmdbId,
    imdbId: movie.imdbId ?? existing?.imdbId ?? null,
    title: movie.title,
    year: movie.year ?? existing?.year ?? null,
    rating: existing?.rating ?? null,
    ratedAt: existing?.ratedAt ?? now,
    updatedAt: now,
    posterPath: movie.posterPath ?? existing?.posterPath ?? null,
    genreIds: movie.genreIds ?? existing?.genreIds,
    tmdbScore: movie.tmdbScore ?? existing?.tmdbScore ?? null,
    customScores: Object.keys(scores).length > 0 ? scores : undefined,
  };
  await putRecord(next);
  return next;
}

/**
 * Last-write-wins merge by tmdbId using updatedAt ISO timestamps.
 * Tombstones (rating: null) win if their updatedAt is newer.
 */
export function mergeRatingRecords(
  local: RatingRecord[],
  remote: RatingRecord[]
): RatingRecord[] {
  const byId = new Map<number, RatingRecord>();
  for (const r of local) {
    byId.set(r.tmdbId, r);
  }
  for (const r of remote) {
    const cur = byId.get(r.tmdbId);
    if (!cur) {
      byId.set(r.tmdbId, r);
      continue;
    }
    const curTime = Date.parse(cur.updatedAt) || 0;
    const remTime = Date.parse(r.updatedAt) || 0;
    if (remTime > curTime) {
      byId.set(r.tmdbId, {
        ...r,
        posterPath: r.posterPath ?? cur.posterPath,
        genreIds: r.genreIds ?? cur.genreIds,
        tmdbScore: r.tmdbScore ?? cur.tmdbScore,
      });
    } else if (curTime === remTime) {
      // Deterministic tie-breaker: preserve non-null rating or merged custom scores
      byId.set(r.tmdbId, {
        ...cur,
        customScores:
          cur.customScores || r.customScores
            ? { ...(r.customScores ?? {}), ...(cur.customScores ?? {}) }
            : undefined,
      });
    }
  }
  return Array.from(byId.values());
}
