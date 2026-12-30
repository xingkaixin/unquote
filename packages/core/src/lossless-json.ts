import type {
  LosslessJsonArrayValue,
  LosslessJsonObjectValue,
  LosslessJsonValue,
  MaterializeOptions,
} from "./types.js";

const markerBase = "\0unquote:number";

const jsonNumberPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

interface JsonParseContext {
  source?: string;
}

type ContextualJsonParse = (
  input: string,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unknown-returns -- JSON decoding and materialization carry arbitrary values until each kind is inspected. The JSON.parse reviver contract permits arbitrary input and replacement values.
  reviver: (key: string, value: unknown, context?: JsonParseContext) => unknown,
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- The JSON.parse reviver contract permits arbitrary input and replacement values.
) => unknown;

// SAFETY: The optional third reviver argument is runtime-probed below; ES2022 typings omit its source context.
const contextualJsonParse: ContextualJsonParse = (input, reviver) =>
  (JSON.parse as ContextualJsonParse)(input, reviver);

const supportsJsonParseSource = (() => {
  let source: string | undefined;
  contextualJsonParse("0", (_key, value, context) => {
    source = context?.source;
    return value;
  });
  return source === "0";
})();

const escapedCharacter = (value: string, index: number) => {
  const escape = value[index + 1];
  if (escape === "u") {
    const hex = value.slice(index + 2, index + 6);
    return {
      character: String.fromCharCode(Number.parseInt(hex, 16)),
      nextIndex: index + 6,
    };
  }

  // oxlint-disable-next-line anti-slop/no-known-value-widening -- The escape lookup accepts arbitrary input characters and falls back for absent keys.
  const characters: Record<string, string> = {
    '"': '"',
    "\\": "\\",
    "/": "/",
    b: "\b",
    f: "\f",
    n: "\n",
    r: "\r",
    t: "\t",
  };
  return {
    character: characters[escape ?? ""] ?? "",
    nextIndex: index + 2,
  };
};

const scanString = (input: string, start: number) => {
  let index = start + 1;
  let markerIndex = 0;
  let trackingMarker = true;
  let collisionColonCount = -1;

  while (index < input.length) {
    if (input[index] === '"') {
      return {
        end: index + 1,
        colonCount: collisionColonCount,
      };
    }

    const decoded =
      input[index] === "\\"
        ? escapedCharacter(input, index)
        : { character: input[index]!, nextIndex: index + 1 };
    index = decoded.nextIndex;

    if (!trackingMarker) {
      continue;
    }
    if (markerIndex < markerBase.length) {
      if (decoded.character !== markerBase[markerIndex]) {
        trackingMarker = false;
      } else {
        markerIndex += 1;
        if (markerIndex === markerBase.length) {
          collisionColonCount = 0;
        }
      }
      continue;
    }
    if (decoded.character === ":") {
      collisionColonCount += 1;
    } else {
      trackingMarker = false;
    }
  }

  return { end: input.length, colonCount: -1 };
};

const chooseNumberMarker = (input: string) => {
  let maxColonCount = -1;
  for (let index = 0; index < input.length; index += 1) {
    if (input[index] !== '"') {
      continue;
    }
    const scanned = scanString(input, index);
    maxColonCount = Math.max(maxColonCount, scanned.colonCount);
    index = scanned.end - 1;
  }
  return `${markerBase}${":".repeat(maxColonCount + 1)}`;
};

const scanNumberEnd = (input: string, start: number) => {
  let index = start;
  if (input[index] === "-") {
    index += 1;
  }

  if (input[index] === "0") {
    index += 1;
  } else {
    const integerStart = index;
    while (index < input.length && input[index]! >= "0" && input[index]! <= "9") {
      index += 1;
    }
    if (index === integerStart) {
      return start;
    }
  }

  if (input[index] === ".") {
    index += 1;
    while (index < input.length && input[index]! >= "0" && input[index]! <= "9") {
      index += 1;
    }
  }

  if (input[index] === "e" || input[index] === "E") {
    index += 1;
    if (input[index] === "+" || input[index] === "-") {
      index += 1;
    }
    while (index < input.length && input[index]! >= "0" && input[index]! <= "9") {
      index += 1;
    }
  }

  return jsonNumberPattern.test(input.slice(start, index)) ? index : start;
};

const replaceNumbers = (input: string, marker: string) => {
  const parts: string[] = [];
  let unchangedStart = 0;
  let replaced = false;

  for (let index = 0; index < input.length; index += 1) {
    if (input[index] === '"') {
      index = scanString(input, index).end - 1;
      continue;
    }

    const character = input[index]!;
    if (character !== "-" && (character < "0" || character > "9")) {
      continue;
    }

    const end = scanNumberEnd(input, index);
    if (end === index) {
      continue;
    }

    parts.push(
      input.slice(unchangedStart, index),
      JSON.stringify(`${marker}${input.slice(index, end)}`),
    );
    unchangedStart = end;
    index = end - 1;
    replaced = true;
  }

  if (!replaced) {
    return input;
  }
  parts.push(input.slice(unchangedStart));
  return parts.join("");
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JSON decoding and materialization carry arbitrary values until each kind is inspected.
const primitiveValue = (value: unknown, marker: string): LosslessJsonValue => {
  if (typeof value === "string" && value.startsWith(marker)) {
    return { type: "number", rawValue: value.slice(marker.length) };
  }
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  throw new TypeError(`Unsupported parsed JSON value: ${typeof value}`);
};

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- JSON decoding and materialization carry arbitrary values until each kind is inspected.
const toLosslessValue = (root: unknown, marker: string): LosslessJsonValue => {
  if (root === null || typeof root !== "object") {
    return primitiveValue(root, marker);
  }

  const converted = new WeakMap<object, LosslessJsonObjectValue | LosslessJsonArrayValue>();
  const pending: Array<{ value: object; visited: boolean }> = [{ value: root, visited: false }];

  while (pending.length > 0) {
    const current = pending.pop()!;
    if (!current.visited) {
      pending.push({ value: current.value, visited: true });
      for (const child of Object.values(current.value)) {
        if (child !== null && typeof child === "object") {
          pending.push({ value: child, visited: false });
        }
      }
      continue;
    }

    if (Array.isArray(current.value)) {
      const items = current.value.map((child) =>
        child !== null && typeof child === "object"
          ? converted.get(child)!
          : primitiveValue(child, marker),
      );
      converted.set(current.value, { type: "array", items });
      continue;
    }

    const entries = Object.fromEntries(
      Object.entries(current.value).map(([key, child]) => [
        key,
        child !== null && typeof child === "object"
          ? converted.get(child)!
          : primitiveValue(child, marker),
      ]),
    );
    converted.set(current.value, { type: "object", entries });
  }

  return converted.get(root)!;
};

export const parseLosslessJsonFallback = (input: string): LosslessJsonValue => {
  // Replacing numbers can turn invalid numeric object keys into valid strings.
  JSON.parse(input);
  const marker = chooseNumberMarker(input);
  const transformed = replaceNumbers(input, marker);
  const parsed: unknown = JSON.parse(transformed);
  return toLosslessValue(parsed, marker);
};

// SAFETY: JSON.parse visits children before parents; every reviver branch returns a LosslessJsonValue.
const parseWithSourceContext = (input: string) =>
  contextualJsonParse(input, (_key, value, context): LosslessJsonValue => {
    if (typeof value === "number") {
      if (!context?.source) {
        throw new TypeError("JSON.parse did not expose the number source");
      }
      return { type: "number", rawValue: context.source };
    }
    if (Array.isArray(value)) {
      // SAFETY: The bottom-up reviver has already converted every array item to a LosslessJsonValue.
      return { type: "array", items: value as LosslessJsonValue[] };
    }
    if (value !== null && typeof value === "object") {
      // SAFETY: The bottom-up reviver has already converted every own object property to a LosslessJsonValue.
      return { type: "object", entries: value as Record<string, LosslessJsonValue> };
    }
    // SAFETY: Valid JSON has only strings, booleans, and null after numbers and containers were handled above.
    return value as string | boolean | null;
  }) as LosslessJsonValue;

export const hasNonCanonicalJsonNumber = (input: string): boolean => {
  const length = input.length;
  let index = 0;

  while (index < length) {
    const code = input.charCodeAt(index);
    if (code === 34) {
      index += 1;
      while (index < length) {
        const nextQuote = input.indexOf('"', index);
        if (nextQuote === -1) {
          return true;
        }
        let backslashIndex = nextQuote - 1;
        while (backslashIndex >= index && input.charCodeAt(backslashIndex) === 92) {
          backslashIndex -= 1;
        }
        index = nextQuote + 1;
        if (((nextQuote - 1 - backslashIndex) & 1) === 0) {
          break;
        }
      }
      continue;
    }

    if (code === 45 || (code >= 48 && code <= 57)) {
      const negative = code === 45;
      if (negative) {
        index += 1;
      }
      const intStart = index;
      while (index < length) {
        const digit = input.charCodeAt(index);
        if (digit < 48 || digit > 57) {
          break;
        }
        index += 1;
      }
      const intLength = index - intStart;
      if (intLength === 0) {
        return true;
      }

      const firstDigit = input.charCodeAt(intStart);
      const next = index < length ? input.charCodeAt(index) : 0;
      if (next === 101 || next === 69) {
        return true;
      }
      if (next === 46) {
        if (negative && intLength === 1 && firstDigit === 48) {
          return true;
        }
        index += 1;
        const fracStart = index;
        let leadingFractionZeros = 0;
        let countingZeros = intLength === 1 && firstDigit === 48;
        while (index < length) {
          const digit = input.charCodeAt(index);
          if (digit < 48 || digit > 57) {
            break;
          }
          if (countingZeros) {
            if (digit === 48) {
              leadingFractionZeros += 1;
            } else {
              countingZeros = false;
            }
          }
          index += 1;
        }
        const fracLength = index - fracStart;
        const afterFraction = index < length ? input.charCodeAt(index) : 0;
        if (
          fracLength === 0 ||
          afterFraction === 101 ||
          afterFraction === 69 ||
          input.charCodeAt(index - 1) === 48 ||
          leadingFractionZeros >= 6 ||
          intLength + fracLength > 14
        ) {
          return true;
        }
        continue;
      }

      if (intLength >= 16 || (negative && intLength === 1 && firstDigit === 48)) {
        return true;
      }
      continue;
    }

    index += 1;
  }

  return false;
};

export type NativeJsonArray = NativeJsonValue[];

export type NativeJsonObject = { [key: string]: NativeJsonValue };

export type NativeJsonValue = string | number | boolean | null | NativeJsonArray | NativeJsonObject;

export const parseNativeJson = (input: string): NativeJsonValue =>
  // SAFETY: JSON.parse returns only primitives, arrays, and plain objects matching NativeJsonValue.
  JSON.parse(input) as NativeJsonValue;

export const nativeToLosslessObject = (record: NativeJsonObject): LosslessJsonObjectValue =>
  // SAFETY: nativeToLosslessValue maps every plain object root to a LosslessJsonObjectValue.
  nativeToLosslessValue(record) as LosslessJsonObjectValue;

export const nativeToLosslessArray = (items: NativeJsonArray): LosslessJsonArrayValue =>
  // SAFETY: nativeToLosslessValue maps every array root to a LosslessJsonArrayValue.
  nativeToLosslessValue(items) as LosslessJsonArrayValue;

export const nativeToLosslessValue = (root: NativeJsonValue): LosslessJsonValue => {
  if (root === null || typeof root === "string" || typeof root === "boolean") {
    return root;
  }
  if (typeof root === "number") {
    return { type: "number", rawValue: String(root) };
  }

  const converted = new WeakMap<
    NativeJsonObject | NativeJsonArray,
    LosslessJsonObjectValue | LosslessJsonArrayValue
  >();
  const pending: Array<{ value: NativeJsonObject | NativeJsonArray; visited: boolean }> = [
    { value: root, visited: false },
  ];

  while (pending.length > 0) {
    const current = pending.pop()!;
    if (!current.visited) {
      pending.push({ value: current.value, visited: true });
      if (Array.isArray(current.value)) {
        for (let index = 0; index < current.value.length; index += 1) {
          const child = current.value[index]!;
          if (child !== null && typeof child === "object") {
            pending.push({ value: child, visited: false });
          }
        }
      } else {
        const record = current.value;
        for (const key in record) {
          if (Object.hasOwn(record, key)) {
            const child = record[key]!;
            if (child !== null && typeof child === "object") {
              pending.push({ value: child, visited: false });
            }
          }
        }
      }
      continue;
    }

    if (Array.isArray(current.value)) {
      const items: LosslessJsonValue[] = [];
      for (let index = 0; index < current.value.length; index += 1) {
        const child = current.value[index]!;
        items.push(
          child !== null && typeof child === "object"
            ? converted.get(child)!
            : typeof child === "number"
              ? { type: "number", rawValue: String(child) }
              : child,
        );
      }
      converted.set(current.value, { type: "array", items });
      continue;
    }

    const entries: Record<string, LosslessJsonValue> = {};
    const record = current.value;
    for (const key in record) {
      if (!Object.hasOwn(record, key)) {
        continue;
      }
      const child = record[key]!;
      const convertedChild: LosslessJsonValue =
        child !== null && typeof child === "object"
          ? converted.get(child)!
          : typeof child === "number"
            ? { type: "number", rawValue: String(child) }
            : child;
      if (key === "__proto__") {
        Object.defineProperty(entries, key, {
          configurable: true,
          enumerable: true,
          writable: true,
          value: convertedChild,
        });
      } else {
        entries[key] = convertedChild;
      }
    }
    converted.set(current.value, { type: "object", entries });
  }

  return converted.get(root)!;
};

export const parseLosslessJson = (input: string): LosslessJsonValue => {
  if (supportsJsonParseSource) {
    try {
      return parseWithSourceContext(input);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw error;
      }
      // Reviver traversal can exceed an engine's call stack for deeply nested
      // but valid JSON. The iterative fallback keeps maxDepth protection intact.
    }
  }
  return parseLosslessJsonFallback(input);
};

interface NormalizedDecimal {
  digits: string;
  exponent: number;
  negative: boolean;
}

const normalizeDecimal = (rawValue: string): NormalizedDecimal | null => {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(rawValue);
  if (!match) {
    return null;
  }

  const exponentText = (match[4] ?? "0").replace(/^([+-]?)0+(?=\d)/, "$1");
  if (exponentText.replace(/^[+-]/, "").length > 15) {
    return null;
  }

  const fraction = match[3] ?? "";
  let digits = `${match[2]}${fraction}`.replace(/^0+/, "");
  if (!digits) {
    return { digits: "0", exponent: 0, negative: false };
  }

  let exponent = Number(exponentText) - fraction.length;
  const trailingZeros = /0+$/.exec(digits)?.[0].length ?? 0;
  if (trailingZeros > 0) {
    digits = digits.slice(0, -trailingZeros);
    exponent += trailingZeros;
  }

  return { digits, exponent, negative: match[1] === "-" };
};

const isSafelyRepresented = (rawValue: string, value: number) => {
  if (!Number.isFinite(value)) {
    return false;
  }

  const source = normalizeDecimal(rawValue);
  if (!source) {
    return false;
  }
  if (source.exponent >= 0) {
    return Number.isSafeInteger(value);
  }

  const represented = normalizeDecimal(String(value));
  return (
    represented !== null &&
    source.digits === represented.digits &&
    source.exponent === represented.exponent &&
    source.negative === represented.negative
  );
};

const scanJsonNumber = (
  rawValue: string,
): { kind: "int" | "dec" | "exp"; totalDigits: number } | null => {
  const length = rawValue.length;
  if (length === 0) {
    return null;
  }

  let index = rawValue.charCodeAt(0) === 45 ? 1 : 0;
  if (index >= length) {
    return null;
  }

  const intStart = index;
  const firstDigit = rawValue.charCodeAt(index);
  if (firstDigit === 48) {
    index += 1;
  } else if (firstDigit >= 49 && firstDigit <= 57) {
    index += 1;
    while (index < length) {
      const code = rawValue.charCodeAt(index);
      if (code < 48 || code > 57) {
        break;
      }
      index += 1;
    }
  } else {
    return null;
  }

  const intDigits = index - intStart;
  if (index === length) {
    return { kind: "int", totalDigits: intDigits };
  }

  let fracDigits = 0;
  if (rawValue.charCodeAt(index) === 46) {
    index += 1;
    const fractionStart = index;
    while (index < length) {
      const code = rawValue.charCodeAt(index);
      if (code < 48 || code > 57) {
        break;
      }
      index += 1;
    }
    fracDigits = index - fractionStart;
    if (fracDigits === 0) {
      return null;
    }
    if (index === length) {
      return { kind: "dec", totalDigits: intDigits + fracDigits };
    }
  }

  const exponentChar = rawValue.charCodeAt(index);
  if (exponentChar === 101 || exponentChar === 69) {
    index += 1;
    if (index < length) {
      const sign = rawValue.charCodeAt(index);
      if (sign === 43 || sign === 45) {
        index += 1;
      }
    }
    const exponentStart = index;
    while (index < length) {
      const code = rawValue.charCodeAt(index);
      if (code < 48 || code > 57) {
        break;
      }
      index += 1;
    }
    if (index > exponentStart && index === length) {
      return { kind: "exp", totalDigits: intDigits + fracDigits };
    }
  }

  return null;
};

export const validateJsonNumberLexeme = (rawValue: string) => {
  if (scanJsonNumber(rawValue) === null) {
    throw new TypeError(`Invalid JSON number lexeme: ${rawValue}`);
  }
  return rawValue;
};

export const materializeJsonNumber = (rawValue: string, options: MaterializeOptions = {}) => {
  const scanned = scanJsonNumber(rawValue);
  if (scanned === null) {
    throw new TypeError(`Invalid JSON number lexeme: ${rawValue}`);
  }

  const value = Number(rawValue);
  if (options.numbers === "approximate") {
    return value;
  }
  // Integers and plain decimals within 15 total digits round-trip uniquely in binary64;
  // for longer pure integers, monotonicity of round-to-nearest-even makes isSafeInteger exact.
  if (scanned.kind === "int") {
    if (scanned.totalDigits <= 15 || Number.isSafeInteger(value)) {
      return value;
    }
  } else if (scanned.kind === "dec" && scanned.totalDigits <= 15) {
    return value;
  } else if (isSafelyRepresented(rawValue, value)) {
    return value;
  }

  throw new RangeError(
    `JSON number ${rawValue} cannot be represented safely as a JavaScript number; ` +
      'pass { numbers: "approximate" } to opt into rounding',
  );
};

type MaterializeTask =
  | { source: LosslessJsonValue; target: unknown[]; index: number }
  | { source: LosslessJsonValue; target: Record<string, unknown>; key: string };

const assignMaterializedTarget = (
  task: MaterializeTask,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- JSON decoding and materialization carry arbitrary values until each kind is inspected.
  value: unknown,
) => {
  if ("index" in task) {
    task.target[task.index] = value;
  } else if (task.key === "__proto__") {
    Object.defineProperty(task.target, task.key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  } else {
    task.target[task.key] = value;
  }
};

export const materializeLosslessValue = (
  root: LosslessJsonValue,
  options: MaterializeOptions = {},
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- Materialized JSON has no application schema; callers must narrow its decoded value.
): unknown => {
  const rootBox: unknown[] = [];
  const pending: MaterializeTask[] = [{ source: root, target: rootBox, index: 0 }];

  while (pending.length > 0) {
    const task = pending.pop()!;
    const { source } = task;

    if (source === null || typeof source === "string" || typeof source === "boolean") {
      assignMaterializedTarget(task, source);
      continue;
    }
    if (source.type === "number") {
      assignMaterializedTarget(task, materializeJsonNumber(source.rawValue, options));
      continue;
    }

    if (source.type === "array") {
      const array: unknown[] = [];
      assignMaterializedTarget(task, array);
      for (let index = source.items.length - 1; index >= 0; index -= 1) {
        pending.push({ source: source.items[index]!, target: array, index });
      }
      continue;
    }

    const object: Record<string, unknown> = {};
    assignMaterializedTarget(task, object);
    const keys = Object.keys(source.entries);
    for (let index = keys.length - 1; index >= 0; index -= 1) {
      const childKey = keys[index]!;
      pending.push({ source: source.entries[childKey]!, target: object, key: childKey });
    }
  }

  return rootBox[0];
};
