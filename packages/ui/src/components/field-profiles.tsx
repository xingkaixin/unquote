import { For } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { FieldProfile, FieldProfileKind } from "../lib/field-profile";
import type { TableColumn } from "../lib/record-table";

interface FieldProfilesProps {
  columns: TableColumn[];
  profiles: FieldProfile[];
  onSelect: (index: number, kind: FieldProfileKind) => void;
}

const kinds: FieldProfileKind[] = [
  "missing",
  "null",
  "empty",
  "string",
  "number",
  "boolean",
  "object",
  "array",
];

export const FieldProfiles = (props: FieldProfilesProps) => {
  const { t } = useTranslation();

  return (
    <section class="space-y-2">
      <h3 class="text-sm font-semibold">{t("profile.title")}</h3>
      <p class="text-xs text-text-secondary">{t("profile.description")}</p>
      <div class="overflow-x-auto rounded-md border border-border">
        <table class="w-full border-collapse text-left text-xs tabular-nums">
          <caption class="sr-only">{t("profile.title")}</caption>
          <thead>
            <tr class="bg-surface-50 text-text-secondary">
              <th scope="col" class="border-b border-border p-2 font-semibold">
                {t("table.path")}
              </th>
              <th scope="col" class="border-b border-border p-2 font-semibold">
                {t("profile.present")}
              </th>
              <For each={kinds}>
                {(kind) => (
                  <th scope="col" class="border-b border-border p-2 font-semibold">
                    {t(`profile.${kind}`)}
                  </th>
                )}
              </For>
            </tr>
          </thead>
          <tbody>
            <For each={props.profiles}>
              {(profile, index) => (
                <tr class="hover:bg-surface-50/70">
                  <th scope="row" class="border-b border-border p-2 font-mono font-medium">
                    {props.columns[index()]?.path}
                  </th>
                  <td class="whitespace-nowrap border-b border-border p-2 font-mono">
                    {profile.present} / {profile.total}
                    {profile.total
                      ? ` (${((profile.present / profile.total) * 100).toFixed(1)}%)`
                      : ""}
                  </td>
                  <For each={kinds}>
                    {(kind) => (
                      <td class="border-b border-border p-2 font-mono">
                        <button
                          type="button"
                          class="rounded-xs bg-accent-soft px-1.5 py-0.5 text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent disabled:bg-transparent disabled:px-0 disabled:text-text-tertiary disabled:no-underline"
                          disabled={!profile.counts[kind]}
                          aria-label={`${props.columns[index()]?.path}: ${t(`profile.${kind}`)} (${profile.counts[kind]})`}
                          onClick={() => props.onSelect(index(), kind)}
                        >
                          {profile.counts[kind]}
                        </button>
                      </td>
                    )}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </section>
  );
};
