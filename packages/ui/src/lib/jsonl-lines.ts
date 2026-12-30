export interface JsonlLineScanResult {
  buffer: string;
  stopped: boolean;
}

const stripTrailingCarriageReturn = (value: string) =>
  value.length > 0 && value.charCodeAt(value.length - 1) === 13 ? value.slice(0, -1) : value;

export const drainJsonlLines = (
  buffer: string,
  chunk: string,
  done: boolean,
  onLine: (line: string) => boolean | void,
): JsonlLineScanResult => {
  let lineStart = 0;
  let newlineIndex = chunk.indexOf("\n");
  let prefix = buffer;

  while (newlineIndex >= 0) {
    // Check for `\r` on the small tail chunk before concatenating with `prefix`
    // so multi-chunk lines avoid flattening ConsStrings just to strip CRLF.
    let line: string;
    if (newlineIndex > lineStart) {
      const sliceEnd = chunk.charCodeAt(newlineIndex - 1) === 13 ? newlineIndex - 1 : newlineIndex;
      const slice = sliceEnd > lineStart ? chunk.slice(lineStart, sliceEnd) : "";
      line = prefix ? (slice ? prefix + slice : prefix) : slice;
    } else {
      line = stripTrailingCarriageReturn(prefix);
    }
    prefix = "";
    if (onLine(line) === false) {
      return { buffer: chunk.slice(newlineIndex + 1), stopped: true };
    }

    lineStart = newlineIndex + 1;
    newlineIndex = chunk.indexOf("\n", lineStart);
  }

  const remainder = lineStart === 0 ? chunk : chunk.slice(lineStart);
  if (done) {
    if (!prefix && !remainder) {
      return { buffer: "", stopped: false };
    }
    const line = remainder
      ? prefix
        ? prefix + stripTrailingCarriageReturn(remainder)
        : stripTrailingCarriageReturn(remainder)
      : stripTrailingCarriageReturn(prefix);
    return { buffer: "", stopped: onLine(line) === false };
  }

  const tail = prefix ? (remainder ? prefix + remainder : prefix) : remainder;
  return { buffer: tail, stopped: false };
};
