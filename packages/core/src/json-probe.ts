const isJsonWhitespaceCode = (code: number) =>
  code === 32 || code === 9 || code === 10 || code === 13;

const skipJsonWhitespace = (value: string, start: number, end: number) => {
  let index = start;
  while (index < end && isJsonWhitespaceCode(value.charCodeAt(index))) {
    index++;
  }
  return index;
};

const hasOnlyTrailingJsonWhitespace = (value: string, start: number, end: number) =>
  skipJsonWhitespace(value, start, end) === end;

const hasJsonLiteral = (value: string, start: number, end: number, literal: string) =>
  start + literal.length <= end &&
  value.startsWith(literal, start) &&
  hasOnlyTrailingJsonWhitespace(value, start + literal.length, end);

const hasJsonNumber = (value: string, start: number, end: number) => {
  let index = start;

  if (index < end && value.charCodeAt(index) === 45) {
    index++;
  }

  if (index < end && value.charCodeAt(index) === 48) {
    index++;
  } else {
    const integerStart = index;
    while (index < end) {
      const code = value.charCodeAt(index);
      if (code < 48 || code > 57) {
        break;
      }
      index++;
    }
    if (index === integerStart) {
      return false;
    }
  }

  if (index < end && value.charCodeAt(index) === 46) {
    index++;
    const fractionStart = index;
    while (index < end) {
      const code = value.charCodeAt(index);
      if (code < 48 || code > 57) {
        break;
      }
      index++;
    }
    if (index === fractionStart) {
      return false;
    }
  }

  if (index < end) {
    const exponentChar = value.charCodeAt(index);
    if (exponentChar === 101 || exponentChar === 69) {
      index++;
      if (index < end) {
        const signChar = value.charCodeAt(index);
        if (signChar === 43 || signChar === 45) {
          index++;
        }
      }
      const exponentStart = index;
      while (index < end) {
        const code = value.charCodeAt(index);
        if (code < 48 || code > 57) {
          break;
        }
        index++;
      }
      if (index === exponentStart) {
        return false;
      }
    }
  }

  return hasOnlyTrailingJsonWhitespace(value, index, end);
};

const skipTrailingJsonWhitespace = (value: string, start: number, end: number) => {
  let index = end - 1;
  while (index >= start && isJsonWhitespaceCode(value.charCodeAt(index))) {
    index--;
  }
  return index;
};

export const mightBeJsonRange = (value: string, rangeStart: number, rangeEnd: number) => {
  if (rangeStart >= rangeEnd) {
    return false;
  }
  const start = skipJsonWhitespace(value, rangeStart, rangeEnd);
  if (start >= rangeEnd) {
    return false;
  }
  const first = value.charCodeAt(start);

  if (first === 123) {
    const end = skipTrailingJsonWhitespace(value, start, rangeEnd);
    if (end <= start || value.charCodeAt(end) !== 125) {
      return false;
    }
    const innerStart = skipJsonWhitespace(value, start + 1, end + 1);
    const innerFirst = value.charCodeAt(innerStart);
    return innerFirst === 34 || innerFirst === 125;
  }
  if (first === 91 || first === 34) {
    const end = skipTrailingJsonWhitespace(value, start, rangeEnd);
    if (end <= start) {
      return false;
    }
    const last = value.charCodeAt(end);
    return (first === 91 && last === 93) || (first === 34 && last === 34);
  }
  if (first === 116) {
    return hasJsonLiteral(value, start, rangeEnd, "true");
  }
  if (first === 102) {
    return hasJsonLiteral(value, start, rangeEnd, "false");
  }
  if (first === 110) {
    return hasJsonLiteral(value, start, rangeEnd, "null");
  }
  return first === 45 || (first >= 48 && first <= 57)
    ? hasJsonNumber(value, start, rangeEnd)
    : false;
};

export const mightBeStringifiedJson = (value: string) => mightBeJsonRange(value, 0, value.length);

export const fastTrim = (value: string) => {
  const length = value.length;
  if (length === 0) {
    return "";
  }
  const first = value.charCodeAt(0);
  const last = value.charCodeAt(length - 1);
  if (first > 32 && first < 127 && last > 32 && last < 127) {
    return value;
  }
  return value.trim();
};

export const isStringifiedJson = (value: string) => {
  const trimmed = fastTrim(value);
  if (!trimmed || !mightBeStringifiedJson(trimmed)) {
    return false;
  }

  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
};
