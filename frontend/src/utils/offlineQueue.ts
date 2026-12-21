/**
 * Lightweight IndexedDB queue for offline reading progress & annotation edits.
 * Distinguishes: local | pending | synced | conflict.
 */
export type SyncState = "local" | "pending" | "synced" | "conflict";

export interface OfflineMutation {
  id: string;
  kind: "progress" | "annotation_patch";
  targetId: string;
  payload: Record<string, unknown>;
  createdAt: number;
  baseUpdatedAt?: string;
}

const DB_NAME = "ear_offline_v1";
const STORE_NAME = "mutations";

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function deepMergePatch(
  base: Record<string, unknown>,
  incoming: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(incoming)) {
    const prev = out[k];
    if (
      v &&
      typeof v === "object" &&
      !Array.isArray(v) &&
      prev &&
      typeof prev === "object" &&
      !Array.isArray(prev)
    ) {
      out[k] = deepMergePatch(prev as Record<string, unknown>, v as Record<string, unknown>);
    } else {
      out[k] = v;
    }
  }
  return out;
}

// Return the exact snapshot committed by this transaction, including older unsent fields.
export async function enqueueOfflineMutation(mutation: OfflineMutation): Promise<OfflineMutation | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<OfflineMutation | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      let saved = mutation;
      if (mutation.kind === "annotation_patch") {
        const stableId = `ann:${mutation.targetId}`;
        const getReq = store.get(stableId);
        getReq.onsuccess = () => {
          const existing = getReq.result as OfflineMutation | undefined;
          saved = existing
            ? {
                ...existing,
                id: stableId,
                payload: deepMergePatch(existing.payload, mutation.payload),
                // Preserve original baseUpdatedAt so single-device edits never self-conflict
                baseUpdatedAt: existing.baseUpdatedAt ?? mutation.baseUpdatedAt,
                createdAt: mutation.createdAt,
              }
            : { ...mutation, id: stableId };
          store.put(saved);
        };
      } else {
        store.put(mutation);
      }
      tx.oncomplete = () => resolve(saved);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).finally(() => db.close());
}

export async function listOfflineMutations(): Promise<OfflineMutation[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise<OfflineMutation[]>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as OfflineMutation[];
        rows.sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  }).finally(() => db.close());
}

export async function getOfflineMutation(id: string): Promise<OfflineMutation | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<OfflineMutation | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as OfflineMutation | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).finally(() => db.close());
}

// A retry or another tab may have replaced this key while the request was in flight.
export async function removeOfflineMutation(sent: OfflineMutation): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(sent.id);
      let removed = false;
      req.onsuccess = () => {
        const current = req.result as OfflineMutation | undefined;
        if (current && current.createdAt === sent.createdAt &&
            current.baseUpdatedAt === sent.baseUpdatedAt &&
            JSON.stringify(current.payload) === JSON.stringify(sent.payload)) {
          store.delete(sent.id);
          removed = true;
        }
      };
      tx.oncomplete = () => resolve(removed);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  }).finally(() => db.close());
}

export async function getOfflineBookCacheInfo(
  bookId: string,
  chapterCount: number,
  needsReaderChapters = false
): Promise<{
  cachedChapters: number;
  cachedReaderChapters: number;
  hasEpub: boolean;
  hasMeta: boolean;
  approxBytes: number;
  isComplete: boolean;
}> {
  if (typeof caches === "undefined") {
    return {
      cachedChapters: 0,
      cachedReaderChapters: 0,
      hasEpub: false,
      hasMeta: false,
      approxBytes: 0,
      isComplete: false,
    };
  }
  try {
    const cache = await caches.open("ear-pwa-v2");
    const keys = await cache.keys();
    const seenChapterPaths = new Set<string>();
    const seenReaderPaths = new Set<string>();
    let hasEpub = false;
    let hasMeta = false;
    let approxBytes = 0;
    const chRe = new RegExp(`/api/books/${bookId}/study-pack/chapters/(\\d+)$`);
    const readerChRe = new RegExp(`/api/books/${bookId}/reader/chapters/(\\d+)$`);
    for (const req of keys) {
      const path = new URL(req.url).pathname;
      const isEpub = path === `/api/books/${bookId}/epub`;
      const isMeta = path === `/api/books/${bookId}/reader/meta`;
      const chMatch = chRe.exec(path);
      const readerChMatch = readerChRe.exec(path);
      if (!isEpub && !isMeta && !chMatch && !readerChMatch) continue;
      const resp = await cache.match(req);
      if (!resp || !resp.ok) continue;
      if (isEpub) hasEpub = true;
      else if (isMeta) hasMeta = true;
      else if (chMatch) seenChapterPaths.add(chMatch[1]);
      else if (readerChMatch) {
        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("text/html")) {
          seenReaderPaths.add(readerChMatch[1]);
        } else {
          continue;
        }
      }
      const cl = resp.headers.get("content-length");
      if (cl) {
        approxBytes += Number(cl) || 0;
      } else {
        try {
          approxBytes += (await resp.clone().blob()).size;
        } catch {
          // ignore size calculation failure
        }
      }
    }
    const cachedChapters = Math.min(seenChapterPaths.size, chapterCount || seenChapterPaths.size);
    const cachedReaderChapters = Math.min(seenReaderPaths.size, chapterCount || seenReaderPaths.size);
    const isComplete =
      hasEpub &&
      hasMeta &&
      chapterCount > 0 &&
      cachedChapters >= chapterCount &&
      (!needsReaderChapters || cachedReaderChapters >= chapterCount);
    return {
      cachedChapters,
      cachedReaderChapters,
      hasEpub,
      hasMeta,
      approxBytes,
      isComplete,
    };
  } catch {
    return {
      cachedChapters: 0,
      cachedReaderChapters: 0,
      hasEpub: false,
      hasMeta: false,
      approxBytes: 0,
      isComplete: false,
    };
  }
}

export async function clearOfflineBookCache(bookId: string): Promise<void> {
  if (typeof caches === "undefined") return;
  try {
    const cache = await caches.open("ear-pwa-v2");
    const keys = await cache.keys();
    const prefix = `/api/books/${bookId}/`;
    await Promise.all(
      keys
        .filter((req) => new URL(req.url).pathname.startsWith(prefix))
        .map((req) => cache.delete(req))
    );
  } catch {
    // ignore
  }
}
