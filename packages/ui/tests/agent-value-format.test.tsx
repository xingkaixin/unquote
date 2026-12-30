import { describe, expect, it } from "vitest";
import {
  formatAgentBlockValue,
  formatAgentPreviewValue,
  isWhitespaceCode,
  truncateBlockText,
  truncatePreview,
  truncatePreviewSegments,
} from "../src/lib/agent-session/agent-value-format";

describe("agent value formatting", () => {
  it("preserves the existing layouts for ordinary JSON values", () => {
    const value = { path: "/tmp", flags: [true, null] };

    expect(formatAgentBlockValue(value)).toBe(JSON.stringify(value, null, 2));
    expect(formatAgentPreviewValue(value)).toBe('{ "path": "/tmp", "flags": [ true, null ] }');
  });

  it("matches JSON primitive and escaping semantics", () => {
    const value = {
      negativeZero: -0,
      nonFinite: Number.POSITIVE_INFINITY,
      omitted: undefined,
      values: [undefined, Number.NaN, 'quote"\n😀\ud800'],
    };

    expect(formatAgentBlockValue(value)).toBe(JSON.stringify(value, null, 2));
  });

  it("bounds deeply nested values without recursing on the JavaScript stack", () => {
    // oxlint-disable-next-line anti-slop/no-known-value-widening -- The deep fixture changes from a primitive to recursively nested arrays.
    let value: unknown = "leaf";
    for (let depth = 0; depth < 7_000; depth += 1) {
      // oxlint-disable-next-line anti-slop/no-known-value-widening -- The deep fixture changes from a primitive to recursively nested arrays.
      value = [value];
    }

    expect(() => formatAgentBlockValue(value)).not.toThrow();
    expect(formatAgentBlockValue(value)).toMatch(/\.\.\. \[truncated\]$/);
    expect(formatAgentBlockValue(value).length).toBeLessThanOrEqual(8_015);
  });

  it("stops reading later properties after reaching the output budget", () => {
    let laterPropertyRead = false;
    const value = {
      first: "x".repeat(20_000),
      get later() {
        laterPropertyRead = true;
        return "unexpected";
      },
    };

    expect(formatAgentBlockValue(value)).toMatch(/\.\.\. \[truncated\]$/);
    expect(laterPropertyRead).toBe(false);
  });

  it("keeps preview truncation on a code point boundary", () => {
    const prefix = "a".repeat(159);
    const preview = truncatePreview(`${prefix}😀tail`);

    expect(preview).toBe(`${prefix}... [truncated]`);
    expect(JSON.stringify(preview)).not.toContain("\\ud83d");
  });

  it("keeps block-text truncation on a code point boundary", () => {
    const prefix = "a".repeat(7_999);
    const block = truncateBlockText(`${prefix}😀tail`);

    expect(block).toBe(`${prefix}... [truncated]`);
    expect(JSON.stringify(block)).not.toContain("\\ud83d");
  });

  it("matches RegExp \\s classification across all 65,536 UTF-16 code units", () => {
    for (let code = 0; code <= 0xffff; code += 1) {
      expect(isWhitespaceCode(code)).toBe(/^\s$/.test(String.fromCharCode(code)));
    }
  });

  it("matches JSON.stringify across control chars, escapes, Unicode, lone surrogates, and empty containers", () => {
    const controls = Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)).join("");
    const value = {
      controls,
      escapes: 'quote" slash\\ bs\b ff\f nl\n cr\r tab\t',
      unicode: "café 日本語 🧪✨\u2028\u2029",
      loneSurrogates: "\ud800mid\udbffend\udc00low\udfff",
      emptyArray: [],
      emptyObject: {},
      onlyUndefined: { skipped: undefined },
      nested: [{ a: 1, b: [true, false, null, ""] }],
    };

    expect(formatAgentBlockValue(value)).toBe(JSON.stringify(value, null, 2));
    expect(formatAgentBlockValue({ big: 12345678901234567890n })).toBe(
      '{\n  "big": "12345678901234567890"\n}',
    );
  });

  it("preserves exact truncation boundaries for surrogate pairs, lone surrogates, and escapes", () => {
    // Prefix inside `{\n  "k": "` is 10 chars; 7,989 'a's leave 1 char before limit 8,000.
    const pairAtBoundary = { k: `${"a".repeat(7_989)}😀tail` };
    const formattedPair = formatAgentBlockValue(pairAtBoundary);
    expect(formattedPair).toBe(`{\n  "k": "${"a".repeat(7_989)}... [truncated]`);
    expect(JSON.stringify(formattedPair)).not.toContain("\\ud83d");

    // A lone high surrogate expands to \ud800, so the 1 remaining char keeps the leading backslash.
    const loneHighAtBoundary = { k: `${"a".repeat(7_989)}\ud800tail` };
    expect(formatAgentBlockValue(loneHighAtBoundary)).toBe(
      `{\n  "k": "${"a".repeat(7_989)}\\... [truncated]`,
    );

    // A newline escape crossing the boundary keeps the partial backslash before truncating.
    const escapeAtBoundary = { k: `${"a".repeat(7_989)}\ntail` };
    expect(formatAgentBlockValue(escapeAtBoundary)).toBe(
      `{\n  "k": "${"a".repeat(7_989)}\\... [truncated]`,
    );

    // Exact closing quote overflow truncates right after the final body char.
    const exactBodyFill = { k: "a".repeat(7_990) };
    expect(formatAgentBlockValue(exactBodyFill)).toBe(
      `{\n  "k": "${"a".repeat(7_990)}... [truncated]`,
    );
  });

  it("handles circular references, throwing getters, and throwing Proxy traps cleanly", () => {
    interface CircularNode {
      ok: boolean;
      self?: CircularNode;
    }

    const circular: CircularNode = { ok: true };
    circular.self = circular;
    expect(formatAgentBlockValue(circular)).toMatch(/\.\.\. \[truncated\]$/);

    const withThrowingGetter = {
      get broken() {
        throw new Error("boom");
      },
    };
    expect(formatAgentBlockValue(withThrowingGetter)).toBe('{\n  "broken": "[unavailable]"\n}');

    const throwingKeysProxy = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error("ownKeys failed");
        },
      },
    );
    expect(formatAgentBlockValue(throwingKeysProxy)).toBe("... [truncated]");
  });

  it("normalizes ASCII and Unicode whitespace in truncatePreview with exact boundary parity", () => {
    expect(truncatePreview("   \t\n\u00a0\u3000\ufeff  ")).toBe("");
    expect(truncatePreview(" \u00a0alpha\n\t\u3000beta\u2028gamma  ")).toBe("alpha beta gamma");

    const exact160 = "a".repeat(160);
    expect(truncatePreview(`  ${exact160}   \n\t`)).toBe(exact160);
    expect(truncatePreview(`${exact160}   x`)).toBe(`${exact160}... [truncated]`);

    const almost160 = "a".repeat(159);
    expect(truncatePreview(`${almost160}   x`)).toBe(`${almost160} ... [truncated]`);
    expect(truncatePreview(`${almost160}   `)).toBe(almost160);
    expect(truncatePreview(`${almost160}\ud800z`)).toBe(`${almost160}\ud800... [truncated]`);

    const segments = ["  Bash  ", ": ", "\n  hello\t\tworld  "];
    expect(truncatePreviewSegments(segments)).toBe(truncatePreview(segments.join("")));
    const userBlocks = ["   ", "first\nline", "", "second\tline"];
    expect(truncatePreviewSegments(userBlocks, true)).toBe(
      truncatePreview(userBlocks.filter(Boolean).join("\n")),
    );
  });
});
