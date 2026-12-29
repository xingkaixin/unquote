import { SourceReadLimitError } from "../src/lib/local-file-reader";
import { copyBytesLimit } from "../src/lib/record-export";
import { parseInput, parsePreviewJsonlRecordLine } from "@unquote/core";
import { cleanup, renderHook } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useExportActions } from "../src/hooks/use-export-actions";
import type { LocalFileExportAccess } from "../src/hooks/use-export-actions";
import { I18nProvider } from "../src/i18n/context";

const toastMocks = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
  promise: vi.fn((promise: Promise<unknown>) => promise),
  warning: vi.fn(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- Observe user notifications and export promises without coupling hook tests to toast rendering.
vi.mock("solid-sonner", () => ({ toast: toastMocks }));

const originalClipboard = navigator.clipboard;

const validRecord = parseInput('{"ok":true}', { forcedFormat: "json" }).records[0]!;

const validRecords = [validRecord];

const failedRecord = parseInput("{bad}", { forcedFormat: "jsonl" }).records[0]!;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: originalClipboard,
  });
});

const renderActions = ({
  getFullRecords = vi.fn(async (records) => records),
  isCopyBlocked = false,
  sourceAccess = null,
}: {
  getFullRecords?: (
    records: (typeof validRecord)[],
    signal?: AbortSignal,
  ) => Promise<(typeof validRecord)[]>;
  isCopyBlocked?: boolean;
  sourceAccess?: LocalFileExportAccess | null;
} = {}) => {
  const [sourceRevision, setSourceRevision] = createSignal(0);
  const hook = renderHook(
    () =>
      useExportActions({
        visibleRecords: validRecords,
        resolveRecords: getFullRecords,
        sourceAccess,
        format: "json",
        isCopyBlocked,
        get sourceRevision() {
          return sourceRevision();
        },
      }),
    { wrapper: I18nProvider },
  );
  return {
    ...hook,
    setSourceRevision: (next: number) => {
      setSourceRevision(next);
      flush();
    },
  };
};

describe("useExportActions", () => {
  it("blocks copy when record resolution leaves a preview", async () => {
    const preview = parsePreviewJsonlRecordLine("null", 1);
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { result } = renderActions({ getFullRecords: vi.fn(async () => [preview]) });
    await result.onCopyJsonl();
    await result.onCopyFormattedJson();
    await result.onCopyRecord(preview);
    expect(writeText).not.toHaveBeenCalled();
    expect(toastMocks.error).toHaveBeenCalledTimes(3);
    expect(toastMocks.error).toHaveBeenCalledWith("Copy failed");
  });

  it("copies complete error details from a bounded failed preview", async () => {
    const line = '{"message":"' + "a".repeat(1024) + '"';
    const preview = parsePreviewJsonlRecordLine(line, 1);
    const full = parseInput(line, { forcedFormat: "jsonl" }).records;
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { result } = renderActions({ getFullRecords: vi.fn(async () => full) });
    await result.onCopyRecordError(preview);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining(line));
  });

  it("does not copy unresolved failed previews", async () => {
    const preview = parsePreviewJsonlRecordLine("x".repeat(1024), 1);
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    const { result } = renderActions();
    await result.onCopyRecord(preview);
    await result.onCopyRecordError(preview);
    await result.onCopyRawLine(preview);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("keeps action references stable while inputs are unchanged", () => {
    const { result, setSourceRevision } = renderActions();
    const actions = { ...result };

    setSourceRevision(0);

    expect(result.onCopyJsonl).toBe(actions.onCopyJsonl);
    expect(result.onCopyFormattedJson).toBe(actions.onCopyFormattedJson);
    expect(result.onExportJsonl).toBe(actions.onExportJsonl);
    expect(result.onExportFormattedJson).toBe(actions.onExportFormattedJson);
    expect(result.onCopyRecord).toBe(actions.onCopyRecord);
    expect(result.onCopyRawLine).toBe(actions.onCopyRawLine);
    expect(result.onCopyRecordError).toBe(actions.onCopyRecordError);
  });

  it("blocks both bulk copy formats before resolving records", async () => {
    const getFullRecords = vi.fn(async (records: (typeof validRecord)[]) => records);
    const { result } = renderActions({ getFullRecords, isCopyBlocked: true });

    await result.onCopyJsonl();
    await result.onCopyFormattedJson();

    expect(getFullRecords).not.toHaveBeenCalled();
    expect(toastMocks.warning).toHaveBeenCalledTimes(2);
  });

  it("reports record-resolution failures for both bulk copy formats", async () => {
    const getFullRecords =
      vi.fn<(records: (typeof validRecord)[]) => Promise<(typeof validRecord)[]>>();
    getFullRecords.mockRejectedValue(new Error("read failed"));
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { result } = renderActions({ getFullRecords });

    await result.onCopyJsonl();
    await result.onCopyFormattedJson();

    expect(toastMocks.error).toHaveBeenNthCalledWith(1, "Failed to read file");
    expect(toastMocks.error).toHaveBeenNthCalledWith(2, "Failed to read file");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies formatted JSON and reports clipboard rejection", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { result } = renderActions();

    await result.onCopyFormattedJson();

    expect(writeText).toHaveBeenCalledWith(JSON.stringify({ ok: true }, null, 2));
    expect(toastMocks.error).toHaveBeenCalledWith("Copy failed");
  });

  it("falls back to the requested record when Full Record resolution returns no records", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { result } = renderActions({ getFullRecords: vi.fn(async () => []) });

    await result.onCopyRecord(validRecord);

    expect(writeText).toHaveBeenCalledWith(JSON.stringify({ ok: true }, null, 2));
  });

  it("copies parse errors with structured diagnostics", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { result } = renderActions();

    await result.onCopyRecordError(failedRecord);

    expect(writeText.mock.calls[0]?.[0]).toContain("Line 1, column 2");
    expect(writeText.mock.calls[0]?.[0]).toContain("Raw line:");
  });

  it("copies inline record text when no local file backs the source", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { result } = renderActions();

    await result.onCopyRawLine(failedRecord);

    expect(writeText).toHaveBeenCalledWith("{bad}");
  });

  it("reads the raw line from the local file and reports a read failure", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const readRecordText = vi.fn().mockResolvedValue('{"raw":true}');
    const sourceAccess: LocalFileExportAccess = { readRecordText, streamRecords: vi.fn() };
    const { result } = renderActions({ sourceAccess });

    await result.onCopyRawLine(validRecord);
    expect(writeText).toHaveBeenCalledWith('{"raw":true}');

    readRecordText.mockRejectedValue(new Error("record read failed"));
    await result.onCopyRawLine(validRecord);
    expect(toastMocks.error).toHaveBeenLastCalledWith("Failed to read file");
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("lets the newest copy win across different copy entry points", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    let resolveSlow!: (records: (typeof validRecord)[]) => void;
    let slowSignal: AbortSignal | undefined;
    const getFullRecords = vi.fn(
      (_records: (typeof validRecord)[], signal?: AbortSignal) =>
        new Promise<(typeof validRecord)[]>((resolve) => {
          slowSignal = signal;
          resolveSlow = resolve;
        }),
    );
    const { result } = renderActions({ getFullRecords });

    const bulkCopy = result.onCopyJsonl();
    await vi.waitFor(() => expect(getFullRecords).toHaveBeenCalled());
    await result.onCopyRecordError(failedRecord);
    resolveSlow(validRecords);
    await bulkCopy;

    expect(slowSignal?.aborted).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0]?.[0]).toContain("Raw line:");
  });

  it("drops an in-flight copy once the source is replaced", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    let resolvePending!: (records: (typeof validRecord)[]) => void;
    const getFullRecords = vi.fn(
      () =>
        new Promise<(typeof validRecord)[]>((resolve) => {
          resolvePending = resolve;
        }),
    );
    const { result, setSourceRevision } = renderActions({ getFullRecords });

    const copy = result.onCopyJsonl();
    await vi.waitFor(() => expect(getFullRecords).toHaveBeenCalled());
    setSourceRevision(1);
    resolvePending(validRecords);
    await copy;

    expect(writeText).not.toHaveBeenCalled();
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("does not report a stale record-resolution failure after the source is replaced", async () => {
    let copySignal: AbortSignal | undefined;
    const getFullRecords = vi.fn(
      (_records: (typeof validRecord)[], signal?: AbortSignal) =>
        new Promise<(typeof validRecord)[]>((_resolve, reject) => {
          copySignal = signal;
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const { result, setSourceRevision } = renderActions({ getFullRecords });

    const copy = result.onCopyJsonl();
    await vi.waitFor(() => expect(getFullRecords).toHaveBeenCalled());
    setSourceRevision(1);
    await copy;

    expect(copySignal?.aborted).toBe(true);
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("does not report a stale raw-line failure after the source is replaced", async () => {
    let copySignal: AbortSignal | undefined;
    const readRecordText = vi.fn(
      (_record: typeof validRecord, signal?: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          copySignal = signal;
          signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const sourceAccess: LocalFileExportAccess = { readRecordText, streamRecords: vi.fn() };
    const { result, setSourceRevision } = renderActions({ sourceAccess });

    const copy = result.onCopyRawLine(validRecord);
    setSourceRevision(1);
    await copy;

    expect(copySignal?.aborted).toBe(true);
    expect(toastMocks.error).not.toHaveBeenCalled();
  });
});

it("passes the source budget to hydration and reports oversized reads as blocked copies", async () => {
  const getFullRecords = vi.fn().mockRejectedValue(new SourceReadLimitError());
  const { result } = renderActions({ getFullRecords });
  await result.onCopyJsonl();
  expect(getFullRecords).toHaveBeenCalledWith(
    validRecords,
    expect.any(AbortSignal),
    copyBytesLimit,
  );
  expect(toastMocks.warning).toHaveBeenCalledOnce();
  expect(toastMocks.error).not.toHaveBeenCalled();
});
