import { For, Show, createMemo, createSignal, onSettled, untrack } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import { useTranslation } from "../i18n/context";
import type { PublishedSourceRevision } from "../lib/published-source";
import { downloadBlob } from "../lib/record-export";
import { exportTableCsv, scanRecordTable } from "../lib/record-table";
import type { TableColumn, TableOperator, TableResult } from "../lib/record-table";
import { Button } from "./button";
import { Dialog } from "./dialog";
import { FieldProfiles } from "./field-profiles";

interface RecordTableDialogProps {
  source: PublishedSourceRevision;
  records: JsonlRecord[];
  selectedPath: string | undefined;
  onOpenRecord: (id: string) => void;
  onClose: () => void;
}

const fieldClass =
  "min-w-0 rounded-md border border-border-medium bg-surface-50 p-2 font-mono text-xs text-text-primary focus-visible:outline-2 focus-visible:outline-accent";

const operators: TableOperator[] = [
  "any",
  "equals",
  "contains",
  "greater",
  "less",
  "missing",
  "kind",
  "empty",
];

export const RecordTableDialog = (props: RecordTableDialogProps) => {
  const { t } = useTranslation();
  const [columns, setColumns] = createSignal<TableColumn[]>([
    { path: untrack(() => props.selectedPath) ?? "$", operator: "any", value: "" },
  ]);
  const [result, setResult] = createSignal<TableResult | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [progress, setProgress] = createSignal(0);
  const [error, setError] = createSignal("");
  const [page, setPage] = createSignal(0);
  let operation: AbortController | null = null;

  onSettled(() => () => {
    operation?.abort();
  });

  const invalidate = () => {
    operation?.abort();
    setBusy(false);
    setResult(null);
    setError("");
    setPage(0);
  };

  const update = (index: number, patch: Partial<TableColumn>) => {
    invalidate();
    setColumns((current) =>
      current.map((column, i) => (i === index ? { ...column, ...patch } : column)),
    );
  };

  const execute = async (work: (signal: AbortSignal) => Promise<void>) => {
    operation?.abort();
    const controller = new AbortController();
    operation = controller;
    setBusy(true);
    setError("");
    try {
      await work(controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(t(cause instanceof RangeError ? "table.limit" : "table.failed"));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const scan = (nextColumns = columns()) => {
    setResult(null);
    setProgress(0);
    setPage(0);
    return execute(async (signal) => {
      let lastProgressUpdate = 0;
      const next = await scanRecordTable(
        props.source,
        props.records,
        nextColumns,
        signal,
        (count) => {
          if (signal.aborted) return;
          const now = performance.now();
          if (now - lastProgressUpdate >= 80 || count >= props.records.length) {
            lastProgressUpdate = now;
            setProgress(count);
          }
        },
      );
      signal.throwIfAborted();
      setResult(next);
    });
  };

  const exportCsv = () =>
    execute(async (signal) => {
      const currentResult = result();
      if (!currentResult) return;
      const parts = await exportTableCsv(currentResult, signal);
      signal.throwIfAborted();
      downloadBlob(parts, "unquote-table.csv", "text/csv;charset=utf-8");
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
            <div class="flex items-center justify-between border-b border-border p-4">
              <Dialog.Title class="text-sm font-semibold">{t("table.title")}</Dialog.Title>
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
                {t("table.description")}
              </Dialog.Description>
              <div class="space-y-2">
                <For each={columns()} keyed={false}>
                  {(column, index) => (
                    <fieldset class="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                      <legend class="sr-only">{t("table.column", { count: index + 1 })}</legend>
                      <label for={`table-path-${index}`} class="grid gap-1 text-xs">
                        {t("table.path")}
                        <input
                          id={`table-path-${index}`}
                          class={fieldClass}
                          value={column().path}
                          onInput={(event) => update(index, { path: event.currentTarget.value })}
                          onChange={(event) => update(index, { path: event.currentTarget.value })}
                        />
                      </label>
                      <label for={`table-op-${index}`} class="grid gap-1 text-xs">
                        {t("table.condition")}
                        <select
                          id={`table-op-${index}`}
                          class={fieldClass}
                          value={column().operator}
                          onChange={(event) =>
                            // SAFETY: This select only emits values from the TableOperator options rendered immediately below.
                            update(index, { operator: event.currentTarget.value as TableOperator })
                          }
                        >
                          <For each={operators}>
                            {(op) => <option value={op}>{t(`table.${op}`)}</option>}
                          </For>
                        </select>
                      </label>
                      <label for={`table-value-${index}`} class="grid gap-1 text-xs">
                        {t("table.value")}
                        <input
                          id={`table-value-${index}`}
                          class={fieldClass}
                          disabled={
                            column().operator === "any" ||
                            column().operator === "missing" ||
                            column().operator === "empty"
                          }
                          value={column().value}
                          onInput={(event) => update(index, { value: event.currentTarget.value })}
                          onChange={(event) => update(index, { value: event.currentTarget.value })}
                        />
                      </label>
                      <Button
                        variant="outline"
                        size="sm"
                        class="self-end"
                        disabled={columns().length === 1}
                        onClick={() => {
                          invalidate();
                          setColumns((current) => current.filter((_, i) => i !== index));
                        }}
                      >
                        {t("table.remove")}
                      </Button>
                    </fieldset>
                  )}
                </For>
              </div>
              <div class="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={columns().length >= 12}
                  onClick={() => {
                    invalidate();
                    setColumns((current) => [...current, { path: "", operator: "any", value: "" }]);
                  }}
                >
                  {t("table.add")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy() || !props.records.length}
                  onClick={() => void scan()}
                >
                  {t("table.scan")}
                </Button>
                <Show when={busy()}>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      operation?.abort();
                      setBusy(false);
                    }}
                  >
                    {t("table.cancel")}
                  </Button>
                </Show>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy() || !result()}
                  onClick={() => void exportCsv()}
                >
                  {t("table.export")}
                </Button>
              </div>
              <Show when={busy()}>
                <p role="status" class="text-xs">
                  {t("table.progress", { count: progress(), total: props.records.length })}
                </p>
              </Show>
              <Show when={error()}>
                {(err) => (
                  <p role="alert" class="text-xs text-error">
                    {err()}
                  </p>
                )}
              </Show>
              <Show when={result()}>
                {(tableResult) => {
                  const pagedRows = createMemo(() =>
                    tableResult().rows.slice(page() * 50, page() * 50 + 50),
                  );

                  return (
                    <section class="space-y-3">
                      <p role="status" class="text-xs">
                        {t("table.summary", {
                          count: tableResult().rows.length,
                          total: tableResult().scanned,
                          failed: tableResult().failed,
                        })}
                      </p>
                      <FieldProfiles
                        columns={tableResult().columns}
                        profiles={tableResult().profiles}
                        onSelect={(index, kind) => {
                          const nextColumns = tableResult().columns.map(
                            (column, i): TableColumn => ({
                              ...column,
                              operator:
                                i !== index
                                  ? "any"
                                  : kind === "missing"
                                    ? "missing"
                                    : kind === "empty"
                                      ? "empty"
                                      : "kind",
                              value: i === index ? kind : "",
                            }),
                          );
                          setColumns(nextColumns);
                          void scan(nextColumns);
                        }}
                      />
                      <p class="text-xs text-text-tertiary">{t("table.csvHint")}</p>
                      <div class="overflow-x-auto rounded-md border border-border">
                        <table class="w-full border-collapse text-left font-mono text-xs tabular-nums">
                          <caption class="sr-only">{t("table.title")}</caption>
                          <thead>
                            <tr class="bg-surface-50 text-text-secondary">
                              <th scope="col" class="border-b border-border p-2 font-semibold">
                                {t("table.line")}
                              </th>
                              <For each={tableResult().columns}>
                                {(column) => (
                                  <th scope="col" class="border-b border-border p-2 font-semibold">
                                    {column.path}
                                  </th>
                                )}
                              </For>
                            </tr>
                          </thead>
                          <tbody>
                            <For each={pagedRows()}>
                              {(row) => (
                                <tr class="hover:bg-surface-50">
                                  <th scope="row" class="border-b border-border p-2">
                                    <button
                                      type="button"
                                      class="rounded-xs bg-accent-soft px-1.5 py-0.5 font-semibold text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent"
                                      onClick={() => {
                                        props.onOpenRecord(row.recordId);
                                        props.onClose();
                                      }}
                                    >
                                      {row.lineNumber}
                                    </button>
                                  </th>
                                  <For each={row.cells}>
                                    {(cell) => (
                                      <td class="max-w-80 border-b border-border p-2 align-top">
                                        <span class="block whitespace-pre-wrap break-all">
                                          {cell.kind === "missing"
                                            ? t("table.missing")
                                            : cell.text.length > 250
                                              ? cell.text.slice(0, 250) + "…"
                                              : cell.text}
                                        </span>
                                      </td>
                                    )}
                                  </For>
                                </tr>
                              )}
                            </For>
                          </tbody>
                        </table>
                      </div>
                      <Show when={tableResult().rows.length > 50}>
                        <div class="flex items-center gap-3 text-xs">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={page() === 0}
                            onClick={() => setPage((current) => current - 1)}
                          >
                            {t("table.previous")}
                          </Button>
                          <span>
                            {page() + 1} / {Math.ceil(tableResult().rows.length / 50)}
                          </span>
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={(page() + 1) * 50 >= tableResult().rows.length}
                            onClick={() => setPage((current) => current + 1)}
                          >
                            {t("table.next")}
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
