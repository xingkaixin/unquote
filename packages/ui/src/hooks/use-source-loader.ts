import { createSignal, onSettled, untrack } from "solid-js";
import { useTranslation } from "../i18n/context";
import { reportDiagnostic } from "../lib/diagnostics";
import { readFileHead, readFileText } from "../lib/local-file-reader";
import type { LocalFileAccess } from "../lib/local-file-source";
import {
  createImportedFileSourceRevision,
  createStreamingFileSourceRevision,
  createTextSourceRevision,
  type PublishedSourceRevision,
} from "../lib/published-source";
import type { SourceMode } from "../lib/source-candidate";
import {
  detectSourceFormat,
  detectSourceFormatInBudget,
  largeFileJsonlProbeByteBudget,
  sourceDetectionProbeByteBudget,
} from "../lib/source-detect";
import type { SourceRevision } from "../lib/source-revision";

const largeSourceStreamBytes = 1_000_000;

// Full JSON parsing keeps source and parsed representations live together.
// Reserve three quarters of the 256 MiB release heap budget for that expansion.
export const maxInMemorySourceBytes = 64 * 1024 * 1024;

const sourceDetectionFileProbeBytes = sourceDetectionProbeByteBudget + 1;

const largeFileJsonlProbeBytes = largeFileJsonlProbeByteBudget + 1;

interface ReadingSourceOperation {
  kind: "reading";
  requestId: number;
  file: File;
  progress: number | null;
}

type SourceReadOperation = { kind: "idle" } | ReadingSourceOperation;

interface SourceLoaderState {
  source: PublishedSourceRevision;
  operation: SourceReadOperation;
}

interface UseSourceLoaderParams {
  readonly initialInput: string;
  readonly initialMode?: SourceMode | undefined;
  readonly onToastRequired?: (() => Promise<void>) | undefined;
}

export const useSourceLoader = (params: UseSourceLoaderParams) => {
  const { t } = useTranslation();
  const [state, setState] = createSignal<SourceLoaderState>({
    source: createTextSourceRevision(
      0,
      untrack(() => params.initialInput),
      untrack(() => params.initialMode) ?? "auto",
    ),
    operation: { kind: "idle" },
  });
  let sourceRevision: SourceRevision = 0;
  let fileImportId = 0;
  let publishedAccess: LocalFileAccess | null = null;
  let mounted = true;
  // The request id keeps a stale result from being committed; this stops the
  // work that produced it. A superseded read has no value, so it should not
  // keep decoding a large file in the background.
  let activeRead: AbortController | null = null;
  const abortActiveRead = () => {
    activeRead?.abort();
    activeRead = null;
  };

  onSettled(() => {
    mounted = true;
    return () => {
      abortActiveRead();
      mounted = false;
      publishedAccess?.dispose();
      publishedAccess = null;
    };
  });

  const nextSourceRevision = () => {
    sourceRevision += 1;
    return sourceRevision;
  };

  const publishSource = (source: PublishedSourceRevision) => {
    const nextAccess = source.kind === "local-file" ? source.access : null;
    const previousAccess = publishedAccess;
    publishedAccess = nextAccess;
    if (previousAccess && previousAccess !== nextAccess) {
      previousAccess.dispose();
    }
    setState({ source, operation: { kind: "idle" } });
    return source.sourceRevision;
  };

  const onSourceChange = (value: string, sourceMode: SourceMode = state().source.mode) => {
    fileImportId += 1;
    abortActiveRead();
    return publishSource(createTextSourceRevision(nextSourceRevision(), value, sourceMode));
  };

  const onFileDrop = async (file: File, sourceMode: SourceMode = state().source.mode) => {
    const requestId = fileImportId + 1;
    fileImportId = requestId;
    abortActiveRead();

    const isLargeFile = file.size > largeSourceStreamBytes;
    const localFileSourcePromise =
      isLargeFile && (sourceMode === "jsonl" || sourceMode === "auto")
        ? import("../lib/local-file-source")
        : null;

    const publishStreamingFile = async (mode: "auto" | "jsonl") => {
      const { createLocalFileAccess } = await (localFileSourcePromise ??
        import("../lib/local-file-source"));
      if (fileImportId !== requestId) {
        return;
      }
      activeRead = null;
      publishSource(
        createStreamingFileSourceRevision(nextSourceRevision(), createLocalFileAccess(file), mode),
      );
    };

    const controller = new AbortController();
    activeRead = controller;
    const isCancelled = () => fileImportId !== requestId || controller.signal.aborted;
    setState((current) => ({
      source: current.source,
      operation: { kind: "reading", requestId, file, progress: 0 },
    }));

    const showFileErrorToast = async (
      messageKey: "input.fileTooLargeForMemory" | "input.readFailed",
    ) => {
      await params.onToastRequired?.();
      const { toast } = await import("solid-sonner");
      if (!mounted || fileImportId !== requestId) {
        return;
      }
      toast.error(t(messageKey));
    };

    let text: string;
    try {
      if (isLargeFile && sourceMode === "jsonl") {
        await publishStreamingFile(sourceMode);
        return;
      }

      if (isLargeFile && sourceMode === "auto") {
        const head = await readFileHead(file, sourceDetectionFileProbeBytes, controller.signal);
        if (isCancelled()) {
          return;
        }
        let detected = detectSourceFormat(head);
        if (
          detected.kind !== "jsonl" &&
          detected.kind !== "sse" &&
          head.length > 0 &&
          file.size > sourceDetectionFileProbeBytes
        ) {
          const extendedHead = await readFileHead(
            file,
            largeFileJsonlProbeBytes,
            controller.signal,
          );
          if (isCancelled()) {
            return;
          }
          detected = detectSourceFormatInBudget(extendedHead, largeFileJsonlProbeByteBudget);
        }
        if (detected.kind === "jsonl") {
          await publishStreamingFile(sourceMode);
          return;
        }
      }

      if (file.size > maxInMemorySourceBytes) {
        activeRead = null;
        setState((current) =>
          current.operation.kind === "reading" && current.operation.requestId === requestId
            ? { source: current.source, operation: { kind: "idle" } }
            : current,
        );
        await showFileErrorToast("input.fileTooLargeForMemory");
        return;
      }

      text = await readFileText(
        file,
        (nextProgress) => {
          if (fileImportId === requestId) {
            setState((current) =>
              current.operation.kind === "reading" && current.operation.requestId === requestId
                ? {
                    source: current.source,
                    operation: { ...current.operation, progress: nextProgress },
                  }
                : current,
            );
          }
        },
        controller.signal,
      );
    } catch (error) {
      // An abort is the caller's own doing, not a failure to report.
      if (isCancelled()) {
        return;
      }

      reportDiagnostic("source.read", error);
      setState((current) =>
        current.operation.kind === "reading" && current.operation.requestId === requestId
          ? { source: current.source, operation: { kind: "idle" } }
          : current,
      );
      await showFileErrorToast("input.readFailed");
      return;
    }

    if (isCancelled()) {
      return;
    }
    activeRead = null;

    publishSource(createImportedFileSourceRevision(nextSourceRevision(), file, text, sourceMode));
  };

  return {
    get source() {
      return state().source;
    },
    get operation() {
      const current = state().operation;
      return current.kind === "reading"
        ? {
            kind: current.kind,
            file: current.file,
            progress: current.progress,
          }
        : current;
    },
    onSourceChange,
    onFileDrop,
  };
};
