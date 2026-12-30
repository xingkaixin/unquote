import {
  DEFAULT_MAX_DEPTH,
  stringifyJsonNodeBounded,
  truncateAtCodePointBoundary,
  type JsonNode,
} from "@unquote/core";

const previewLimit = 160;

const blockTextLimit = 8000;

const truncationSuffix = "... [truncated]";

const workItemsPerCharacter = 2;

const indents: string[] = [""];

const prefixFirstByDepth: string[] = ["\n"];

const prefixNextByDepth: string[] = [",\n"];

const suffixArrayByDepth: string[] = ["\n]"];

const suffixObjectByDepth: string[] = ["\n}"];

const indentForDepth = (depth: number) => {
  while (indents.length <= depth) {
    indents.push(`${indents[indents.length - 1]!}  `);
  }
  return indents[depth]!;
};

const entryPrefix = (depth: number, hasEntries: boolean) => {
  if (hasEntries) {
    while (prefixNextByDepth.length <= depth) {
      prefixNextByDepth.push(`,\n${indentForDepth(prefixNextByDepth.length)}`);
    }
    return prefixNextByDepth[depth]!;
  }
  while (prefixFirstByDepth.length <= depth) {
    prefixFirstByDepth.push(`\n${indentForDepth(prefixFirstByDepth.length)}`);
  }
  return prefixFirstByDepth[depth]!;
};

const arraySuffix = (depth: number) => {
  while (suffixArrayByDepth.length <= depth) {
    suffixArrayByDepth.push(`\n${indentForDepth(suffixArrayByDepth.length)}]`);
  }
  return suffixArrayByDepth[depth]!;
};

const objectSuffix = (depth: number) => {
  while (suffixObjectByDepth.length <= depth) {
    suffixObjectByDepth.push(`\n${indentForDepth(suffixObjectByDepth.length)}}`);
  }
  return suffixObjectByDepth[depth]!;
};

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff;

export const isWhitespaceCode = (code: number): boolean => {
  if (code <= 0x20) {
    return code === 0x20 || (code >= 0x09 && code <= 0x0d);
  }
  if (code < 0xa0) {
    return false;
  }
  return (
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
};

// Copy short slices through char codes so V8 allocates a flat string instead
// of a SlicedString that retains a multi-kilobyte parent buffer.
const copyDetachedSlice = (value: string, start: number, end: number) => {
  const length = end - start;
  if (length <= 0) {
    return "";
  }
  const codes: number[] = [];
  for (let index = start; index < end; index += 1) {
    codes.push(value.charCodeAt(index));
  }
  return String.fromCharCode(...codes);
};

export const trimTextBounded = (
  value: string,
  limit: number,
  maxPrefixWhenTruncated: number,
  suffix: string,
): string => {
  const length = value.length;
  let start = 0;
  while (start < length && isWhitespaceCode(value.charCodeAt(start))) {
    start += 1;
  }
  if (start >= length) {
    return "";
  }

  let end = length - 1;
  while (end > start && isWhitespaceCode(value.charCodeAt(end))) {
    end -= 1;
  }

  const trimmedLength = end - start + 1;
  if (trimmedLength <= limit) {
    if (start === 0 && end === length - 1) {
      return value;
    }
    return copyDetachedSlice(value, start, end + 1);
  }

  let prefixLength = maxPrefixWhenTruncated;
  if (
    prefixLength > 0 &&
    isHighSurrogate(value.charCodeAt(start + prefixLength - 1)) &&
    isLowSurrogate(value.charCodeAt(start + prefixLength))
  ) {
    prefixLength -= 1;
  }
  return `${copyDetachedSlice(value, start, start + prefixLength)}${suffix}`;
};

export const collapseWhitespaceBounded = (
  value: string,
  limit: number,
  maxPrefixWhenTruncated: number,
  suffix: string,
): string => {
  const length = value.length;
  let index = 0;
  while (index < length && isWhitespaceCode(value.charCodeAt(index))) {
    index += 1;
  }
  if (index >= length) {
    return "";
  }

  const codes: number[] = [];
  let pendingSpace = false;
  let truncated = false;
  let overflowCode = -1;

  for (; index < length; index += 1) {
    const code = value.charCodeAt(index);
    if (isWhitespaceCode(code)) {
      pendingSpace = true;
      continue;
    }

    if (pendingSpace) {
      pendingSpace = false;
      if (codes.length < limit) {
        codes.push(0x20);
      } else {
        truncated = true;
        overflowCode = 0x20;
        break;
      }
    }

    if (codes.length < limit) {
      codes.push(code);
    } else {
      truncated = true;
      overflowCode = code;
      break;
    }
  }

  if (!truncated) {
    return String.fromCharCode(...codes);
  }

  let prefixLength = maxPrefixWhenTruncated;
  if (prefixLength > 0) {
    const lastCode = codes[prefixLength - 1]!;
    const nextCode = prefixLength < codes.length ? codes[prefixLength]! : overflowCode;
    if (isHighSurrogate(lastCode) && isLowSurrogate(nextCode)) {
      prefixLength -= 1;
    }
  }
  if (prefixLength < codes.length) {
    codes.length = prefixLength;
  }
  return `${String.fromCharCode(...codes)}${suffix}`;
};

export const collapseWhitespaceSegmentsBounded = (
  segments: readonly string[],
  separatorIsWhitespace: boolean,
  limit: number,
  maxPrefixWhenTruncated: number,
  suffix: string,
): string => {
  const codes: number[] = [];
  let pendingSpace = false;
  let truncated = false;
  let overflowCode = -1;

  for (let segmentIndex = 0; segmentIndex < segments.length && !truncated; segmentIndex += 1) {
    const segment = segments[segmentIndex]!;
    if (segment.length === 0) {
      continue;
    }
    if (separatorIsWhitespace && codes.length > 0) {
      pendingSpace = true;
    }

    for (let index = 0; index < segment.length; index += 1) {
      const code = segment.charCodeAt(index);
      if (isWhitespaceCode(code)) {
        if (codes.length > 0) {
          pendingSpace = true;
        }
        continue;
      }

      if (pendingSpace) {
        pendingSpace = false;
        if (codes.length < limit) {
          codes.push(0x20);
        } else {
          truncated = true;
          overflowCode = 0x20;
          break;
        }
      }

      if (codes.length < limit) {
        codes.push(code);
      } else {
        truncated = true;
        overflowCode = code;
        break;
      }
    }
  }

  if (codes.length === 0) {
    return "";
  }
  if (!truncated) {
    return String.fromCharCode(...codes);
  }

  let prefixLength = maxPrefixWhenTruncated;
  if (prefixLength > 0) {
    const lastCode = codes[prefixLength - 1]!;
    const nextCode = prefixLength < codes.length ? codes[prefixLength]! : overflowCode;
    if (isHighSurrogate(lastCode) && isLowSurrogate(nextCode)) {
      prefixLength -= 1;
    }
  }
  if (prefixLength < codes.length) {
    codes.length = prefixLength;
  }
  return `${String.fromCharCode(...codes)}${suffix}`;
};

type ContainerValue = unknown[] | Record<string, unknown>;

type ContainerFrame =
  | {
      type: "array";
      value: unknown[];
      index: number;
      length: number;
      depth: number;
    }
  | {
      type: "object";
      value: Record<string, unknown>;
      keys: string[];
      index: number;
      hasEntries: boolean;
      depth: number;
    };

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- The formatter bounds and validates arbitrary agent payloads, including unsupported values.
const isUnsupportedValue = (value: unknown) =>
  value === undefined || typeof value === "function" || typeof value === "symbol";

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- The formatter bounds and validates arbitrary agent payloads, including unsupported values.
const serializeBounded = (rootValue: unknown, limit: number) => {
  let out = "";
  let truncated = false;

  const append = (value: string) => {
    if (truncated || value.length === 0) {
      return !truncated;
    }

    const remaining = limit - out.length;
    if (value.length <= remaining) {
      out += value;
      return true;
    }

    const prefix = truncateAtCodePointBoundary(value, remaining);
    if (prefix) {
      out += prefix;
    }
    truncated = true;
    return false;
  };

  const writeJsonString = (value: string) => {
    if (truncated) {
      return;
    }

    const remaining = limit - out.length;
    if (remaining <= 0) {
      truncated = true;
      return;
    }

    const bodyRemaining = remaining - 1;
    if (value.length <= bodyRemaining) {
      append(JSON.stringify(value));
      return;
    }

    if (bodyRemaining === 0) {
      out += '"';
      truncated = true;
      return;
    }

    // Keep a surrogate pair intact across the slice boundary so JSON.stringify
    // does not escape its high surrogate into a 6-char \uXXXX sequence.
    const sliceEnd =
      isHighSurrogate(value.charCodeAt(bodyRemaining - 1)) &&
      isLowSurrogate(value.charCodeAt(bodyRemaining))
        ? bodyRemaining + 1
        : bodyRemaining;
    append(JSON.stringify(value.slice(0, sliceEnd)));
  };

  const stack: ContainerFrame[] = [];
  const hasActiveContainer = (container: ContainerValue) => {
    for (let index = stack.length - 1; index >= 0; index -= 1) {
      if (stack[index]!.value === container) {
        return true;
      }
    }
    return false;
  };

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- The formatter bounds and validates arbitrary agent payloads, including unsupported values.
  const writeValue = (value: unknown, depth: number) => {
    if (typeof value === "string") {
      writeJsonString(value);
      return;
    }
    if (typeof value === "number") {
      append(Number.isFinite(value) ? String(value) : "null");
      return;
    }
    if (typeof value === "boolean" || value === null) {
      append(String(value));
      return;
    }
    if (typeof value === "bigint") {
      writeJsonString(String(value));
      return;
    }
    if (typeof value !== "object") {
      append("null");
      return;
    }

    // SAFETY: The guard above excludes null and primitives; only object identity is used for cycle detection.
    const container = value as ContainerValue;
    if (depth >= DEFAULT_MAX_DEPTH || hasActiveContainer(container)) {
      truncated = true;
      return;
    }

    if (Array.isArray(value)) {
      let length: number;
      try {
        length = value.length;
      } catch {
        truncated = true;
        return;
      }
      if (length === 0) {
        append("[]");
        return;
      }
      if (append("[")) {
        stack.push({
          type: "array",
          value,
          index: 0,
          length,
          depth,
        });
      }
      return;
    }

    let keys: string[];
    try {
      keys = Object.keys(value);
    } catch {
      truncated = true;
      return;
    }
    if (keys.length === 0) {
      append("{}");
      return;
    }
    if (append("{")) {
      stack.push({
        type: "object",
        // SAFETY: This branch is a non-null, non-array object; each raw property is inspected during traversal.
        value: value as Record<string, unknown>,
        keys,
        index: 0,
        hasEntries: false,
        depth,
      });
    }
  };

  const workLimit = Math.max(limit * workItemsPerCharacter, DEFAULT_MAX_DEPTH);
  let workItems = 0;

  writeValue(rootValue, 0);

  while (stack.length > 0 && !truncated) {
    workItems += 1;
    if (workItems > workLimit) {
      truncated = true;
      break;
    }

    const frame = stack[stack.length - 1]!;
    if (frame.type === "array") {
      if (frame.index >= frame.length) {
        stack.pop();
        append(arraySuffix(frame.depth));
        continue;
      }

      let item: unknown;
      try {
        item = frame.value[frame.index];
      } catch {
        truncated = true;
        break;
      }
      append(entryPrefix(frame.depth + 1, frame.index > 0));
      frame.index += 1;
      if (!truncated) {
        writeValue(item, frame.depth + 1);
      }
      continue;
    }

    if (frame.index >= frame.keys.length) {
      stack.pop();
      append(frame.hasEntries ? objectSuffix(frame.depth) : "}");
      continue;
    }

    const key = frame.keys[frame.index]!;
    frame.index += 1;

    let item: unknown;
    try {
      item = frame.value[key];
    } catch {
      // oxlint-disable-next-line anti-slop/no-known-value-widening -- A failing raw getter is replaced by a printable fallback in the same traversal slot.
      item = "[unavailable]";
    }
    if (isUnsupportedValue(item)) {
      continue;
    }

    append(entryPrefix(frame.depth + 1, frame.hasEntries));
    writeJsonString(key);
    append(": ");
    frame.hasEntries = true;
    if (!truncated) {
      writeValue(item, frame.depth + 1);
    }
  }

  return truncated ? `${out}${truncationSuffix}` : out;
};

export const truncateText = (value: string, limit: number) =>
  value.length <= limit ? value : `${truncateAtCodePointBoundary(value, limit)}${truncationSuffix}`;

export const truncatePreview = (value: string) =>
  collapseWhitespaceBounded(value, previewLimit, previewLimit, truncationSuffix);

export const truncatePreviewSegments = (
  segments: readonly string[],
  separatorIsWhitespace = false,
) =>
  collapseWhitespaceSegmentsBounded(
    segments,
    separatorIsWhitespace,
    previewLimit,
    previewLimit,
    truncationSuffix,
  );

export const truncateBlockText = (value: string) => truncateText(value, blockTextLimit);

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- The formatter bounds and validates arbitrary agent payloads, including unsupported values.
export const formatAgentBlockValue = (value: unknown) => {
  if (typeof value === "string") {
    return truncateBlockText(value);
  }
  if (value === undefined || value === null) {
    return "";
  }
  return serializeBounded(value, blockTextLimit);
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- The formatter bounds and validates arbitrary agent payloads, including unsupported values.
export const formatAgentPreviewValue = (value: unknown) =>
  truncatePreview(formatAgentBlockValue(value));

export const formatAgentFieldValue = (node: JsonNode) => {
  const stringValue = node.rawString ?? (node.kind === "string" ? node.value : undefined);
  if (stringValue !== undefined) {
    return truncateBlockText(stringValue);
  }
  const result = stringifyJsonNodeBounded(node, blockTextLimit, { indent: 0 });
  return result.truncated ? `${result.text}${truncationSuffix}` : result.text;
};
