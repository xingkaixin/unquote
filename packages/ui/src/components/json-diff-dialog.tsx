import { For, Show, createMemo, createSignal, onSettled, untrack } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import { reportDiagnostic } from "../lib/diagnostics";
import {
  compareJsonNodes,
  diffInputBytes,
  formatDiffInput,
  parseIgnoredPaths,
} from "../lib/json-diff";
import type { JsonDifference } from "../lib/json-diff";
import type { PublishedSourceRevision } from "../lib/published-source";
import { createRecordParser } from "../lib/record-parser";
import { Button } from "./button";
import { Dialog } from "./dialog";

interface JsonDiffDialogProps {
  source: PublishedSourceRevision;
  records: JsonlRecord[];
  activeRecord: JsonlRecord | null;
  onClose: () => void;
}

const fieldClass =
  "w-full rounded-md border border-border-medium bg-surface-50 p-2 font-mono text-xs text-text-primary focus-visible:outline-2 focus-visible:outline-accent";

const slots: readonly [0, 1] = [0, 1];

const diffHeaderKeys: readonly MessageKey[] = ["diff.path", "diff.before", "diff.after"];

export const JsonDiffDialog = (props: JsonDiffDialogProps) => {
  const { t } = useTranslation();
  const initialLine = untrack(() => props.activeRecord?.lineNumber ?? 1);
  const [inputs, setInputs] = createSignal<[string, string]>(["", ""]);
  const [lines, setLines] = createSignal<[number, number]>([initialLine, initialLine]);
  const [ignored, setIgnored] = createSignal("");
  const [changes, setChanges] = createSignal<JsonDifference[] | null>(null);
  const [page, setPage] = createSignal(0);
  const [error, setError] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let operation: AbortController | null = null;
  let parser: ReturnType<typeof createRecordParser> | null = null;

  onSettled(() => () => {
    operation?.abort();
    parser?.dispose();
    parser = null;
  });

  const invalidate = () => {
    operation?.abort();
    setBusy(false);
    setChanges(null);
    setError("");
    setPage(0);
  };

  const updateInput = (index: 0 | 1, value: string) => {
    invalidate();
    setInputs((current) => (index === 0 ? [value, current[1]] : [current[0], value]));
  };

  const updateLine = (index: 0 | 1, value: number) => {
    setLines((current) => (index === 0 ? [value, current[1]] : [current[0], value]));
  };

  const updateIgnored = (value: string) => {
    invalidate();
    setIgnored(value);
  };

  const run = async (work: (signal: AbortSignal) => Promise<void>) => {
    invalidate();
    const controller = new AbortController();
    operation = controller;
    setBusy(true);
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) reportDiagnostic("diff.compare", cause);
      if (!controller.signal.aborted) {
        setError(t(cause instanceof RangeError ? "diff.limit" : "diff.failed"));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const loadFile = (index: 0 | 1, file: File) =>
    run(async (signal) => {
      if (file.size > diffInputBytes) throw new RangeError("diff-limit");
      const text = await file.text();
      signal.throwIfAborted();
      setInputs((current) => (index === 0 ? [text, current[1]] : [current[0], text]));
    });

  const loadRecord = (index: 0 | 1) =>
    run(async (signal) => {
      const targetLine = lines()[index];
      const record = props.records.find((item) => item.lineNumber === targetLine);
      if (!record) throw new Error("missing-record");
      const full =
        record.status === "preview" && props.source.kind === "local-file"
          ? (await props.source.access.resolveRecords([record], signal, diffInputBytes))[0]
          : record;
      signal.throwIfAborted();
      if (!full || full.status !== "full") throw new Error("invalid-record");
      const text = formatDiffInput(full.node);
      setInputs((current) => (index === 0 ? [text, current[1]] : [current[0], text]));
    });

  const compare = () =>
    run(async (signal) => {
      const currentInputs = inputs();
      if (
        currentInputs.some((text) => new TextEncoder().encode(text).byteLength > diffInputBytes)
      ) {
        throw new RangeError("diff-limit");
      }
      const paths = parseIgnoredPaths(ignored());
      parser ??= createRecordParser();
      const parsed = await parser.parse(
        new Map(currentInputs.map((text, index) => [index + 1, text])),
        signal,
      );
      const before = parsed.get(1);
      const after = parsed.get(2);
      if (before?.status !== "full" || after?.status !== "full") throw new Error("invalid-json");
      const result = await compareJsonNodes(before.node, after.node, paths, signal);
      signal.throwIfAborted();
      setChanges(result);
    });

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop class="uq-dialog-backdrop fixed inset-0 z-50 bg-[var(--overlay)]" />
        <Dialog.Viewport class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <Dialog.Popup class="flex max-h-full w-full max-w-[1100px] flex-col overflow-hidden rounded-xl border border-border-medium bg-surface-100 text-text-primary shadow-[var(--shadow-panel)]">
            <div class="flex items-center justify-between gap-3 border-b border-border p-4">
              <Dialog.Title class="text-sm font-semibold">{t("diff.title")}</Dialog.Title>
              <Dialog.Close
                render={(closeProps) => (
                  <Button {...closeProps} variant="outline" size="sm">
                    {t("import.back")}
                  </Button>
                )}
              />
            </div>
            <div class="space-y-4 overflow-y-auto p-4">
              <Dialog.Description class="text-xs text-text-secondary">
                {t("diff.description")}
              </Dialog.Description>
              <div class="grid gap-4 md:grid-cols-2">
                <For each={slots}>
                  {(index) => (
                    <fieldset class="min-w-0 space-y-2">
                      <legend class="mb-2 text-xs font-semibold">
                        {t(index === 0 ? "diff.before" : "diff.after")}
                      </legend>
                      <label for={`diff-input-${index}`} class="sr-only">
                        {t(index === 0 ? "diff.before" : "diff.after")}
                      </label>
                      <textarea
                        id={`diff-input-${index}`}
                        class={`${fieldClass} h-40`}
                        value={inputs()[index]}
                        spellcheck="false"
                        onInput={(event) => updateInput(index, event.currentTarget.value)}
                        onChange={(event) => updateInput(index, event.currentTarget.value)}
                      />
                      <label for={`diff-file-${index}`} class="block text-xs">
                        {t("diff.file")}
                      </label>
                      <input
                        id={`diff-file-${index}`}
                        type="file"
                        accept=".json,application/json"
                        class="w-full text-xs"
                        disabled={busy()}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          if (file) void loadFile(index, file);
                          event.currentTarget.value = "";
                        }}
                      />
                      <div class="flex items-end gap-2">
                        <label class="min-w-0 flex-1 text-xs" for={`diff-line-${index}`}>
                          {t("diff.line")}
                          <input
                            id={`diff-line-${index}`}
                            class={fieldClass}
                            type="number"
                            min={1}
                            step={1}
                            value={lines()[index]}
                            onInput={(event) =>
                              updateLine(index, Number(event.currentTarget.value))
                            }
                            onChange={(event) =>
                              updateLine(index, Number(event.currentTarget.value))
                            }
                          />
                        </label>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy() || !props.records.length}
                          onClick={() => void loadRecord(index)}
                        >
                          {t("diff.loadRecord")}
                        </Button>
                      </div>
                    </fieldset>
                  )}
                </For>
              </div>
              <label for="diff-ignore" class="block text-xs">
                {t("diff.ignore")}
              </label>
              <textarea
                id="diff-ignore"
                class={`${fieldClass} h-16`}
                placeholder="$.timestamp"
                value={ignored()}
                onInput={(event) => updateIgnored(event.currentTarget.value)}
                onChange={(event) => updateIgnored(event.currentTarget.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={busy() || inputs().some((input) => !input.trim())}
                onClick={() => void compare()}
              >
                {t(busy() ? "diff.comparing" : "diff.compare")}
              </Button>
              <Show when={error()}>
                {(err) => (
                  <p role="alert" class="text-xs text-error">
                    {err()}
                  </p>
                )}
              </Show>
              <Show when={changes()}>
                {(diffChanges) => {
                  const pagedChanges = createMemo(() =>
                    diffChanges().slice(page() * 50, page() * 50 + 50),
                  );

                  return (
                    <section class="space-y-3">
                      <p role="status" class="text-xs">
                        {diffChanges().length
                          ? t("diff.count", { count: diffChanges().length })
                          : t("diff.equal")}
                      </p>
                      <div class="overflow-x-auto">
                        <table class="w-full table-fixed border-collapse text-left text-xs">
                          <caption class="sr-only">{t("diff.title")}</caption>
                          <thead>
                            <tr class="bg-surface-50 text-text-secondary">
                              <For each={diffHeaderKeys}>
                                {(key) => (
                                  <th scope="col" class="border-b border-border p-2 font-semibold">
                                    {t(key)}
                                  </th>
                                )}
                              </For>
                            </tr>
                          </thead>
                          <tbody>
                            <For each={pagedChanges()}>
                              {(change) => (
                                <tr>
                                  <th
                                    scope="row"
                                    class="border-b border-border p-2 text-left align-top font-normal"
                                  >
                                    <code class="break-all font-mono font-medium text-text-primary">
                                      {change.path}
                                    </code>
                                    <span
                                      class={[
                                        "mt-1 inline-flex rounded-xs px-1.5 py-0.5 font-mono text-[10.5px] font-medium",
                                        change.kind === "added"
                                          ? "bg-success-soft text-success"
                                          : change.kind === "removed"
                                            ? "bg-error-soft text-error"
                                            : change.kind === "type"
                                              ? "bg-surface-200 text-code-boolean"
                                              : "bg-accent-soft text-warning",
                                      ]}
                                    >
                                      {t(`diff.${change.kind}`)}
                                    </span>
                                  </th>
                                  <For each={[change.before, change.after]}>
                                    {(value, colIndex) => (
                                      <td
                                        class={[
                                          "border-b border-border p-2 align-top font-mono",
                                          colIndex() === 0 &&
                                          (change.kind === "removed" ||
                                            change.kind === "changed" ||
                                            change.kind === "type")
                                            ? "bg-error-soft text-error"
                                            : colIndex() === 1 &&
                                                (change.kind === "added" ||
                                                  change.kind === "changed" ||
                                                  change.kind === "type")
                                              ? "bg-success-soft text-success"
                                              : "",
                                        ]}
                                      >
                                        <pre class="whitespace-pre-wrap break-all">
                                          {value.text}
                                        </pre>
                                        <Show when={value.truncated}>
                                          <span class="mt-1 block text-text-secondary">
                                            {t("diff.truncated")}
                                          </span>
                                        </Show>
                                      </td>
                                    )}
                                  </For>
                                </tr>
                              )}
                            </For>
                          </tbody>
                        </table>
                      </div>
                      <Show when={diffChanges().length > 50}>
                        <div class="flex items-center gap-3 text-xs">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page() === 0}
                            onClick={() => setPage((current) => current - 1)}
                          >
                            {t("diff.previous")}
                          </Button>
                          <span>
                            {page() + 1} / {Math.ceil(diffChanges().length / 50)}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={(page() + 1) * 50 >= diffChanges().length}
                            onClick={() => setPage((current) => current + 1)}
                          >
                            {t("diff.next")}
                          </Button>
                        </div>
                      </Show>
                    </section>
                  );
                }}
              </Show>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
