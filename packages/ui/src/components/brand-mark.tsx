export interface BrandMarkProps {
  class?: string | undefined;
}

export const BrandMark = (props: BrandMarkProps) => (
  <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" class={props.class ?? "size-4 shrink-0"}>
    <rect
      x="2"
      y="2"
      width="20"
      height="20"
      rx="5"
      fill="var(--color-accent-soft)"
      stroke="var(--color-accent)"
      stroke-width="1.6"
    />
    <path
      d="M9.5 7.5C7.6 7.5 7.2 8.7 7.2 10.3C7.2 11.3 6.5 12 5.6 12C6.5 12 7.2 12.7 7.2 13.7C7.2 15.3 7.6 16.5 9.5 16.5"
      stroke="var(--color-text-primary)"
      stroke-width="1.7"
      stroke-linecap="round"
    />
    <path
      d="M14.5 7.5C16.4 7.5 16.8 8.7 16.8 10.3C16.8 11.3 17.5 12 18.4 12C17.5 12 16.8 12.7 16.8 13.7C16.8 15.3 16.4 16.5 14.5 16.5"
      stroke="var(--color-accent)"
      stroke-width="1.7"
      stroke-linecap="round"
    />
    <circle cx="12" cy="12" r="1.6" fill="var(--color-unquote)" />
  </svg>
);
