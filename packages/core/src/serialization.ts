import type {
  FormatOptions,
  FullJsonNode,
  JsonNode,
  LosslessJsonValue,
  MaterializeOptions,
} from "./types.js";
import {
  materializeJsonNumber,
  materializeLosslessValue,
  validateJsonNumberLexeme,
  type NativeJsonArray,
  type NativeJsonObject,
  type NativeJsonValue,
} from "./lossless-json.js";
import { truncateAtCodePointBoundary } from "./utils.js";

// Matches characters that need JSON escaping or multi-byte UTF-8 accounting.
// Strings failing this test serialize verbatim as `"..."` with byteLength === length + 2.
// oxlint-disable-next-line eslint/no-control-regex -- RFC 8259 requires escaping U+0000..U+001F in JSON strings.
const nonPlainAsciiJsonPattern = /["\\\x00-\x1f\u0080-\uffff]/;

const nonAsciiPattern = /[\u0080-\uffff]/;

const stringChunkSize = 16_384;

function assertSerializableNode(node: JsonNode): asserts node is FullJsonNode {
  if (
    node.preview ||
    (node.kind === "string" &&
      (node.stringifiedPreview ||
        (node.valueLength !== undefined && node.valueLength > node.value.length)))
  ) {
    throw new TypeError("Cannot serialize an incomplete JSON preview; load the full record first");
  }
}

const normalizedIndent = (indent: number | undefined) => {
  if (typeof indent !== "number" || Number.isNaN(indent)) {
    return 0;
  }
  return Math.max(0, Math.min(10, Math.trunc(indent)));
};

export interface JsonSerializationLimits {
  maxCharacters?: number;
  maxBytes?: number;
  maxNodes?: number;
}

export interface JsonSerializationResult {
  text: string;
  complete: boolean;
  characterLimitExceeded: boolean;
  byteLimitExceeded: boolean;
  nodeLimitExceeded: boolean;
}

const normalizedMaxLength = (maxLength: number) =>
  Number.isFinite(maxLength) ? Math.max(0, Math.trunc(maxLength)) : 0;

const normalizedOptionalLimit = (limit: number | undefined) =>
  limit === undefined ? undefined : normalizedMaxLength(limit);

const utf8PrefixWithin = (value: string, byteLimit: number) => {
  if (byteLimit <= 0 || value.length === 0) {
    return { bytes: 0, codeUnits: 0 };
  }
  if (!nonAsciiPattern.test(value)) {
    const codeUnits = Math.min(value.length, byteLimit);
    return { bytes: codeUnits, codeUnits };
  }

  let bytes = 0;
  let index = 0;
  const { length } = value;
  while (index < length) {
    const first = value.charCodeAt(index);
    let charBytes: number;
    let codeUnits = 1;
    if (first <= 0x7f) {
      charBytes = 1;
    } else if (first <= 0x7ff) {
      charBytes = 2;
    } else if (first >= 0xd800 && first <= 0xdbff && index + 1 < length) {
      const second = value.charCodeAt(index + 1);
      if (second >= 0xdc00 && second <= 0xdfff) {
        charBytes = 4;
        codeUnits = 2;
      } else {
        charBytes = 3;
      }
    } else {
      charBytes = 3;
    }

    if (bytes + charBytes > byteLimit) {
      break;
    }
    bytes += charBytes;
    index += codeUnits;
  }
  return { bytes, codeUnits: index };
};

interface RawJsonToken {
  readonly rawJSON: string;
}

type RawJsonFn = (text: string) => RawJsonToken;

interface JsonWithRawJson extends JSON {
  rawJSON?: RawJsonFn;
}

const jsonWithRawJson: JsonWithRawJson = JSON;

const getNativeRawJson = (): RawJsonFn | null =>
  typeof jsonWithRawJson.rawJSON === "function" ? jsonWithRawJson.rawJSON : null;

interface RawJsonObject {
  [key: string]: RawJsonSerializable;
}

type RawJsonArray = RawJsonSerializable[];

type RawJsonSerializable =
  | string
  | number
  | boolean
  | null
  | RawJsonToken
  | RawJsonArray
  | RawJsonObject;

const rawJsonFallback = Symbol("raw-json-fallback");

const maxNativeRawJsonDepth = 512;

const toRawJsonSerializable = (
  node: JsonNode,
  rawJson: RawJsonFn,
  depth: number,
): RawJsonSerializable | typeof rawJsonFallback => {
  assertSerializableNode(node);
  if (node.kind === "string" || node.kind === "boolean" || node.kind === "null") {
    return node.value;
  }
  if (node.kind === "number") {
    if (node.rawValue === undefined) {
      return Number.isFinite(node.value) ? (Object.is(node.value, -0) ? 0 : node.value) : null;
    }
    if (
      Number.isFinite(node.value) &&
      !Object.is(node.value, -0) &&
      String(node.value) === node.rawValue
    ) {
      return node.value;
    }
    return rawJson(validateJsonNumberLexeme(node.rawValue));
  }
  if (depth >= maxNativeRawJsonDepth || !node.children) {
    return rawJsonFallback;
  }
  if (node.kind === "array") {
    const children = node.children;
    const out: RawJsonArray = [];
    for (let index = 0; index < children.length; index += 1) {
      const item = toRawJsonSerializable(children[index]!, rawJson, depth + 1);
      if (item === rawJsonFallback) {
        return rawJsonFallback;
      }
      out.push(item);
    }
    return out;
  }
  const children = node.children;
  const out: RawJsonObject = {};
  for (const key in children) {
    if (!Object.hasOwn(children, key)) {
      continue;
    }
    const value = toRawJsonSerializable(children[key]!, rawJson, depth + 1);
    if (value === rawJsonFallback) {
      return rawJsonFallback;
    }
    if (key === "__proto__") {
      Object.defineProperty(out, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value,
      });
    } else {
      out[key] = value;
    }
  }
  return out;
};

type SerializationFrame =
  | {
      readonly kind: "node-array";
      readonly items: readonly JsonNode[];
      readonly length: number;
      index: number;
    }
  | {
      readonly kind: "node-object";
      readonly entries: Record<string, JsonNode>;
      readonly keys: readonly string[];
      readonly length: number;
      index: number;
    }
  | {
      readonly kind: "lossless-array";
      readonly items: readonly LosslessJsonValue[];
      readonly length: number;
      index: number;
    }
  | {
      readonly kind: "lossless-object";
      readonly entries: Record<string, LosslessJsonValue>;
      readonly keys: readonly string[];
      readonly length: number;
      index: number;
    };

const getIndentText = (cache: string[], unit: string, depth: number) => {
  while (cache.length <= depth) {
    cache.push(`${cache[cache.length - 1]}${unit}`);
  }
  return cache[depth]!;
};

const serializeIterative = (
  root: JsonNode,
  indent: number,
  limits: JsonSerializationLimits,
): JsonSerializationResult => {
  assertSerializableNode(root);
  const maxCharacters = normalizedOptionalLimit(limits.maxCharacters);
  const maxBytes = normalizedOptionalLimit(limits.maxBytes);
  const maxNodes = normalizedOptionalLimit(limits.maxNodes);

  const pretty = indent > 0;
  const indentUnit = pretty ? " ".repeat(indent) : "";
  const indentCache = pretty ? ["\n", `\n${indentUnit}`] : null;
  const byteOnly = maxCharacters === undefined;

  let out = "";
  let characterLength = 0;
  let byteLength = 0;
  let characterLimitExceeded = false;
  let byteLimitExceeded = false;
  let nodeLimitExceeded = false;
  let complete = true;
  let visited = 0;

  const shouldContinue = () =>
    !byteLimitExceeded && (!characterLimitExceeded || maxBytes !== undefined);

  const appendGeneral = (value: string): boolean => {
    let output = value;
    if (!characterLimitExceeded) {
      if (maxCharacters !== undefined && characterLength + value.length > maxCharacters) {
        output = truncateAtCodePointBoundary(value, maxCharacters - characterLength);
        characterLimitExceeded = true;
      }
    } else {
      output = "";
    }

    if (maxBytes !== undefined) {
      const remaining = maxBytes - byteLength;
      const same = output === value;
      const prefix = output ? utf8PrefixWithin(output, remaining) : null;
      if (prefix && prefix.codeUnits > 0) {
        if (prefix.codeUnits < output.length) {
          output = output.slice(0, prefix.codeUnits);
        }
        out += output;
        characterLength += output.length;
      }
      if (!byteLimitExceeded) {
        const measured = same && prefix ? prefix : utf8PrefixWithin(value, remaining);
        byteLength += measured.bytes;
        byteLimitExceeded = measured.codeUnits < value.length;
      }
      return shouldContinue();
    }

    if (output) {
      out += output;
      characterLength += output.length;
    }
    return shouldContinue();
  };

  const appendAscii = (value: string): boolean => {
    if (!byteOnly) {
      return appendGeneral(value);
    }
    if (maxBytes === undefined) {
      out += value;
      return true;
    }
    if (byteLength + value.length <= maxBytes) {
      out += value;
      byteLength += value.length;
      return true;
    }
    const remaining = maxBytes - byteLength;
    if (remaining > 0) {
      out += value.slice(0, remaining);
    }
    byteLength = maxBytes;
    byteLimitExceeded = true;
    return false;
  };

  const appendJsonString = (value: string): boolean => {
    if (!nonPlainAsciiJsonPattern.test(value)) {
      if (byteOnly) {
        const total = value.length + 2;
        if (maxBytes === undefined || byteLength + total <= maxBytes) {
          out += `"${value}"`;
          byteLength += total;
          return true;
        }
        return appendAscii(`"${value}"`);
      }
      return appendGeneral(`"${value}"`);
    }

    if (maxCharacters === undefined && maxBytes === undefined) {
      out += JSON.stringify(value);
      return true;
    }

    if (value.length <= stringChunkSize) {
      const encoded = JSON.stringify(value);
      return byteOnly && !nonAsciiPattern.test(encoded)
        ? appendAscii(encoded)
        : appendGeneral(encoded);
    }

    if (!appendAscii('"')) {
      return false;
    }
    for (let start = 0; start < value.length;) {
      let end = Math.min(value.length, start + stringChunkSize);
      const last = value.charCodeAt(end - 1);
      const next = value.charCodeAt(end);
      if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
        end += 1;
      }
      const chunk = JSON.stringify(value.slice(start, end)).slice(1, -1);
      if (!appendGeneral(chunk)) {
        return false;
      }
      start = end;
    }
    return appendAscii('"');
  };

  const frames: SerializationFrame[] = [];
  let currentNode: JsonNode = root;
  let currentLossless: LosslessJsonValue | undefined;
  let isLossless = false;

  const stop = (nodeLimit: boolean): JsonSerializationResult => {
    complete = false;
    nodeLimitExceeded = nodeLimit;
    return {
      text: out,
      complete,
      characterLimitExceeded,
      byteLimitExceeded,
      nodeLimitExceeded,
    };
  };

  const enterArray = (
    items: readonly JsonNode[] | readonly LosslessJsonValue[],
    lossless: boolean,
  ): "empty" | "entered" | "limit" | "node-limit" => {
    if (!appendAscii("[")) {
      return "limit";
    }
    if (items.length === 0) {
      return appendAscii("]") ? "empty" : "limit";
    }
    if (pretty && !appendAscii(getIndentText(indentCache!, indentUnit, frames.length + 1))) {
      return "limit";
    }
    if (maxNodes !== undefined && visited >= maxNodes) {
      return "node-limit";
    }
    if (lossless) {
      // SAFETY: lossless === true only when called with LosslessJsonValue[] from a truncated array node.
      const losslessItems = items as readonly LosslessJsonValue[];
      frames.push({
        kind: "lossless-array",
        items: losslessItems,
        length: losslessItems.length,
        index: 1,
      });
      isLossless = true;
      currentLossless = losslessItems[0]!;
    } else {
      // SAFETY: lossless === false only when called with JsonNode[] from a normal array node.
      const nodeItems = items as readonly JsonNode[];
      frames.push({ kind: "node-array", items: nodeItems, length: nodeItems.length, index: 1 });
      isLossless = false;
      currentNode = nodeItems[0]!;
    }
    return "entered";
  };

  const enterObject = (
    entries: Record<string, JsonNode> | Record<string, LosslessJsonValue>,
    lossless: boolean,
  ): "empty" | "entered" | "limit" | "node-limit" => {
    if (!appendAscii("{")) {
      return "limit";
    }
    const keys = Object.keys(entries);
    if (keys.length === 0) {
      return appendAscii("}") ? "empty" : "limit";
    }
    const firstKey = keys[0]!;
    if (
      (pretty && !appendAscii(getIndentText(indentCache!, indentUnit, frames.length + 1))) ||
      !appendJsonString(firstKey) ||
      !appendAscii(pretty ? ": " : ":")
    ) {
      return "limit";
    }
    if (maxNodes !== undefined && visited >= maxNodes) {
      return "node-limit";
    }
    if (lossless) {
      // SAFETY: lossless === true only when called with LosslessJsonValue entries from a truncated object node.
      const losslessEntries = entries as Record<string, LosslessJsonValue>;
      frames.push({
        kind: "lossless-object",
        entries: losslessEntries,
        keys,
        length: keys.length,
        index: 1,
      });
      isLossless = true;
      currentLossless = losslessEntries[firstKey]!;
    } else {
      // SAFETY: lossless === false only when called with JsonNode entries from a normal object node.
      const nodeEntries = entries as Record<string, JsonNode>;
      frames.push({
        kind: "node-object",
        entries: nodeEntries,
        keys,
        length: keys.length,
        index: 1,
      });
      isLossless = false;
      currentNode = nodeEntries[firstKey]!;
    }
    return "entered";
  };

  outer: while (true) {
    if (maxNodes !== undefined && visited >= maxNodes) {
      return stop(true);
    }
    visited += 1;

    if (!isLossless) {
      const node: JsonNode = currentNode;
      assertSerializableNode(node);
      if (node.kind === "string") {
        if (!appendJsonString(node.value)) return stop(false);
      } else if (node.kind === "number") {
        const literal =
          node.rawValue !== undefined
            ? validateJsonNumberLexeme(node.rawValue)
            : Number.isFinite(node.value)
              ? String(node.value)
              : "null";
        if (!appendAscii(literal)) return stop(false);
      } else if (node.kind === "boolean") {
        if (!appendAscii(node.value ? "true" : "false")) return stop(false);
      } else if (node.kind === "null") {
        if (!appendAscii("null")) return stop(false);
      } else if (node.kind === "array") {
        if (node.children) {
          const outcome = enterArray(node.children, false);
          if (outcome === "entered") continue;
          if (outcome === "limit") return stop(false);
          if (outcome === "node-limit") return stop(true);
        } else {
          visited -= 1;
          currentLossless = node.value;
          isLossless = true;
          continue;
        }
      } else if (node.children) {
        const outcome = enterObject(node.children, false);
        if (outcome === "entered") continue;
        if (outcome === "limit") return stop(false);
        if (outcome === "node-limit") return stop(true);
      } else {
        visited -= 1;
        currentLossless = node.value;
        isLossless = true;
        continue;
      }
    } else {
      const value = currentLossless!;
      if (typeof value === "string") {
        if (!appendJsonString(value)) return stop(false);
      } else if (value === null) {
        if (!appendAscii("null")) return stop(false);
      } else if (typeof value === "boolean") {
        if (!appendAscii(value ? "true" : "false")) return stop(false);
      } else if (value.type === "number") {
        if (!appendAscii(validateJsonNumberLexeme(value.rawValue))) return stop(false);
      } else if (value.type === "array") {
        const outcome = enterArray(value.items, true);
        if (outcome === "entered") continue;
        if (outcome === "limit") return stop(false);
        if (outcome === "node-limit") return stop(true);
      } else {
        const outcome = enterObject(value.entries, true);
        if (outcome === "entered") continue;
        if (outcome === "limit") return stop(false);
        if (outcome === "node-limit") return stop(true);
      }
    }

    while (frames.length > 0) {
      const frame = frames[frames.length - 1]!;
      if (frame.index >= frame.length) {
        frames.pop();
        const isArray = frame.kind === "node-array" || frame.kind === "lossless-array";
        if (pretty && !appendAscii(getIndentText(indentCache!, indentUnit, frames.length))) {
          return stop(false);
        }
        if (!appendAscii(isArray ? "]" : "}")) {
          return stop(false);
        }
        continue;
      }

      const nextIndex = frame.index;
      frame.index = nextIndex + 1;
      if (
        !appendAscii(pretty ? `,${getIndentText(indentCache!, indentUnit, frames.length)}` : ",")
      ) {
        return stop(false);
      }

      if (frame.kind === "node-array" || frame.kind === "lossless-array") {
        if (maxNodes !== undefined && visited >= maxNodes) {
          return stop(true);
        }
        if (frame.kind === "node-array") {
          isLossless = false;
          currentNode = frame.items[nextIndex]!;
        } else {
          isLossless = true;
          currentLossless = frame.items[nextIndex]!;
        }
      } else {
        const key = frame.keys[nextIndex]!;
        if (!appendJsonString(key) || !appendAscii(pretty ? ": " : ":")) {
          return stop(false);
        }
        if (maxNodes !== undefined && visited >= maxNodes) {
          return stop(true);
        }
        if (frame.kind === "node-object") {
          isLossless = false;
          currentNode = frame.entries[key]!;
        } else {
          isLossless = true;
          currentLossless = frame.entries[key]!;
        }
      }
      continue outer;
    }

    return {
      text: out,
      complete,
      characterLimitExceeded,
      byteLimitExceeded,
      nodeLimitExceeded,
    };
  }
};

/** Throws TypeError for incomplete preview data, including visited descendants. */
export const stringifyJsonNode = (node: JsonNode, options: FormatOptions = {}) => {
  assertSerializableNode(node);
  const indent = normalizedIndent(options.indent);
  const rawJson = getNativeRawJson();
  if (rawJson !== null) {
    const prepared = toRawJsonSerializable(node, rawJson, 0);
    if (prepared !== rawJsonFallback) {
      return indent > 0 ? JSON.stringify(prepared, null, indent) : JSON.stringify(prepared);
    }
  }
  return serializeIterative(node, indent, {}).text;
};

/** Limits output work, not input completeness: visited preview nodes still throw. */
export const stringifyJsonNodeWithLimits = (
  node: JsonNode,
  limits: JsonSerializationLimits,
  options: FormatOptions = {},
) => {
  const indent = normalizedIndent(options.indent);
  if (
    limits.maxCharacters === undefined &&
    limits.maxBytes === undefined &&
    limits.maxNodes === undefined
  ) {
    return {
      text: stringifyJsonNode(node, { indent }),
      complete: true,
      characterLimitExceeded: false,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    };
  }
  return serializeIterative(node, indent, limits);
};

/** Returns a display prefix of complete data; incomplete preview nodes still throw. */
export const stringifyJsonNodeBounded = (
  node: JsonNode,
  maxLength: number,
  options: FormatOptions = {},
) => {
  const result = serializeIterative(node, normalizedIndent(options.indent), {
    maxCharacters: normalizedMaxLength(maxLength),
  });
  return { text: result.text, truncated: result.characterLimitExceeded };
};

const materializeNodeToNative = (node: JsonNode, options: MaterializeOptions): NativeJsonValue => {
  assertSerializableNode(node);
  if (node.kind === "object" && node.children) {
    const result: NativeJsonObject = {};
    const children = node.children;
    for (const key in children) {
      if (!Object.hasOwn(children, key)) {
        continue;
      }
      const value = materializeNodeToNative(children[key]!, options);
      if (key === "__proto__") {
        Object.defineProperty(result, key, {
          configurable: true,
          enumerable: true,
          writable: true,
          value,
        });
      } else {
        result[key] = value;
      }
    }
    return result;
  }

  if (node.kind === "array" && node.children) {
    const children = node.children;
    const result: NativeJsonArray = [];
    for (let index = 0; index < children.length; index += 1) {
      result.push(materializeNodeToNative(children[index]!, options));
    }
    return result;
  }

  if (node.kind === "object" || node.kind === "array") {
    // SAFETY: materializeLosslessValue produces only JSON primitives, arrays, and plain objects.
    return materializeLosslessValue(node.value, options) as NativeJsonValue;
  }

  if (node.kind === "number" && node.rawValue !== undefined) {
    return materializeJsonNumber(node.rawValue, options);
  }
  return node.value;
};

/** Throws TypeError for incomplete preview data instead of fabricating values. */
// oxlint-disable-next-line anti-slop/no-unknown-returns -- Materialized JSON has no application schema; callers must narrow its decoded value.
export const materializeNode = (node: JsonNode, options: MaterializeOptions = {}): unknown =>
  materializeNodeToNative(node, options);
