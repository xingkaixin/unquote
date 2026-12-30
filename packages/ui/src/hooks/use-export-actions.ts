import type { JsonlRecord, ParseResult } from "@unquote/core";
import { createEffect } from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import { copyBytesLimit } from "../lib/copy-limits";
import { reportDiagnostic } from "../lib/diagnostics";
import { SourceReadLimitError } from "../lib/local-file-reader";
import type { LocalFileAccess } from "../lib/local-file-source";
import type { ExportPartsBuilder } from "../lib/record-export";
import type { SourceRevision } from "../lib/source-revision";
import { useCopyToClipboard } from "./use-copy-to-clipboard";

type RecordExportModule = typeof import("../lib/record-export");

const loadRecordExport = () => import("../lib/record-export");

// Multi-record reads fit the UTF-16 main-thread parser budget; single records keep the copy limit.
const copyBatchReadBytesLimit = 256 * 1024;

export type LocalFileExportAccess = Pick<LocalFileAccess, "readRecordText" | "streamRecords"> &
  Partial<Pick<LocalFileAccess, "exportRecords">>;

interface UseExportActionsParams {
  readonly visibleRecords: JsonlRecord[];
  readonly resolveRecords: (
    records: JsonlRecord[],
    signal?: AbortSignal,
    maxBytes?: number,
  ) => Promise<JsonlRecord[]>;
  readonly sourceAccess: LocalFileExportAccess | null;
  readonly format: ParseResult["format"];
  readonly isCopyBlocked: boolean;
  readonly sourceRevision: SourceRevision;
}

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
const isAbortError = (error: unknown) =>
  typeof error === "object" && error !== null && "name" in error && error.name === "AbortError";

export const useExportActions = (params: UseExportActionsParams) => {
  const { t } = useTranslation();
  const copyText = useCopyToClipboard(() => params.sourceRevision);
  // One scope per Source Revision: replacing the source or unmounting stops an
  // export that is still resolving, serializing, or reading the previous source.
  let exportScope = new AbortController();

  createEffect(
    () => params.sourceRevision,
    () => {
      const scope = new AbortController();
      exportScope = scope;
      return () => scope.abort();
    },
  );

  /**
   * Builds the export payload without ever holding every Full Record at once.
   * With a local file the records are parsed in file order and serialized one
   * by one, so only the resulting text survives each step; the record order of
   * the output still follows `visibleRecords`.
   */
  const buildExportParts = async (
    outputFormat: "json" | "jsonl" | "array",
    createBuilder: (recordExport: RecordExportModule) => ExportPartsBuilder,
    recordExport: RecordExportModule,
    signal: AbortSignal,
  ) => {
    const visibleRecords = params.visibleRecords;
    const sourceAccess = params.sourceAccess;
    signal.throwIfAborted();
    if (!sourceAccess) {
      const records = await params.resolveRecords(visibleRecords, signal);
      signal.throwIfAborted();
      return recordExport.addRecordsToBuilder(createBuilder(recordExport), records, signal);
    }

    if (sourceAccess.exportRecords) {
      const expectedLines = visibleRecords.map((record) => record.lineNumber);
      return sourceAccess.exportRecords(
        new Set(expectedLines),
        outputFormat,
        recordExport.exportBytesLimit,
        signal,
        expectedLines,
      );
    }

    const builder = createBuilder(recordExport);
    let exportedCount = 0;
    await sourceAccess.streamRecords(
      new Set(visibleRecords.map((record) => record.lineNumber)),
      async (record) => {
        signal.throwIfAborted();
        const expectedRecord = visibleRecords[exportedCount];
        if (record.lineNumber !== expectedRecord?.lineNumber) {
          throw new TypeError(
            `Expected record line ${expectedRecord?.lineNumber ?? "none"}, received ${record.lineNumber}`,
          );
        }

        builder.addBody(builder.bodyFor(record));
        exportedCount += 1;
        if (exportedCount % recordExport.exportChunkSize === 0) {
          await recordExport.yieldToMain();
          signal.throwIfAborted();
        }
      },
      signal,
    );
    signal.throwIfAborted();
    const missingRecord = visibleRecords[exportedCount];
    if (missingRecord) {
      throw new TypeError(`Record line ${missingRecord.lineNumber} was not found`);
    }
    return builder.finish();
  };

  const exportWithBuilder = (
    outputFormat: "json" | "jsonl" | "array",
    createBuilder: (recordExport: RecordExportModule) => ExportPartsBuilder,
    extension: "json" | "jsonl",
    type: string,
  ) => {
    const { signal } = exportScope;
    let loadedRecordExport: RecordExportModule | undefined;
    const operation = (async () => {
      const recordExport = await loadRecordExport();
      loadedRecordExport = recordExport;
      signal.throwIfAborted();
      const parts = await buildExportParts(outputFormat, createBuilder, recordExport, signal);
      signal.throwIfAborted();
      recordExport.downloadBlob(parts, recordExport.createExportFilename(extension), type);
    })();
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
    void operation.catch((error: unknown) => {
      if (!isAbortError(error)) {
        reportDiagnostic("export.build", error);
        toast.error(
          t(
            loadedRecordExport && error instanceof loadedRecordExport.ExportSizeLimitError
              ? "toolbar.exportTooLarge"
              : "toolbar.exportFailed",
          ),
        );
      }
    });
    toast.promise(operation, {
      loading: t("toolbar.exporting"),
      success: t("toolbar.exportDone"),
    });
  };

  const copyRecords = (records: JsonlRecord[], outputFormat: "json" | "jsonl" | "array") =>
    copyText(async (signal) => {
      try {
        const { formatResolvedRecordsForCopy, formatStreamedRecordsForCopy } =
          await loadRecordExport();
        signal.throwIfAborted();
        const sourceAccess = params.sourceAccess;
        const canStreamLocal =
          sourceAccess !== null &&
          outputFormat !== "json" &&
          records.length > 1 &&
          records.every(
            (record, index) => index === 0 || record.lineNumber > records[index - 1]!.lineNumber,
          );
        const text = canStreamLocal
          ? await formatStreamedRecordsForCopy(
              records,
              outputFormat,
              sourceAccess.streamRecords,
              signal,
            )
          : await formatResolvedRecordsForCopy(
              records,
              outputFormat,
              (batch) =>
                params.resolveRecords(
                  batch,
                  signal,
                  batch.length > 1 ? copyBatchReadBytesLimit : copyBytesLimit,
                ),
              signal,
            );
        if (text === null) {
          toast.warning(t("toolbar.copyBlocked"));
        }
        return text;
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          return null;
        }
        if (error instanceof SourceReadLimitError) {
          toast.warning(t("toolbar.copyBlocked"));
          return null;
        }
        reportDiagnostic("copy.resolve-records", error);
        toast.error(t(error instanceof TypeError ? "copy.failed" : "input.readFailed"));
        return null;
      }
    });

  const onCopyJsonl = () => {
    if (params.isCopyBlocked) {
      toast.warning(t("toolbar.copyBlocked"));
      return;
    }
    return copyRecords(params.visibleRecords, "jsonl");
  };

  const onCopyFormattedJson = () => {
    if (params.isCopyBlocked) {
      toast.warning(t("toolbar.copyBlocked"));
      return;
    }
    return copyRecords(params.visibleRecords, params.format === "json" ? "json" : "array");
  };

  const onExportJsonl = () => {
    exportWithBuilder(
      "jsonl",
      (recordExport) => recordExport.createJsonlPartsBuilder(),
      "jsonl",
      "application/jsonl;charset=utf-8",
    );
  };

  const onExportFormattedJson = () => {
    const format = params.format;
    exportWithBuilder(
      format === "json" ? "json" : "array",
      (recordExport) => recordExport.createJsonPartsBuilder(format),
      "json",
      "application/json;charset=utf-8",
    );
  };

  const onCopyRecord = (record: JsonlRecord) => copyRecords([record], "json");

  const onCopyRawLine = (record: JsonlRecord) =>
    copyText(async (signal) => {
      const sourceAccess = params.sourceAccess;
      if (!sourceAccess) {
        if (record.status === "failed" && record.rawLineTruncated) {
          throw new TypeError("Cannot copy an incomplete raw line");
        }
        return record.status === "failed" ? record.rawLine : record.summary;
      }
      try {
        return await sourceAccess.readRecordText(record, signal);
      } catch (error) {
        if (signal.aborted || isAbortError(error)) {
          return null;
        }
        reportDiagnostic("copy.read-record", error);
        toast.error(t("input.readFailed"));
        return null;
      }
    });

  const onCopyRecordError = (candidate: JsonlRecord) =>
    copyText(async (signal) => {
      const record =
        candidate.status === "failed" && candidate.rawLineTruncated
          ? (await params.resolveRecords([candidate], signal, copyBytesLimit))[0]
          : candidate;
      if (!record || (record.status === "failed" && record.rawLineTruncated)) {
        throw new TypeError("Cannot copy incomplete error details");
      }
      const message = record.error ?? t("error.parseFailed");
      const errorMeta = record.errorMeta;
      const details = errorMeta
        ? [
            t("error.message", { message }),
            t("error.location", { line: errorMeta.line, column: errorMeta.column }),
            `${t("error.rawLine")}:\n${errorMeta.rawLine}`,
            `${t("error.context")}:\n${errorMeta.context}`,
          ].join("\n")
        : t("error.message", { message });

      return details;
    });

  return {
    copyText,
    onCopyJsonl,
    onCopyFormattedJson,
    onExportJsonl,
    onExportFormattedJson,
    onCopyRecord,
    onCopyRawLine,
    onCopyRecordError,
  };
};
