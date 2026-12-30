export interface MatchLineIndex {
  readonly lineNumbers: Uint32Array;
  readonly prefixMatchCounts: Uint32Array;
}

export type MatchLineNumbers = MatchLineIndex | Float64Array;

const initialRunCapacity = 64;

export const emptyMatchLineIndex: MatchLineIndex = {
  lineNumbers: new Uint32Array(0),
  prefixMatchCounts: new Uint32Array(0),
};

export const isMatchLineIndex = (value: MatchLineNumbers): value is MatchLineIndex =>
  !(value instanceof Float64Array);

export const matchLineCount = (lines: MatchLineNumbers): number =>
  isMatchLineIndex(lines)
    ? (lines.prefixMatchCounts[lines.prefixMatchCounts.length - 1] ?? 0)
    : lines.length;

export const matchLineNumberAt = (
  lines: MatchLineNumbers,
  globalIndex: number,
): number | undefined => {
  if (!isMatchLineIndex(lines)) {
    return lines[globalIndex];
  }

  const { lineNumbers, prefixMatchCounts } = lines;
  const runCount = prefixMatchCounts.length;
  if (runCount === 0 || globalIndex < 0 || globalIndex >= prefixMatchCounts[runCount - 1]!) {
    return undefined;
  }

  let low = 0;
  let high = runCount - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (prefixMatchCounts[mid]! <= globalIndex) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return lineNumbers[low];
};

export const firstMatchIndexForLine = (lines: MatchLineNumbers, lineNumber: number): number => {
  if (!isMatchLineIndex(lines)) {
    let low = 0;
    let high = lines.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (lines[mid]! < lineNumber) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  }

  const { lineNumbers, prefixMatchCounts } = lines;
  let low = 0;
  let high = lineNumbers.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lineNumbers[mid]! < lineNumber) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  return low === 0 ? 0 : prefixMatchCounts[low - 1]!;
};

export const expandMatchLineNumbers = (lines: MatchLineNumbers): number[] => {
  if (!isMatchLineIndex(lines)) {
    return [...lines];
  }

  const { lineNumbers, prefixMatchCounts } = lines;
  const expanded: number[] = [];
  let writeIndex = 0;
  for (let run = 0; run < lineNumbers.length; run += 1) {
    const lineNumber = lineNumbers[run]!;
    const runEnd = prefixMatchCounts[run]!;
    while (writeIndex < runEnd) {
      expanded.push(lineNumber);
      writeIndex += 1;
    }
  }
  return expanded;
};

export class MatchLineIndexBuilder {
  private lineNumbers = new Uint32Array(initialRunCapacity);
  private prefixMatchCounts = new Uint32Array(initialRunCapacity);
  private runCount = 0;
  private total = 0;

  get count() {
    return this.total;
  }

  add(lineNumber: number, count = 1) {
    if (count <= 0) {
      return;
    }

    this.total += count;
    if (this.runCount > 0 && this.lineNumbers[this.runCount - 1] === lineNumber) {
      this.prefixMatchCounts[this.runCount - 1] = this.total;
      return;
    }

    if (this.runCount === this.lineNumbers.length) {
      const nextCapacity = this.lineNumbers.length * 2;
      const nextLines = new Uint32Array(nextCapacity);
      const nextCounts = new Uint32Array(nextCapacity);
      nextLines.set(this.lineNumbers);
      nextCounts.set(this.prefixMatchCounts);
      this.lineNumbers = nextLines;
      this.prefixMatchCounts = nextCounts;
    }

    this.lineNumbers[this.runCount] = lineNumber;
    this.prefixMatchCounts[this.runCount] = this.total;
    this.runCount += 1;
  }

  build(): MatchLineIndex {
    if (this.runCount === 0) {
      return emptyMatchLineIndex;
    }
    return {
      lineNumbers: this.lineNumbers.slice(0, this.runCount),
      prefixMatchCounts: this.prefixMatchCounts.slice(0, this.runCount),
    };
  }
}
