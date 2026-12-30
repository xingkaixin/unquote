import FileCodeIcon from "@phosphor-icons/core/regular/file-code.svg?solid";
import { For, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { DomEvent } from "../lib/solid-events";
import type { SourceCandidate, SourceMode } from "../lib/source-candidate";
import { detectSourceFormat } from "../lib/source-detect";
import type { SourceDetection } from "../lib/source-detect";
import { cn } from "../lib/utils";
import { Button } from "./button";

export interface SourceSampleOption {
  id: string;
  label: string;
  value: string;
  expandedPathsByRecord: readonly { recordId: string; paths: readonly string[] }[];
}

interface SourceImportPanelProps {
  initialDraft: string;
  initialFile: File | null;
  initialMode: SourceMode;
  onCommit: (candidate: SourceCandidate) => void;
  samples: readonly SourceSampleOption[];
  onSampleSelect: (sample: SourceSampleOption) => void;
  textareaClassName: string;
}

const modeOptions: readonly SourceMode[] = ["auto", "json", "jsonl", "sse"];

const transferTypes = (dataTransfer: DataTransfer) => Array.from(dataTransfer.types);

const hasFileType = (dataTransfer: DataTransfer) =>
  transferTypes(dataTransfer).some((type) => {
    const normalized = type.toLowerCase();
    return normalized === "files" || normalized.includes("file");
  });

const hasTransferFile = (dataTransfer: DataTransfer) =>
  dataTransfer.files.length > 0 ||
  Array.from(dataTransfer.items).some((item) => item.kind === "file") ||
  hasFileType(dataTransfer);

export const isPotentialFileDrag = (dataTransfer: DataTransfer) =>
  hasTransferFile(dataTransfer) || transferTypes(dataTransfer).length === 0;

export const getTransferFile = (dataTransfer: DataTransfer) => {
  for (const item of Array.from(dataTransfer.items)) {
    if (item.kind !== "file") {
      continue;
    }

    const file = item.getAsFile();
    if (file) {
      return file;
    }
  }

  return dataTransfer.files[0] ?? null;
};

const pastedFileNamePattern = /(?:^|[/\\])([^/\\]+\.(?:json|jsonl|ndjson|sse|log|txt))$/i;

const getPastedFileName = (text: string) => {
  const match = pastedFileNamePattern.exec(text);
  return match?.[1] ?? null;
};

const looksLikeJsonSource = (text: string) => {
  const trimmed = text.trimStart();
  return (
    trimmed.startsWith("{") ||
    trimmed.startsWith("[") ||
    /^data:\s*/i.test(trimmed) ||
    /^event:\s*/i.test(trimmed)
  );
};

const readClipboardFile = async (name: string) => {
  if (typeof navigator.clipboard?.read !== "function") {
    return null;
  }

  const items = await navigator.clipboard.read();
  for (const item of items) {
    for (const type of item.types) {
      const normalized = type.toLowerCase();
      if (!normalized.includes("json") && !normalized.startsWith("text/")) {
        continue;
      }

      const blob = await item.getType(type);
      const text = await blob.text();
      if (!looksLikeJsonSource(text)) {
        continue;
      }

      return new File([text], name, { type });
    }
  }

  return null;
};

const detectionHint = (
  detection: SourceDetection,
  t: ReturnType<typeof useTranslation>["t"],
): string => {
  switch (detection.kind) {
    case "empty":
      return t("input.detectWaiting");
    case "json":
      return t("input.detectJson");
    case "jsonl":
      return t(detection.precision === "exact" ? "input.detectJsonl" : "input.detectJsonlAtLeast", {
        lines: detection.lines,
      });
    case "sse":
      return t("input.detectSse");
    case "invalid":
      return t("input.detectInvalid");
  }
};

export const SourceImportPanel = (props: SourceImportPanelProps) => {
  const { t } = useTranslation();
  const [draft, setDraft] = createSignal(untrack(() => props.initialDraft));
  const [mode, setMode] = createSignal(untrack(() => props.initialMode));
  const [isDraggingFile, setIsDraggingFile] = createSignal(false);
  let dragDepth = 0;
  let fileInputEl: HTMLInputElement | undefined;
  let candidateAcquisitionGeneration = 0;
  const detection = createMemo(() => detectSourceFormat(draft()));

  onSettled(() => () => {
    candidateAcquisitionGeneration += 1;
  });

  const invalidateCandidateAcquisition = () => {
    candidateAcquisitionGeneration += 1;
  };

  const beginCandidateAcquisition = () => {
    invalidateCandidateAcquisition();
    return candidateAcquisitionGeneration;
  };

  const commitCandidate = (candidate: SourceCandidate) => {
    invalidateCandidateAcquisition();
    props.onCommit(candidate);
  };

  const resetDragState = () => {
    dragDepth = 0;
    setIsDraggingFile(false);
  };

  const commitFile = (file: File) => {
    commitCandidate({ kind: "file", file, mode: mode() });
  };

  const handleDragEnter = (event: DomEvent<HTMLDivElement, DragEvent>) => {
    if (!event.dataTransfer || !isPotentialFileDrag(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    dragDepth += 1;
    setIsDraggingFile(true);
  };

  const handleDragOver = (event: DomEvent<HTMLDivElement, DragEvent>) => {
    if (!event.dataTransfer || !isPotentialFileDrag(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  const handleDragLeave = (event: DomEvent<HTMLDivElement, DragEvent>) => {
    if (!isDraggingFile() && (!event.dataTransfer || !isPotentialFileDrag(event.dataTransfer))) {
      return;
    }

    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (event: DomEvent<HTMLDivElement, DragEvent>) => {
    if (!event.dataTransfer || !isPotentialFileDrag(event.dataTransfer)) {
      return;
    }

    event.preventDefault();
    invalidateCandidateAcquisition();
    resetDragState();
    const file = getTransferFile(event.dataTransfer);
    if (file) {
      commitFile(file);
    }
  };

  const handlePaste = (event: DomEvent<HTMLTextAreaElement, ClipboardEvent>) => {
    if (!event.clipboardData) {
      return;
    }
    const acquisitionGeneration = beginCandidateAcquisition();
    const file = getTransferFile(event.clipboardData);
    if (file) {
      event.preventDefault();
      commitFile(file);
      return;
    }

    const pastedFileName = getPastedFileName(event.clipboardData.getData("text/plain").trim());
    if (!hasFileType(event.clipboardData) && !pastedFileName) {
      return;
    }

    const currentMode = mode();
    void readClipboardFile(pastedFileName ?? "clipboard.json")
      .then((clipboardFile) => {
        if (clipboardFile && acquisitionGeneration === candidateAcquisitionGeneration) {
          commitCandidate({ kind: "file", file: clipboardFile, mode: currentMode });
        }
      })
      .catch(() => undefined);
  };

  const handleFileInputChange = (event: DomEvent<HTMLInputElement, Event>) => {
    invalidateCandidateAcquisition();
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (file) {
      commitFile(file);
    }
  };

  const commitDraft = () => {
    const currentDraft = draft();
    if (props.initialFile && currentDraft === props.initialDraft) {
      commitFile(props.initialFile);
      return;
    }

    if (currentDraft.trim()) {
      commitCandidate({ kind: "text", text: currentDraft, mode: mode() });
    }
  };

  const handleTextareaKeyDown = (event: DomEvent<HTMLTextAreaElement, KeyboardEvent>) => {
    invalidateCandidateAcquisition();
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      commitDraft();
    }
  };

  return (
    <div class="flex flex-col gap-3">
      <div
        class={cn(
          "flex flex-col overflow-hidden rounded-lg border border-dashed transition-[background-color,border-color] shadow-[var(--shadow-sm)]",
          isDraggingFile()
            ? "border-accent bg-accent-soft"
            : "border-border-medium bg-surface-100 focus-within:border-solid focus-within:border-accent",
        )}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDragEnd={resetDragState}
        onDrop={handleDrop}
      >
        <div class="flex flex-wrap items-center gap-2 border-b border-border bg-surface-50 px-3.5 py-2">
          <div
            class="inline-flex h-7 items-center gap-0.5 rounded-md border border-border bg-surface-200 p-0.5"
            role="group"
            aria-label={t("input.modeLabel")}
          >
            <For each={modeOptions}>
              {(option) => (
                <button
                  type="button"
                  aria-pressed={mode() === option ? "true" : "false"}
                  translate={option === "auto" ? undefined : "no"}
                  class={cn(
                    "inline-flex h-full items-center rounded-sm px-2.5 text-[11.5px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
                    option !== "auto" && "font-mono",
                    mode() === option
                      ? "bg-surface-100 text-text-primary shadow-[var(--shadow-sm)]"
                      : "text-text-secondary hover:text-text-primary",
                  )}
                  onClick={() => {
                    invalidateCandidateAcquisition();
                    setMode(option);
                  }}
                >
                  {t(`input.mode.${option}`)}
                </button>
              )}
            </For>
          </div>
          <span
            class={cn(
              "hidden text-[11.5px] sm:inline",
              isDraggingFile() ? "font-medium text-accent" : "text-text-tertiary",
            )}
          >
            {t(isDraggingFile() ? "input.dropRelease" : "input.dropIdle")}
          </span>
          <span class="flex-1" />
          <span class="font-mono text-[10.5px] text-text-tertiary" translate="no">
            {t("input.acceptedTypes")}
          </span>
        </div>
        <textarea
          aria-label={t("input.sourceLabel")}
          value={draft()}
          onInput={(event) => setDraft(event.currentTarget.value)}
          onChange={(event) => setDraft(event.currentTarget.value)}
          onPaste={handlePaste}
          onKeyDown={handleTextareaKeyDown}
          spellcheck={false}
          placeholder={t("input.placeholder")}
          class={cn(
            "uq-area w-full resize-none bg-surface-100 px-3.5 py-3 font-mono text-[12px] leading-5 text-text-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent",
            props.textareaClassName,
          )}
        />
        <div class="flex flex-wrap items-center gap-2.5 border-t border-border bg-surface-50 px-3.5 py-2.5">
          <Button
            type="button"
            variant="outline"
            size={null}
            class="h-8 gap-2 px-3"
            onClick={() => {
              invalidateCandidateAcquisition();
              fileInputEl?.click();
            }}
          >
            {t("input.chooseFile")}
          </Button>
          <input
            ref={(el) => {
              fileInputEl = el;
            }}
            type="file"
            data-benchmark-action="source-file-input"
            accept=".json,.jsonl,.ndjson,.sse,.log,application/json,text/event-stream,text/plain"
            class="sr-only"
            tabindex={-1}
            onChange={handleFileInputChange}
          />
          <span
            class={cn(
              "rounded-xs px-2 py-0.5 font-mono text-[11px]",
              detection().kind === "invalid"
                ? "bg-error-soft text-error"
                : detection().kind === "empty"
                  ? "text-text-tertiary"
                  : "border border-unquote-border bg-unquote-soft text-unquote",
            )}
          >
            {detectionHint(detection(), t)}
          </span>
          <span class="flex-1" />
          <Button
            type="button"
            variant="secondary"
            size={null}
            class="h-8 gap-2 px-4"
            onClick={commitDraft}
            disabled={!props.initialFile && detection().kind === "empty"}
          >
            {t("import.parse")}
          </Button>
        </div>
      </div>
      <div
        class="flex flex-wrap items-center gap-1.5"
        role="group"
        aria-label={t("samples.ariaLabel")}
      >
        <span class="mr-1 text-[11.5px] font-medium text-text-tertiary">{t("samples.label")}</span>
        <For each={props.samples}>
          {(sample) => (
            <Button
              type="button"
              variant="outline"
              size={null}
              radius="sm"
              class="h-7 gap-1.5 px-2.5 text-[11.5px] text-text-secondary hover:border-accent-border hover:bg-accent-soft hover:text-accent"
              onClick={() => {
                invalidateCandidateAcquisition();
                props.onSampleSelect(sample);
              }}
            >
              <FileCodeIcon class="size-3" />
              <span>{sample.label}</span>
            </Button>
          )}
        </For>
      </div>
      <p class="m-0 text-[11.5px] text-text-tertiary">{t("import.formatHint")}</p>
    </div>
  );
};
