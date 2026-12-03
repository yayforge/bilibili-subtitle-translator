import type { ProviderId } from '../core/types';

export interface CacheEntry {
  key: string;
  value: string;
  updatedAt: number;
}

export interface CacheStats {
  entries: number;
  approxBytes: number;
}

const DB_NAME = 'BilibiliSubtitleTranslatorCache';
const DB_VERSION = 1;
const STORE_NAME = 'translations';
const MAX_ENTRIES = 12_000;

/**
 * Fast non-cryptographic FNV-1a 64-bit-like hex hash (two 32-bit lanes) for cache keys.
 */
export function hashText(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function buildCacheKey(
  providerId: ProviderId,
  targetLang: string,
  originalText: string
): string {
  return `${providerId}|${targetLang.toLowerCase()}|${originalText.length}|${hashText(originalText)}`;
}

export class TranslationCache {
  private memory = new Map<string, CacheEntry>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  private getDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
            store.createIndex('updatedAt', 'updatedAt', { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  async getMany(keys: string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const missing: string[] = [];
    const now = Date.now();

    for (const key of keys) {
      const mem = this.memory.get(key);
      if (mem) {
        mem.updatedAt = now;
        found.set(key, mem.value);
      } else {
        missing.push(key);
      }
    }

    if (missing.length === 0) return found;

    const db = await this.getDb();
    if (!db) return found;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        let remaining = missing.length;

        for (const key of missing) {
          const req = store.get(key);
          req.onsuccess = () => {
            const entry = req.result as CacheEntry | undefined;
            if (entry && typeof entry.value === 'string') {
              found.set(key, entry.value);
              this.memory.set(key, { ...entry, updatedAt: now });
            }
            if (--remaining === 0) resolve();
          };
          req.onerror = () => {
            if (--remaining === 0) resolve();
          };
        }
      } catch {
        resolve();
      }
    });

    return found;
  }

  async setMany(entries: Array<{ key: string; value: string }>): Promise<void> {
    if (entries.length === 0) return;
    const now = Date.now();

    for (const item of entries) {
      this.memory.set(item.key, { key: item.key, value: item.value, updatedAt: now });
    }
    this.trimMemory();

    const db = await this.getDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const item of entries) {
          store.put({ key: item.key, value: item.value, updatedAt: now } satisfies CacheEntry);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });

    void this.evictDbIfNeeded(db);
  }

  async getStats(): Promise<CacheStats> {
    const db = await this.getDb();
    if (!db) {
      let approxBytes = 0;
      for (const e of this.memory.values()) {
        approxBytes += (e.key.length + e.value.length) * 2;
      }
      return { entries: this.memory.size, approxBytes };
    }

    return new Promise<CacheStats>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        let entries = 0;
        let approxBytes = 0;
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            const val = cursor.value as CacheEntry;
            entries++;
            approxBytes += (val.key.length + val.value.length) * 2;
            cursor.continue();
          } else {
            resolve({ entries, approxBytes });
          }
        };
        req.onerror = () => resolve({ entries: this.memory.size, approxBytes: 0 });
      } catch {
        resolve({ entries: this.memory.size, approxBytes: 0 });
      }
    });
  }

  async clear(): Promise<void> {
    this.memory.clear();
    const db = await this.getDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private trimMemory(): void {
    if (this.memory.size <= 3000) return;
    const sorted = Array.from(this.memory.values()).sort((a, b) => a.updatedAt - b.updatedAt);
    const toRemove = sorted.length - 2500;
    for (let i = 0; i < toRemove; i++) {
      this.memory.delete(sorted[i].key);
    }
  }

  private async evictDbIfNeeded(db: IDBDatabase): Promise<void> {
    try {
      const count = await new Promise<number>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).count();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(0);
      });
      if (count <= this.maxEntries) return;

      const excess = count - Math.floor(this.maxEntries * 0.85);
      await new Promise<void>((resolve) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const idx = tx.objectStore(STORE_NAME).index('updatedAt');
        let deleted = 0;
        const req = idx.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor && deleted < excess) {
            cursor.delete();
            deleted++;
            cursor.continue();
          } else {
            resolve();
          }
        };
        req.onerror = () => resolve();
      });
    } catch {
      // Non-critical maintenance failure
    }
  }
}
