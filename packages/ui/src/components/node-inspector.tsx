import { Show, createMemo } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import { decodeNodeValue } from "../lib/decoded-value";
import type { DecodedValue, TimestampSource } from "../lib/decoded-value";
import type { SelectedNodeProjection } from "../lib/selected-node";
import { Button } from "./button";

export interface NodeInspectorProps {
  projection: SelectedNodeProjection;
  hasNestedJson: boolean;
  onCopyValue: () => void;
  onCopyPath: () => void;
  onExpandNested: () => void;
}

const codeBlockClass =
  "max-h-[300px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-surface-50 p-2.5 font-mono text-[11.5px] leading-[19px] text-text-primary";

const timestampSourceLabel: Record<TimestampSource, MessageKey> = {
  "unix-seconds": "inspector.decoded.unixSeconds",
  "unix-milliseconds": "inspector.decoded.unixMilliseconds",
  "iso-8601": "inspector.decoded.iso8601",
};

const DecodedField = (props: { label: string; value: string; class: string }) => (
  <div class="flex flex-col gap-1">
    <dt class="text-[11px] text-text-tertiary">{props.label}</dt>
    <dd class={`m-0 ${props.class}`}>{props.value}</dd>
  </div>
);

const DecodedValueView = (props: { decoded: DecodedValue }) => {
  const { t } = useTranslation();
  const title = () =>
    t(props.decoded.kind === "jwt" ? "inspector.decoded.jwt" : "inspector.decoded.timestamp");
  const jwtDecoded = createMemo(() => (props.decoded.kind === "jwt" ? props.decoded : null));
  const timestampDecoded = createMemo(() =>
    props.decoded.kind === "timestamp" ? props.decoded : null,
  );
  const timeClass = "break-all font-mono text-[11.5px] text-text-primary";

  return (
    <section aria-label={title()} class="flex flex-col gap-2 border-t border-border pt-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h3 class="uq-label m-0">{title()}</h3>
        <Show
          when={timestampDecoded()}
          fallback={
            <span class="rounded-xs bg-warning-soft px-1.5 py-0.5 font-mono text-[10.5px] text-warning">
              {t("inspector.decoded.unverified")}
            </span>
          }
        >
          {(ts) => (
            <span class="rounded-xs bg-surface-200 px-1.5 py-0.5 font-mono text-[10.5px] text-text-secondary">
              {t(timestampSourceLabel[ts().source])}
            </span>
          )}
        </Show>
      </div>
      <dl class="m-0 flex flex-col gap-2">
        <Show when={jwtDecoded()}>
          {(jwt) => (
            <>
              <DecodedField
                label={t("inspector.decoded.header")}
                value={jwt().header}
                class={codeBlockClass}
              />
              <DecodedField
                label={t("inspector.decoded.payload")}
                value={jwt().payload}
                class={codeBlockClass}
              />
            </>
          )}
        </Show>
        <Show when={timestampDecoded()}>
          {(ts) => (
            <>
              <DecodedField
                label={t("inspector.decoded.local", { zone: ts().timeZone })}
                value={ts().local}
                class={timeClass}
              />
              <DecodedField label={t("inspector.decoded.utc")} value={ts().utc} class={timeClass} />
            </>
          )}
        </Show>
      </dl>
    </section>
  );
};

export const NodeInspector = (props: NodeInspectorProps) => {
  const { t } = useTranslation();
  const selectedProjection = createMemo(() =>
    props.projection.kind === "empty" ? null : props.projection,
  );
  const valueProjection = createMemo(() =>
    props.projection.kind === "value" ? props.projection : null,
  );
  const decoded = createMemo(() => {
    const value = valueProjection();
    return value ? decodeNodeValue(value.node) : null;
  });

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
        <h2 class="m-0 text-[12px] font-semibold text-text-primary">{t("inspector.title")}</h2>
        <Show when={valueProjection()}>
          {(value) => (
            <span class="rounded-xs bg-surface-200 px-1.5 py-0.5 font-mono text-[10.5px] text-text-secondary">
              {value().node.kind}
            </span>
          )}
        </Show>
      </div>
      <div class="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-3.5 py-3">
        <Show
          when={selectedProjection()}
          fallback={<span class="text-[12px] text-text-tertiary">{t("inspector.empty")}</span>}
        >
          {(selected) => (
            <div class="flex flex-col gap-0.5">
              <span class="text-[13px] font-semibold text-text-primary">
                {selected().selection.rawKey}
              </span>
              <span class="break-all font-mono text-[11px] text-text-tertiary">
                {selected().selection.pathText}
              </span>
            </div>
          )}
        </Show>

        <Show when={selectedProjection()}>
          {(selected) => (
            <>
              <div class={codeBlockClass}>
                {valueProjection()?.text ?? null}
                {selected().kind === "loading" ? t("inspector.loading") : null}
                {selected().kind === "too-large" ? t("inspector.tooLarge") : null}
              </div>
              <Show when={valueProjection()?.truncated}>
                <span class="text-[11px] text-text-tertiary">{t("inspector.truncated")}</span>
              </Show>
              <Show when={valueProjection()?.copy.kind === "blocked"}>
                <span class="text-[11px] text-text-tertiary">{t("inspector.copyBlocked")}</span>
              </Show>
              <div class="flex gap-2">
                <Button
                  variant="outline"
                  size={null}
                  class="h-[30px] flex-1 gap-2 px-2"
                  disabled={selected().copy.kind === "blocked"}
                  onClick={() => props.onCopyValue()}
                >
                  {t("inspector.copyValue")}
                </Button>
                <Button
                  variant="outline"
                  size={null}
                  class="h-[30px] flex-1 gap-2 px-2"
                  onClick={() => props.onCopyPath()}
                >
                  {t("inspector.copyPath")}
                </Button>
              </div>
              <Show when={decoded()}>
                {(decodedValue) => <DecodedValueView decoded={decodedValue()} />}
              </Show>
            </>
          )}
        </Show>

        <Show when={props.hasNestedJson}>
          <div class="flex flex-col items-start gap-2 rounded-md border border-unquote-border bg-unquote-soft px-3 py-2.5">
            <span class="text-[12px] font-semibold text-unquote">{t("inspector.nestedTitle")}</span>
            <span class="text-[11.5px] leading-[17px] text-text-secondary">
              {t("inspector.nestedBody")}
            </span>
            <Button
              variant="secondary"
              size="xs"
              radius="sm"
              onClick={() => props.onExpandNested()}
            >
              {t("inspector.expandNested")}
            </Button>
          </div>
        </Show>
      </div>
    </div>
  );
};
