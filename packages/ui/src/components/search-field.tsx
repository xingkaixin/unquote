import CaretDownIcon from "@phosphor-icons/core/regular/caret-down.svg?solid";
import CaretUpIcon from "@phosphor-icons/core/regular/caret-up.svg?solid";
import MagnifyingGlassIcon from "@phosphor-icons/core/regular/magnifying-glass.svg?solid";
import XIcon from "@phosphor-icons/core/regular/x.svg?solid";
import { Match, Show, Switch, createEffect, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { SearchStatus } from "../lib/search-lifecycle";
import { Button } from "./button";

export interface SearchFieldProps {
  query: string;
  matchCount: number;
  currentMatchIndex: number;
  disabled: boolean;
  searchStatus?: SearchStatus | undefined;
  errorLabel?: string | null | undefined;
  regex?: boolean | undefined;
  jq?: boolean | undefined;
  caseSensitive?: boolean | undefined;
  inputRef?: ((el: HTMLInputElement | null) => void) | undefined;
  onQueryChange: (value: string) => void;
  onSubmitQuery: (value: string) => void;
  onClearQuery: () => void;
  onPrevMatch: () => void;
  onNextMatch: () => void;
}

const badgeClass =
  "shrink-0 rounded-xs border border-border bg-surface-200 px-1 py-0.5 font-mono text-[10px] leading-none text-text-secondary";

export const SearchField = (props: SearchFieldProps) => {
  const { t } = useTranslation();
  const [inputEl, setInputEl] = createSignal<HTMLInputElement | null>(null);
  let lastEmittedQuery: string | undefined;

  createEffect(
    () => props.query,
    (query) => {
      lastEmittedQuery = query;
    },
  );

  createEffect(
    () => ({ el: inputEl(), ref: props.inputRef }),
    ({ el, ref }) => {
      if (!ref) {
        return;
      }
      ref(el);
      return () => ref(null);
    },
  );

  const emitQueryChange = (value: string) => {
    if (value === props.query || value === lastEmittedQuery) {
      return;
    }
    lastEmittedQuery = value;
    props.onQueryChange(value);
  };

  const hasQuery = () => props.query.trim().length > 0;
  const hasMatches = () => hasQuery() && props.matchCount > 0;
  const showZeroMatches = () =>
    hasQuery() && !props.errorLabel && props.searchStatus === "complete" && props.matchCount === 0;

  return (
    <form
      class="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmitQuery(inputEl()?.value ?? props.query);
      }}
    >
      <MagnifyingGlassIcon class="size-3.5 shrink-0 text-text-tertiary" />
      <input
        aria-label={t("search.inputLabel")}
        data-benchmark-action="search-input"
        ref={(el) => {
          setInputEl(el);
        }}
        type="text"
        value={props.query}
        disabled={props.disabled}
        onInput={(event) => emitQueryChange(event.currentTarget.value)}
        onChange={(event) => emitQueryChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            const canStepMatches =
              hasMatches() &&
              !props.errorLabel &&
              props.searchStatus !== "pending" &&
              event.currentTarget.value === props.query;
            if (canStepMatches) {
              if (event.shiftKey) {
                props.onPrevMatch();
              } else {
                props.onNextMatch();
              }
              return;
            }
            props.onSubmitQuery(event.currentTarget.value);
          }
        }}
        placeholder={t("command.placeholder")}
        class="uq-search min-w-[6ch] flex-1 bg-transparent font-mono text-[12px] text-text-primary outline-none disabled:opacity-40"
      />
      <Show when={props.jq}>
        <span class={badgeClass} title={t("search.jq")}>
          jq
        </span>
      </Show>
      <Show when={props.regex}>
        <span class={badgeClass} title={t("search.regex")}>
          .*
        </span>
      </Show>
      <Show when={props.caseSensitive}>
        <span class={badgeClass} title={t("search.caseSensitive")}>
          Aa
        </span>
      </Show>
      <Show when={hasQuery()}>
        <button
          type="button"
          class="uq-icon-button inline-flex size-6 shrink-0 items-center justify-center rounded-xs text-text-tertiary hover:bg-surface-200 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => {
            props.onClearQuery();
            inputEl()?.focus();
          }}
          aria-label={t("search.clear")}
        >
          <XIcon class="size-3" />
        </button>
      </Show>
      <Switch>
        <Match when={hasQuery() && props.errorLabel}>
          {(errorLabel) => (
            <span
              role="status"
              class="order-last basis-full break-words font-mono text-[10.5px] text-error sm:order-none sm:basis-auto"
            >
              {errorLabel()}
            </span>
          )}
        </Match>
        <Match when={hasQuery() && props.searchStatus === "pending"}>
          <span
            role="status"
            class="order-last basis-full font-mono text-[10.5px] text-text-tertiary sm:order-none sm:basis-auto"
          >
            {t("search.searching")}
          </span>
        </Match>
        <Match when={hasMatches()}>
          <span class="shrink-0 font-mono text-[10.5px] tabular-nums text-text-tertiary">
            {`${props.currentMatchIndex + 1}/${props.matchCount}`}
          </span>
        </Match>
        <Match when={showZeroMatches()}>
          <span class="shrink-0 font-mono text-[10.5px] tabular-nums text-text-tertiary">0/0</span>
        </Match>
      </Switch>
      <div class="flex shrink-0 items-center gap-0.5">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          radius="xs"
          class="uq-icon-button"
          onClick={() => props.onPrevMatch()}
          disabled={!hasMatches()}
          aria-label={t("search.prev")}
        >
          <CaretUpIcon class="size-3" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          radius="xs"
          class="uq-icon-button"
          onClick={() => props.onNextMatch()}
          disabled={!hasMatches()}
          aria-label={t("search.next")}
        >
          <CaretDownIcon class="size-3" />
        </Button>
      </div>
    </form>
  );
};
