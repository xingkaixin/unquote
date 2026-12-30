import { utf8ByteLength } from "./copy-limits";
import { drainJsonlLines } from "./jsonl-lines";

const lineCheckpointLimit = 64;

const checkpointByteBucketCount = lineCheckpointLimit - 1;

const initialExactOffsetCapacity = 256;

const maxUint32Offset = 0xffff_ffff;

const gapCoalesceBytes = 64 * 1024;

export interface LineCheckpoint {
  lineNumber: number;
  byteOffset: number;
}

export interface JsonlLineIndexSnapshot {
  offsets: Uint32Array | Float64Array;
  complete: boolean;
  unicodeEscapeTracked: boolean;
  unicodeEscapeLines: Uint32Array | null;
}

const growOffsets = (
  current: Uint32Array | Float64Array,
  minCapacity: number,
  useUint32: boolean,
): Uint32Array | Float64Array => {
  let nextCapacity = current.length;
  while (nextCapacity < minCapacity) {
    nextCapacity *= 2;
  }
  const next = useUint32 ? new Uint32Array(nextCapacity) : new Float64Array(nextCapacity);
  next.set(current);
  return next;
};

const containsSortedUint32 = (sorted: ArrayLike<number>, target: number) => {
  let low = 0;
  let high = sorted.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const candidate = sorted[mid]!;
    if (candidate === target) {
      return true;
    }
    if (candidate < target) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return false;
};

interface PlannedReadRange {
  startLine: number;
  startByte: number;
  endByte: number | null;
  lineNumbers: Set<number>;
}

export class JsonlLineIndex {
  private readonly fileSize: number;
  private readonly byteBucketSize: number;
  private readonly useUint32: boolean;
  private readonly checkpointsByBucket = new Map<number, LineCheckpoint>();
  private exactOffsets: Uint32Array | Float64Array;
  private exactCount = 1;
  private frontierLineNumber = 1;
  private frontierByteOffset = 0;
  private complete = false;
  private unicodeEscapeTracked = false;
  private unicodeEscapeLines: number[] | Uint32Array | null = null;

  constructor(fileSize: number) {
    this.fileSize = Math.max(0, fileSize);
    this.byteBucketSize = Math.max(1, Math.ceil(this.fileSize / checkpointByteBucketCount));
    this.useUint32 = this.fileSize <= maxUint32Offset;
    this.exactOffsets = this.useUint32
      ? new Uint32Array(initialExactOffsetCapacity)
      : new Float64Array(initialExactOffsetCapacity);
    this.exactOffsets[0] = 0;
  }

  isComplete() {
    return this.complete;
  }

  hasUnicodeEscapeAt(lineNumber: number): boolean | null {
    if (!this.unicodeEscapeTracked) {
      return null;
    }
    if (!this.unicodeEscapeLines || this.unicodeEscapeLines.length === 0) {
      return false;
    }
    return containsSortedUint32(this.unicodeEscapeLines, lineNumber);
  }

  markLineHasUnicodeEscape(lineNumber: number) {
    if (this.unicodeEscapeLines === null) {
      this.unicodeEscapeLines = [lineNumber];
      return;
    }
    if (
      Array.isArray(this.unicodeEscapeLines) &&
      this.unicodeEscapeLines[this.unicodeEscapeLines.length - 1] !== lineNumber
    ) {
      this.unicodeEscapeLines.push(lineNumber);
    }
  }

  markComplete(unicodeEscapeTracked: boolean) {
    this.complete = true;
    if (unicodeEscapeTracked) {
      this.unicodeEscapeTracked = true;
      if (Array.isArray(this.unicodeEscapeLines)) {
        this.unicodeEscapeLines =
          this.unicodeEscapeLines.length > 0 ? Uint32Array.from(this.unicodeEscapeLines) : null;
      }
    }
  }

  scanRange(
    firstLine: number,
    lastLine: number,
  ): { start: LineCheckpoint; end: LineCheckpoint | null } {
    let start: LineCheckpoint;
    if (firstLine >= 1 && firstLine <= this.exactCount) {
      start = { lineNumber: firstLine, byteOffset: this.exactOffsets[firstLine - 1]! };
    } else {
      start = {
        lineNumber: this.exactCount,
        byteOffset: this.exactOffsets[this.exactCount - 1]!,
      };
      if (start.lineNumber > firstLine) {
        start = { lineNumber: 1, byteOffset: 0 };
      }
      const considerStart = (checkpoint: LineCheckpoint) => {
        if (checkpoint.lineNumber <= firstLine && checkpoint.lineNumber > start.lineNumber) {
          start = checkpoint;
        }
      };
      for (const checkpoint of this.checkpointsByBucket.values()) {
        considerStart(checkpoint);
      }
      considerStart({
        lineNumber: this.frontierLineNumber,
        byteOffset: this.frontierByteOffset,
      });
    }

    let end: LineCheckpoint | null = null;
    if (lastLine >= 1 && lastLine < this.exactCount) {
      end = { lineNumber: lastLine + 1, byteOffset: this.exactOffsets[lastLine]! };
    } else if (this.complete) {
      end = { lineNumber: this.exactCount + 1, byteOffset: this.fileSize };
    } else {
      const considerEnd = (checkpoint: LineCheckpoint) => {
        if (checkpoint.lineNumber > lastLine && (!end || checkpoint.lineNumber < end.lineNumber)) {
          end = checkpoint;
        }
      };
      for (const checkpoint of this.checkpointsByBucket.values()) {
        considerEnd(checkpoint);
      }
      considerEnd({
        lineNumber: this.frontierLineNumber,
        byteOffset: this.frontierByteOffset,
      });
    }

    return { start, end };
  }

  planRanges(sortedLines: readonly number[]): PlannedReadRange[] {
    const ranges: PlannedReadRange[] = [];

    for (let index = 0; index < sortedLines.length; index += 1) {
      const line = sortedLines[index]!;
      if (line < 1) {
        continue;
      }

      let startLine: number;
      let startByte: number;
      let endByte: number | null;

      if (this.complete) {
        if (line > this.exactCount) {
          continue;
        }
        startByte = this.exactOffsets[line - 1]!;
        if (startByte >= this.fileSize) {
          continue;
        }
        startLine = line;
        endByte = line < this.exactCount ? this.exactOffsets[line]! : this.fileSize;
      } else {
        const range = this.scanRange(line, line);
        startLine = range.start.lineNumber;
        startByte = range.start.byteOffset;
        endByte = range.end ? range.end.byteOffset : null;
      }

      const previous = ranges[ranges.length - 1];
      if (
        previous &&
        (previous.endByte === null || startByte <= previous.endByte + gapCoalesceBytes)
      ) {
        previous.endByte =
          previous.endByte === null || endByte === null
            ? null
            : Math.max(previous.endByte, endByte);
        previous.lineNumbers.add(line);
      } else {
        ranges.push({
          startLine,
          startByte,
          endByte,
          lineNumbers: new Set([line]),
        });
      }
    }

    return ranges;
  }

  addCheckpoint(lineNumber: number, byteOffset: number) {
    if (byteOffset > this.frontierByteOffset) {
      this.frontierLineNumber = lineNumber;
      this.frontierByteOffset = byteOffset;
    }

    if (lineNumber === this.exactCount + 1) {
      if (this.exactCount === this.exactOffsets.length) {
        this.exactOffsets = growOffsets(this.exactOffsets, this.exactCount + 1, this.useUint32);
      }
      this.exactOffsets[this.exactCount] = byteOffset;
      this.exactCount += 1;
      return;
    }

    if (lineNumber <= this.exactCount) {
      return;
    }

    const bucket = Math.floor(byteOffset / this.byteBucketSize);
    if (bucket > 0 && bucket < checkpointByteBucketCount && !this.checkpointsByBucket.has(bucket)) {
      this.checkpointsByBucket.set(bucket, { lineNumber, byteOffset });
    }
  }

  exportCheckpoints(): LineCheckpoint[] {
    if (this.exactCount > 1 && this.checkpointsByBucket.size === 0) {
      const checkpoints: LineCheckpoint[] = [];
      let lastBucket = 0;
      for (let lineIndex = 1; lineIndex < this.exactCount; lineIndex += 1) {
        const byteOffset = this.exactOffsets[lineIndex]!;
        const bucket = Math.floor(byteOffset / this.byteBucketSize);
        if (bucket > lastBucket && bucket < checkpointByteBucketCount) {
          checkpoints.push({ lineNumber: lineIndex + 1, byteOffset });
          lastBucket = bucket;
        }
      }
      const lastOffset = this.exactOffsets[this.exactCount - 1]!;
      if (lastOffset > 0 && checkpoints[checkpoints.length - 1]?.lineNumber !== this.exactCount) {
        checkpoints.push({ lineNumber: this.exactCount, byteOffset: lastOffset });
      }
      return checkpoints;
    }

    const checkpoints = [...this.checkpointsByBucket.values()];
    if (this.frontierByteOffset > 0) {
      checkpoints.push({
        lineNumber: this.frontierLineNumber,
        byteOffset: this.frontierByteOffset,
      });
    }
    return checkpoints;
  }

  exportSnapshot(): JsonlLineIndexSnapshot {
    const offsets = this.exactOffsets.slice(0, this.exactCount);
    const unicodeEscapeLines =
      this.unicodeEscapeLines === null
        ? null
        : this.unicodeEscapeLines instanceof Uint32Array
          ? this.unicodeEscapeLines
          : this.unicodeEscapeLines.length > 0
            ? Uint32Array.from(this.unicodeEscapeLines)
            : null;
    return {
      offsets,
      complete: this.complete,
      unicodeEscapeTracked: this.unicodeEscapeTracked,
      unicodeEscapeLines,
    };
  }

  seedSnapshot(snapshot: JsonlLineIndexSnapshot) {
    if (snapshot.offsets.length >= this.exactCount) {
      this.exactOffsets = snapshot.offsets;
      this.exactCount = snapshot.offsets.length;
      const lastOffset = this.exactOffsets[this.exactCount - 1] ?? 0;
      if (lastOffset >= this.frontierByteOffset) {
        this.frontierLineNumber = this.exactCount;
        this.frontierByteOffset = lastOffset;
      }
    }
    if (snapshot.complete) {
      this.complete = true;
    }
    if (snapshot.unicodeEscapeTracked) {
      this.unicodeEscapeTracked = true;
      this.unicodeEscapeLines = snapshot.unicodeEscapeLines;
    }
  }

  seedCheckpoints(checkpoints: readonly LineCheckpoint[]) {
    for (const checkpoint of checkpoints) {
      this.addCheckpoint(checkpoint.lineNumber, checkpoint.byteOffset);
    }
  }
}

const jsonlLineIndexes = new WeakMap<File, JsonlLineIndex>();

const lineIndexFor = (file: File) => {
  let index = jsonlLineIndexes.get(file);
  if (!index) {
    index = new JsonlLineIndex(file.size);
    jsonlLineIndexes.set(file, index);
  }
  return index;
};

export const seedJsonlLineCheckpoints = (file: File, checkpoints: readonly LineCheckpoint[]) => {
  if (checkpoints.length > 0) {
    lineIndexFor(file).seedCheckpoints(checkpoints);
  }
};

export const seedJsonlLineIndex = (file: File, snapshot: JsonlLineIndexSnapshot) => {
  if (snapshot.offsets.length > 0) {
    lineIndexFor(file).seedSnapshot(snapshot);
  }
};

export const getJsonlLineIndexSnapshot = (file: File): JsonlLineIndexSnapshot | undefined => {
  const index = jsonlLineIndexes.get(file);
  return index && index.isComplete() ? index.exportSnapshot() : undefined;
};

export const hasJsonlLineUnicodeEscape = (file: File, lineNumber: number): boolean | null =>
  jsonlLineIndexes.get(file)?.hasUnicodeEscapeAt(lineNumber) ?? null;

// Distinguishable from a genuine read failure, which the caller surfaces to
// the user; an abort is expected and silent.
const readAbortError = () => new DOMException("File read aborted", "AbortError");

const readFileWithFileReader = (
  file: Blob,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
) =>
  new Promise<string>((resolve, reject) => {
    if (signal?.aborted) {
      reject(readAbortError());
      return;
    }

    const reader = new FileReader();
    const cancelRead = () => reader.abort();
    const finish = (settle: () => void) => {
      signal?.removeEventListener("abort", cancelRead);
      settle();
    };

    reader.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.total === 0 ? 1 : event.loaded / event.total);
      }
    };
    reader.onload = () =>
      finish(() => {
        onProgress(1);
        resolve(typeof reader.result === "string" ? reader.result : "");
      });
    reader.onerror = () => finish(() => reject(reader.error ?? new Error("Failed to read file")));
    reader.onabort = () => finish(() => reject(readAbortError()));

    signal?.addEventListener("abort", cancelRead, { once: true });
    reader.readAsText(file);
  });

export const readFileText = async (
  file: Blob,
  onProgress: (progress: number) => void,
  signal?: AbortSignal,
) => {
  if (typeof file.stream !== "function") {
    if (typeof file.text === "function") {
      // Not interruptible, so the guard is on the result rather than the work.
      const text = await file.text();
      if (signal?.aborted) {
        throw readAbortError();
      }
      onProgress(1);
      return text;
    }

    return readFileWithFileReader(file, onProgress, signal);
  }

  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  const cancelReader = () => void reader.cancel().catch(() => undefined);
  signal?.addEventListener("abort", cancelReader, { once: true });
  let text = "";
  let bytesRead = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        throw readAbortError();
      }

      const { value, done } = await reader.read();
      if (signal?.aborted) {
        throw readAbortError();
      }
      if (done) {
        break;
      }

      if (value) {
        bytesRead += value.byteLength;
        text += decoder.decode(value, { stream: true });
        onProgress(file.size === 0 ? 1 : bytesRead / file.size);
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancelReader);
  }

  text += decoder.decode();
  onProgress(1);
  return text;
};

export const readFileHead = (file: File, maxBytes: number, signal?: AbortSignal) => {
  const head = file.slice(0, maxBytes);
  return typeof head.stream !== "function" && typeof FileReader !== "undefined"
    ? readFileWithFileReader(head, () => undefined, signal)
    : readFileText(head, () => undefined, signal);
};

export const readJsonlFileLines = async (
  file: File,
  onLine: (line: string, lineNumber: number) => boolean | void | Promise<boolean | void>,
  signal?: AbortSignal,
) => {
  let lineNumber = 1;
  let stopped = false;
  const queuedLines: { line: string; lineNumber: number }[] = [];
  let pendingDecision: Promise<boolean | void> | null = null;
  const lineIndex = lineIndexFor(file);
  const trackIndex = !lineIndex.isComplete();
  let chunkMayHaveUnicodeEscape = false;
  let prevChunkEndedWithBackslash = false;
  let pendingLineHasUnicodeEscape = false;

  const processLine = (line: string) => {
    if (signal?.aborted) {
      return false;
    }

    const currentLineNumber = lineNumber;
    lineNumber += 1;

    if (trackIndex) {
      if (pendingLineHasUnicodeEscape || (chunkMayHaveUnicodeEscape && line.includes("\\u"))) {
        lineIndex.markLineHasUnicodeEscape(currentLineNumber);
      }
      pendingLineHasUnicodeEscape = false;
    }

    if (pendingDecision) {
      queuedLines.push({ line, lineNumber: currentLineNumber });
      return true;
    }

    const decision = onLine(line, currentLineNumber);
    if (decision instanceof Promise) {
      pendingDecision = decision;
      return true;
    }
    stopped = decision === false;
    return !stopped;
  };
  const finishQueuedLines = async () => {
    if (pendingDecision) {
      stopped = (await pendingDecision) === false;
      pendingDecision = null;
    }
    for (const queued of queuedLines) {
      if (stopped || signal?.aborted) {
        stopped = true;
        break;
      }
      const decision = onLine(queued.line, queued.lineNumber);
      stopped = (decision instanceof Promise ? await decision : decision) === false;
      if (stopped) {
        break;
      }
    }
    queuedLines.length = 0;
  };

  if (typeof file.stream !== "function") {
    try {
      const text = await readFileText(file, () => undefined, signal);
      chunkMayHaveUnicodeEscape = trackIndex && text.includes("\\u");
      drainJsonlLines("", text, true, processLine);
      await finishQueuedLines();
    } catch (error) {
      if (!signal?.aborted) {
        throw error;
      }
    }
    return;
  }

  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let absoluteByteOffset = 0;
  let buffer = "";
  let readerCanceled = false;

  const cancelReader = () => {
    readerCanceled = true;
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancelReader, { once: true });

  try {
    while (!stopped && !signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) {
        const finalChunk = decoder.decode();
        chunkMayHaveUnicodeEscape =
          trackIndex &&
          ((prevChunkEndedWithBackslash &&
            finalChunk.length > 0 &&
            finalChunk.charCodeAt(0) === 117) ||
            finalChunk.includes("\\u"));
        const drained = drainJsonlLines(buffer, finalChunk, true, processLine);
        buffer = drained.buffer;
        stopped = stopped || drained.stopped;
        await finishQueuedLines();
        if (trackIndex && !stopped && !signal?.aborted) {
          lineIndex.markComplete(true);
        }
        break;
      }

      if (!value) {
        continue;
      }

      if (trackIndex) {
        let checkpointLineNumber = lineNumber;
        let newlinePos = value.indexOf(10, 0);
        while (newlinePos !== -1) {
          checkpointLineNumber += 1;
          lineIndex.addCheckpoint(checkpointLineNumber, absoluteByteOffset + newlinePos + 1);
          newlinePos = value.indexOf(10, newlinePos + 1);
        }
      }

      const chunkText = decoder.decode(value, { stream: true });
      if (trackIndex) {
        const crossBoundaryEscape =
          prevChunkEndedWithBackslash && chunkText.length > 0 && chunkText.charCodeAt(0) === 117;
        chunkMayHaveUnicodeEscape = crossBoundaryEscape || chunkText.includes("\\u");
        if (crossBoundaryEscape) {
          pendingLineHasUnicodeEscape = true;
        }
      }

      const lineNumberBeforeDrain = lineNumber;
      const drained = drainJsonlLines(buffer, chunkText, false, processLine);
      buffer = drained.buffer;
      stopped = stopped || drained.stopped;
      if (trackIndex) {
        if (chunkMayHaveUnicodeEscape && buffer.length > 0) {
          if (lineNumber === lineNumberBeforeDrain || buffer.includes("\\u")) {
            pendingLineHasUnicodeEscape = true;
          }
        }
        prevChunkEndedWithBackslash =
          chunkText.length > 0 && chunkText.charCodeAt(chunkText.length - 1) === 92;
      }
      absoluteByteOffset += value.byteLength;
      await finishQueuedLines();
    }
  } catch (error) {
    stopped = true;
    if (!signal?.aborted) {
      throw error;
    }
  } finally {
    signal?.removeEventListener("abort", cancelReader);
    if ((stopped || signal?.aborted) && !readerCanceled) {
      await reader.cancel().catch(() => undefined);
    }
  }
};

export class SourceReadLimitError extends Error {
  constructor() {
    super("Source read exceeds the byte limit");
  }
}

const emptyBytes = new Uint8Array(0);

interface ScanJsonlLinesOptions {
  signal?: AbortSignal | undefined;
  maxBytes?: number | undefined;
  maxLineBytes?: number | undefined;
  batchMaxLines?: number | undefined;
  batchMaxBytes?: number | undefined;
  onBatch?: ((lines: Map<number, string>) => void | Promise<void>) | undefined;
}

const scanJsonlLinesByNumber = async (
  file: File,
  lineNumbers: ReadonlySet<number>,
  {
    signal,
    maxBytes = Number.POSITIVE_INFINITY,
    maxLineBytes = Number.POSITIVE_INFINITY,
    batchMaxLines = Number.POSITIVE_INFINITY,
    batchMaxBytes = Number.POSITIVE_INFINITY,
    onBatch,
  }: ScanJsonlLinesOptions = {},
): Promise<Map<number, string>> => {
  signal?.throwIfAborted();
  const collected = new Map<number, string>();
  if (lineNumbers.size === 0) {
    return collected;
  }

  const sortedLines = [...lineNumbers].sort((left, right) => left - right);
  const lineIndex = lineIndexFor(file);
  const ranges = lineIndex.planRanges(sortedLines);
  if (ranges.length === 0) {
    return collected;
  }

  let collectedBytes = 0;
  let matchedCount = 0;
  let batch = collected;
  let batchBytes = 0;

  const flushBatch = async () => {
    if (!onBatch || batch.size === 0) {
      return;
    }
    const ready = batch;
    batch = new Map();
    batchBytes = 0;
    await onBatch(ready);
    signal?.throwIfAborted();
  };

  const pushMatchedLineSync = (lineNumber: number, text: string, byteLength: number) => {
    if (byteLength > maxLineBytes || collectedBytes + byteLength > maxBytes) {
      throw new SourceReadLimitError();
    }
    collectedBytes += byteLength;
    matchedCount += 1;
    batch.set(lineNumber, text);
    batchBytes += byteLength;
    return matchedCount < lineNumbers.size;
  };

  const pushMatchedLine = async (lineNumber: number, text: string, byteLength: number) => {
    if (byteLength > maxLineBytes || collectedBytes + byteLength > maxBytes) {
      await flushBatch();
      throw new SourceReadLimitError();
    }
    if (onBatch && batch.size > 0 && batchBytes + byteLength > batchMaxBytes) {
      await flushBatch();
    }
    const more = pushMatchedLineSync(lineNumber, text, byteLength);
    if (onBatch && (batch.size >= batchMaxLines || batchBytes >= batchMaxBytes)) {
      await flushBatch();
    }
    return more;
  };

  const probeSlice = file.slice(ranges[0]!.startByte, ranges[0]!.endByte ?? file.size);
  if (typeof probeSlice.stream !== "function") {
    if (!onBatch && file.size > maxBytes) {
      throw new SourceReadLimitError();
    }
    const matched: Array<[number, string]> = [];
    await readJsonlFileLines(
      file,
      (line, lineNumber) => {
        if (lineNumbers.has(lineNumber)) {
          matched.push([lineNumber, line]);
        }
        return matched.length < lineNumbers.size;
      },
      signal,
    );
    signal?.throwIfAborted();
    const encoder = onBatch ? new TextEncoder() : null;
    for (const [lineNumber, line] of matched) {
      signal?.throwIfAborted();
      await pushMatchedLine(lineNumber, line, encoder ? encoder.encode(line).byteLength : 0);
    }
    await flushBatch();
    return collected;
  }

  const decoder = new TextDecoder();
  const shouldRecordCheckpoints = !lineIndex.isComplete();

  for (let rangeIndex = 0; rangeIndex < ranges.length; rangeIndex += 1) {
    signal?.throwIfAborted();
    const range = ranges[rangeIndex]!;
    const slicedFile =
      rangeIndex === 0 ? probeSlice : file.slice(range.startByte, range.endByte ?? file.size);
    const reader = slicedFile.stream().getReader();
    let lineNumber = range.startLine;
    let absoluteOffset = range.startByte;
    let lineChunks: Uint8Array[] = [];
    let lineChunkBytes = 0;
    let rangeMatched = 0;
    let stopped = false;
    let readerCanceled = false;

    const cancelReader = () => {
      readerCanceled = true;
      void reader.cancel().catch(() => undefined);
    };
    signal?.addEventListener("abort", cancelReader, { once: true });

    const emitLine = async (trailing: Uint8Array) => {
      let raw = trailing;
      if (lineChunks.length > 0) {
        raw = new Uint8Array(lineChunkBytes + trailing.byteLength);
        let writeOffset = 0;
        for (const chunk of lineChunks) {
          raw.set(chunk, writeOffset);
          writeOffset += chunk.byteLength;
        }
        raw.set(trailing, writeOffset);
        lineChunks = [];
        lineChunkBytes = 0;
      }
      const trimmed = raw.at(-1) === 13 ? raw.subarray(0, -1) : raw;
      if (trimmed.byteLength > maxLineBytes || collectedBytes + trimmed.byteLength > maxBytes) {
        await flushBatch();
        throw new SourceReadLimitError();
      }
      rangeMatched += 1;
      const keepGoing = await pushMatchedLine(
        lineNumber,
        decoder.decode(trimmed),
        trimmed.byteLength,
      );
      return keepGoing && rangeMatched < range.lineNumbers.size;
    };

    try {
      while (!stopped && !signal?.aborted) {
        const { value, done } = await reader.read();
        signal?.throwIfAborted();
        if (done) {
          if (lineChunks.length > 0) {
            await emitLine(emptyBytes);
          }
          break;
        }
        if (!value) {
          continue;
        }

        let segmentStart = 0;
        let newlinePos = value.indexOf(10, 0);
        while (newlinePos !== -1) {
          if (range.lineNumbers.has(lineNumber)) {
            stopped = !(await emitLine(value.subarray(segmentStart, newlinePos)));
          }
          lineNumber += 1;
          if (shouldRecordCheckpoints) {
            lineIndex.addCheckpoint(lineNumber, absoluteOffset + newlinePos + 1);
          }
          segmentStart = newlinePos + 1;
          if (stopped || signal?.aborted) {
            stopped = true;
            break;
          }
          newlinePos = value.indexOf(10, segmentStart);
        }

        if (
          !stopped &&
          !signal?.aborted &&
          segmentStart < value.byteLength &&
          range.lineNumbers.has(lineNumber)
        ) {
          const segment = value.subarray(segmentStart);
          // Check against the cumulative and per-line budgets before buffering an oversized partial line.
          if (
            lineChunkBytes + segment.byteLength > maxLineBytes + 1 ||
            collectedBytes + lineChunkBytes + segment.byteLength > maxBytes + 1
          ) {
            await flushBatch();
            throw new SourceReadLimitError();
          }
          lineChunks.push(segment.slice());
          lineChunkBytes += segment.byteLength;
        }
        absoluteOffset += value.byteLength;
      }
    } catch (error) {
      stopped = true;
      throw signal?.aborted ? signal.reason : error;
    } finally {
      signal?.removeEventListener("abort", cancelReader);
      if ((stopped || signal?.aborted) && !readerCanceled) {
        await reader.cancel().catch(() => undefined);
      }
    }
  }

  signal?.throwIfAborted();
  await flushBatch();
  return collected;
};

export const readJsonlLinesByNumber = (
  file: File,
  lineNumbers: ReadonlySet<number>,
  signal?: AbortSignal,
  maxBytes = Number.POSITIVE_INFINITY,
) => scanJsonlLinesByNumber(file, lineNumbers, { signal, maxBytes });

export const streamJsonlLineBatches = async (
  file: File,
  lineNumbers: ReadonlySet<number>,
  onBatch: (lines: Map<number, string>) => void | Promise<void>,
  options: {
    signal?: AbortSignal | undefined;
    maxBytes?: number | undefined;
    maxLineBytes?: number | undefined;
    batchMaxLines?: number | undefined;
    batchMaxBytes?: number | undefined;
  } = {},
) => {
  await scanJsonlLinesByNumber(file, lineNumbers, { ...options, onBatch });
};

export const streamJsonlSelectedLines = async (
  file: File,
  sortedLineNumbers: Int32Array,
  onLine: (lineNumber: number, line: string) => boolean | void,
  options: {
    signal?: AbortSignal | undefined;
    maxLineBytes?: number | undefined;
    onChunk?: (() => void) | undefined;
  } = {},
) => {
  const { signal, maxLineBytes = Number.POSITIVE_INFINITY, onChunk } = options;
  signal?.throwIfAborted();
  const targetCount = sortedLineNumbers.length;
  if (targetCount === 0) {
    return;
  }

  const firstRequestedLine = sortedLineNumbers[0]!;
  const lastRequestedLine = sortedLineNumbers[targetCount - 1]!;
  const lineIndex = lineIndexFor(file);
  const scanRange = lineIndex.scanRange(firstRequestedLine, lastRequestedLine);
  const slicedFile = file.slice(scanRange.start.byteOffset, scanRange.end?.byteOffset ?? file.size);

  let targetIndex = 0;
  let nextTargetLine = sortedLineNumbers[0]!;

  if (typeof slicedFile.stream !== "function") {
    await readJsonlFileLines(
      file,
      (line, currentLineNumber) => {
        if (currentLineNumber !== nextTargetLine) {
          return true;
        }
        if (
          Number.isFinite(maxLineBytes) &&
          (line.length > maxLineBytes ||
            (line.length * 3 > maxLineBytes && utf8ByteLength(line) > maxLineBytes))
        ) {
          throw new SourceReadLimitError();
        }
        if (onLine(currentLineNumber, line) === false) {
          return false;
        }
        onChunk?.();
        targetIndex += 1;
        if (targetIndex >= targetCount) {
          return false;
        }
        nextTargetLine = sortedLineNumbers[targetIndex]!;
        return true;
      },
      signal,
    );
    signal?.throwIfAborted();
    return;
  }

  const reader = slicedFile.stream().getReader();
  const decoder = new TextDecoder();
  let lineNumber = scanRange.start.lineNumber;
  let stopped = false;
  let readerCanceled = false;

  const cancelReader = () => {
    readerCanceled = true;
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancelReader, { once: true });

  const spanLines = Math.max(1, lastRequestedLine - scanRange.start.lineNumber + 1);
  const useBulkDecode = targetCount * 4 >= spanLines;

  if (useBulkDecode) {
    const safeFastCharLimit = Number.isFinite(maxLineBytes)
      ? Math.floor(maxLineBytes / 3)
      : Number.POSITIVE_INFINITY;
    let carry = "";
    let carryBytes = 0;

    const deliverStringLine = (line: string) => {
      if (
        Number.isFinite(maxLineBytes) &&
        (line.length > maxLineBytes ||
          (line.length > safeFastCharLimit && utf8ByteLength(line) > maxLineBytes))
      ) {
        throw new SourceReadLimitError();
      }
      const keepGoing = onLine(lineNumber, line) !== false;
      targetIndex += 1;
      if (!keepGoing || targetIndex >= targetCount) {
        return false;
      }
      nextTargetLine = sortedLineNumbers[targetIndex]!;
      return true;
    };

    try {
      while (!stopped && !signal?.aborted) {
        const { value, done } = await reader.read();
        signal?.throwIfAborted();
        if (done) {
          const tail = decoder.decode();
          const finalLine = carry + tail;
          if (finalLine.length > 0 && lineNumber === nextTargetLine) {
            const trimmed =
              finalLine.charCodeAt(finalLine.length - 1) === 13
                ? finalLine.slice(0, -1)
                : finalLine;
            deliverStringLine(trimmed);
          }
          break;
        }
        if (!value || value.byteLength === 0) {
          continue;
        }
        if (
          Number.isFinite(maxLineBytes) &&
          lineNumber === nextTargetLine &&
          value.indexOf(10) === -1 &&
          carryBytes + value.byteLength > maxLineBytes + 1
        ) {
          throw new SourceReadLimitError();
        }
        const chunkText = decoder.decode(value, { stream: true });
        let start = 0;
        let newline = chunkText.indexOf("\n", 0);
        if (newline === -1) {
          if (lineNumber === nextTargetLine) {
            carry += chunkText;
            carryBytes += value.byteLength;
          }
          onChunk?.();
          continue;
        }
        if (lineNumber === nextTargetLine) {
          let firstLine = carry + chunkText.slice(0, newline);
          if (firstLine.length > 0 && firstLine.charCodeAt(firstLine.length - 1) === 13) {
            firstLine = firstLine.slice(0, -1);
          }
          if (!deliverStringLine(firstLine)) {
            stopped = true;
          }
        }
        carry = "";
        carryBytes = 0;
        lineNumber += 1;
        start = newline + 1;

        while (!stopped) {
          newline = chunkText.indexOf("\n", start);
          if (newline === -1) {
            break;
          }
          if (lineNumber === nextTargetLine) {
            const end =
              newline > start && chunkText.charCodeAt(newline - 1) === 13 ? newline - 1 : newline;
            if (!deliverStringLine(chunkText.slice(start, end))) {
              stopped = true;
              break;
            }
          }
          lineNumber += 1;
          start = newline + 1;
        }

        if (!stopped && start < chunkText.length && lineNumber === nextTargetLine) {
          carry = chunkText.slice(start);
          const lastNewlineByte = value.lastIndexOf(10);
          carryBytes =
            lastNewlineByte === -1 ? value.byteLength : value.byteLength - lastNewlineByte - 1;
        }
        onChunk?.();
      }
    } catch (error) {
      stopped = true;
      throw signal?.aborted ? signal.reason : error;
    } finally {
      signal?.removeEventListener("abort", cancelReader);
      if ((stopped || signal?.aborted) && !readerCanceled) {
        await reader.cancel().catch(() => undefined);
      }
    }

    signal?.throwIfAborted();
    return;
  }

  let absoluteOffset = scanRange.start.byteOffset;
  let lineChunks: Uint8Array[] = [];
  let lineChunkBytes = 0;

  const deliverLine = (trailing: Uint8Array) => {
    let raw = trailing;
    if (lineChunks.length > 0) {
      raw = new Uint8Array(lineChunkBytes + trailing.byteLength);
      let writeOffset = 0;
      for (let index = 0; index < lineChunks.length; index += 1) {
        const chunk = lineChunks[index]!;
        raw.set(chunk, writeOffset);
        writeOffset += chunk.byteLength;
      }
      raw.set(trailing, writeOffset);
      lineChunks = [];
      lineChunkBytes = 0;
    }
    const trimmed =
      raw.byteLength > 0 && raw[raw.byteLength - 1] === 13
        ? raw.subarray(0, raw.byteLength - 1)
        : raw;
    if (trimmed.byteLength > maxLineBytes) {
      throw new SourceReadLimitError();
    }
    const keepGoing = onLine(lineNumber, decoder.decode(trimmed)) !== false;
    targetIndex += 1;
    if (!keepGoing || targetIndex >= targetCount) {
      return false;
    }
    nextTargetLine = sortedLineNumbers[targetIndex]!;
    return true;
  };

  try {
    while (!stopped && !signal?.aborted) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        if (lineChunks.length > 0 && lineNumber === nextTargetLine) {
          deliverLine(emptyBytes);
        }
        break;
      }
      if (!value) {
        continue;
      }

      let segmentStart = 0;
      let newlinePos = value.indexOf(10, 0);
      while (newlinePos !== -1) {
        if (lineNumber === nextTargetLine) {
          if (!deliverLine(value.subarray(segmentStart, newlinePos))) {
            stopped = true;
            break;
          }
        }
        lineNumber += 1;
        if (!lineIndex.isComplete()) {
          lineIndex.addCheckpoint(lineNumber, absoluteOffset + newlinePos + 1);
        }
        segmentStart = newlinePos + 1;
        newlinePos = value.indexOf(10, segmentStart);
      }

      if (
        !stopped &&
        !signal?.aborted &&
        segmentStart < value.byteLength &&
        lineNumber === nextTargetLine
      ) {
        const segment = value.subarray(segmentStart);
        if (lineChunkBytes + segment.byteLength > maxLineBytes + 1) {
          throw new SourceReadLimitError();
        }
        lineChunks.push(segment.slice());
        lineChunkBytes += segment.byteLength;
      }
      absoluteOffset += value.byteLength;
      onChunk?.();
    }
  } catch (error) {
    stopped = true;
    throw signal?.aborted ? signal.reason : error;
  } finally {
    signal?.removeEventListener("abort", cancelReader);
    if ((stopped || signal?.aborted) && !readerCanceled) {
      await reader.cancel().catch(() => undefined);
    }
  }

  signal?.throwIfAborted();
};
