import type { JsonKind, MaterializeOptions } from "./types.js";
import {
  hasNonCanonicalJsonNumber,
  materializeLosslessValue,
  parseLosslessJson,
} from "./lossless-json.js";

export const DEFAULT_MAX_DEPTH = 100;

export const MAX_SUPPORTED_DEPTH = 1_000;

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- This function classifies arbitrary decoded JSON values.
export const getJsonKind = (value: unknown): JsonKind => {
  if (value === null) {
    return "null";
  }

  if (Array.isArray(value)) {
    return "array";
  }

  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "object";
  }
};

// oxlint-disable-next-line anti-slop/no-unknown-returns -- Parsed JSON has no application schema; callers narrow the decoded value.
export const parseJson = (input: string, options: MaterializeOptions = {}): unknown => {
  const value: unknown = JSON.parse(input);
  if (
    options.numbers === "approximate" ||
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    !hasNonCanonicalJsonNumber(input)
  ) {
    return value;
  }
  return materializeLosslessValue(parseLosslessJson(input), options);
};

const isHighSurrogate = (codeUnit: number) => codeUnit >= 0xd800 && codeUnit <= 0xdbff;

const isLowSurrogate = (codeUnit: number) => codeUnit >= 0xdc00 && codeUnit <= 0xdfff;

const detachChunkSize = 4096;

export const detachStringSlice = (value: string, start: number, end: number) => {
  const count = end - start;
  if (count <= 0) {
    return "";
  }
  // Copying code units allocates a flat string so short previews do not retain
  // multi-megabyte backing strings through V8 SlicedString references.
  if (count <= detachChunkSize) {
    const codes = new Uint16Array(count);
    for (let index = 0; index < count; index += 1) {
      codes[index] = value.charCodeAt(start + index);
    }
    return String.fromCharCode(...codes);
  }
  let result = "";
  const codes = new Uint16Array(detachChunkSize);
  for (let offset = start; offset < end; offset += detachChunkSize) {
    const length = Math.min(detachChunkSize, end - offset);
    for (let index = 0; index < length; index += 1) {
      codes[index] = value.charCodeAt(offset + index);
    }
    result +=
      length === detachChunkSize
        ? String.fromCharCode(...codes)
        : String.fromCharCode(...codes.subarray(0, length));
  }
  return result;
};

export const truncateAtCodePointBoundary = (value: string, maxLength: number) => {
  if (value.length <= maxLength) {
    return value;
  }
  if (maxLength <= 0) {
    return "";
  }

  const splitsSurrogatePair =
    isHighSurrogate(value.charCodeAt(maxLength - 1)) && isLowSurrogate(value.charCodeAt(maxLength));
  const end = splitsSurrogatePair ? maxLength - 1 : maxLength;
  return value.length > maxLength * 2 ? detachStringSlice(value, 0, end) : value.slice(0, end);
};

export const resolveMaxDepth = (maxDepth: number | undefined) => {
  const resolved = maxDepth ?? DEFAULT_MAX_DEPTH;
  if (!Number.isSafeInteger(resolved) || resolved < 0 || resolved > MAX_SUPPORTED_DEPTH) {
    throw new RangeError(`maxDepth must be an integer between 0 and ${MAX_SUPPORTED_DEPTH}`);
  }
  return resolved;
};

export interface JsonlProbeResult {
  sampledLines: number;
  isLikelyJsonl: boolean;
}

/**
 * Samples the first non-empty lines and checks whether each parses as JSON.
 * Single source of truth for "does this look like JSONL" — shared by
 * `detectFormat` and the UI's streaming-channel decision, so the verdict is
 * the same on both sides. Probing only picks the channel; final correctness
 * is guaranteed by parsing itself.
 */
export const probeJsonl = (input: string, sampleLimit = 8): JsonlProbeResult => {
  const lines: string[] = [];
  const length = input.length;
  let start = 0;

  while (start <= length && lines.length < sampleLimit) {
    const newline = input.indexOf("\n", start);
    const index = newline === -1 ? length : newline;
    const end = index > start && input.charCodeAt(index - 1) === 13 ? index - 1 : index;
    if (end > start) {
      const line = input.slice(start, end).trim();
      if (line) {
        lines.push(line);
      }
    }
    if (newline === -1) {
      break;
    }
    start = newline + 1;
  }

  // A single line cannot be JSONL, so a minified document is never parsed
  // just to be rejected. Only validity matters; number lexemes do not.
  const isLikelyJsonl =
    lines.length >= 2 &&
    lines.every((line) => {
      try {
        JSON.parse(line);
        return true;
      } catch {
        return false;
      }
    });

  return { sampledLines: lines.length, isLikelyJsonl };
};
