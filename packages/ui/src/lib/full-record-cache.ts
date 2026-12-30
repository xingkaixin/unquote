import type { JsonlRecord } from "@unquote/core";

export const fullRecordCacheBytesLimit = 32 * 1024 * 1024;

const fullRecordCacheCountLimit = 500;

interface CachedRecord {
  record: JsonlRecord;
  bytes: number;
}

export type FullRecordCacheEntries = ReadonlyMap<number, CachedRecord>;

export interface FullRecordStore {
  readonly size: number;
  readonly bytes: number;
  has: (lineNumber: number) => boolean;
  get: (lineNumber: number) => JsonlRecord | undefined;
  add: (records: Iterable<JsonlRecord>) => boolean;
}

const cachedByteTotals = new WeakMap<FullRecordCacheEntries, number>();

// Estimate the retained tree, including rawString and truncated lossless values.
// Object/property allowances and UTF-16 strings deliberately overcount sharing;
// this is a cache admission budget, not a measurement of the engine's heap.
const estimateRecordBytes = (record: JsonlRecord) => {
  let bytes = 0;
  const pending: unknown[] = [record];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === "string") {
      bytes += 24 + value.length * 2;
    } else if (Array.isArray(value)) {
      bytes += 64;
      for (let index = 0; index < value.length; index += 1) {
        bytes += 32;
        if (bytes > fullRecordCacheBytesLimit) return fullRecordCacheBytesLimit + 1;
        pending.push(value[index]);
      }
    } else if (value && typeof value === "object") {
      bytes += 64;
      for (const key in value) {
        if (!Object.hasOwn(value, key)) continue;
        bytes += 32 + key.length * 2;
        if (bytes > fullRecordCacheBytesLimit) return fullRecordCacheBytesLimit + 1;
        // oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type -- SAFETY: The object branch enumerates only own JSON fields; each value is classified on the next iteration.
        pending.push((value as Record<string, unknown>)[key]);
      }
    } else {
      bytes += 8;
    }
    if (bytes > fullRecordCacheBytesLimit) return fullRecordCacheBytesLimit + 1;
  }
  return bytes;
};

const evictOldest = (entries: Map<number, CachedRecord>, totalBytes: number) => {
  let bytes = totalBytes;
  // Keep one oversized record usable until another record is requested.
  while (
    entries.size > 1 &&
    (entries.size > fullRecordCacheCountLimit || bytes > fullRecordCacheBytesLimit)
  ) {
    const oldest = entries.entries().next().value!;
    entries.delete(oldest[0]);
    bytes -= oldest[1].bytes;
  }
  return bytes;
};

export const createFullRecordStore = (): FullRecordStore => {
  const entries = new Map<number, CachedRecord>();
  let totalBytes = 0;

  return {
    get size() {
      return entries.size;
    },
    get bytes() {
      return totalBytes;
    },
    has: (lineNumber) => entries.has(lineNumber),
    get: (lineNumber) => entries.get(lineNumber)?.record,
    add(records) {
      let changed = false;
      for (const record of records) {
        if (entries.has(record.lineNumber)) continue;
        const entry = { record, bytes: estimateRecordBytes(record) };
        entries.set(record.lineNumber, entry);
        totalBytes = evictOldest(entries, totalBytes + entry.bytes);
        changed = true;
      }
      return changed;
    },
  };
};

export const cacheFullRecords = (
  current: FullRecordCacheEntries,
  records: Iterable<JsonlRecord>,
): FullRecordCacheEntries => {
  let next: Map<number, CachedRecord> | undefined;
  let bytes = cachedByteTotals.get(current);

  for (const record of records) {
    if ((next ?? current).has(record.lineNumber)) continue;
    if (bytes === undefined) {
      bytes = 0;
      for (const entry of current.values()) bytes += entry.bytes;
    }
    next ??= new Map(current);
    const entry = { record, bytes: estimateRecordBytes(record) };
    next.set(record.lineNumber, entry);
    bytes = evictOldest(next, bytes + entry.bytes);
  }

  if (next) {
    cachedByteTotals.set(next, bytes ?? 0);
    return next;
  }
  return current;
};
