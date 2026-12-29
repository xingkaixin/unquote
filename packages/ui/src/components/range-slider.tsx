import { For } from "solid-js";
import type { DomEvent } from "../lib/solid-events";

export interface RangeSliderProps {
  value: readonly [number, number];
  min: number;
  max: number;
  step: number;
  disabled?: boolean | undefined;
  onValueChange: (value: readonly number[]) => void;
  getAriaLabel: (index: number) => string;
  getAriaValueText?: ((index: number) => string) | undefined;
}

const clamp = (value: number, lower: number, upper: number) =>
  Math.min(upper, Math.max(lower, value));

const toPercent = (value: number, min: number, max: number) => {
  const span = max - min;
  if (span > 0 && Number.isFinite(span)) {
    return clamp(((value - min) / span) * 100, 0, 100);
  }

  const halfMin = min / 2;
  const halfSpan = max / 2 - halfMin;
  if (halfSpan > 0 && Number.isFinite(halfSpan)) {
    return clamp(((value / 2 - halfMin) / halfSpan) * 100, 0, 100);
  }

  return 0;
};

const snapToStep = (raw: number, min: number, max: number, step: number) => {
  if (!(step > 0) || !Number.isFinite(step)) {
    return clamp(raw, min, max);
  }

  const offset = raw - min;
  if (!Number.isFinite(offset)) {
    return clamp(raw, min, max);
  }

  const snapped = min + Math.round(offset / step) * step;
  return clamp(snapped, min, max);
};

const thumbs: readonly [0, 1] = [0, 1];

/**
 * A dual-thumb slider for selecting a bounded range. Thumbs cannot cross, so
 * one change event only ever moves one end of the range.
 */
export const RangeSlider = (props: RangeSliderProps) => {
  let trackEl: HTMLDivElement | null = null;
  const inputEls: [HTMLInputElement | null, HTMLInputElement | null] = [null, null];
  let activeThumb: 0 | 1 | null = null;

  const commitThumbValue = (index: 0 | 1, candidate: number) => {
    const current = props.value;
    const nextValue =
      index === 0
        ? clamp(candidate, props.min, current[1])
        : clamp(candidate, current[0], props.max);
    if (index === 0) {
      props.onValueChange([nextValue, current[1]]);
    } else {
      props.onValueChange([current[0], nextValue]);
    }
  };

  const valueFromClientX = (clientX: number) => {
    const rect = trackEl?.getBoundingClientRect();
    if (!rect || rect.width <= 0) {
      return null;
    }

    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const span = props.max - props.min;
    const raw = Number.isFinite(span)
      ? props.min + ratio * span
      : props.min + ratio * (props.max / 2 - props.min / 2) * 2;
    return snapToStep(raw, props.min, props.max, props.step);
  };

  const handlePointerDown = (event: DomEvent<HTMLDivElement, PointerEvent>) => {
    if (props.disabled || event.button !== 0) {
      return;
    }

    const raw = valueFromClientX(event.clientX);
    let thumbIndex: 0 | 1;
    if (event.target === inputEls[0]) {
      thumbIndex = 0;
    } else if (event.target === inputEls[1]) {
      thumbIndex = 1;
    } else if (raw !== null) {
      const distStart = Math.abs(raw - props.value[0]);
      const distEnd = Math.abs(raw - props.value[1]);
      if (distStart === distEnd) {
        thumbIndex = raw > props.value[1] ? 1 : 0;
      } else {
        thumbIndex = distStart < distEnd ? 0 : 1;
      }
    } else {
      return;
    }

    activeThumb = thumbIndex;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    inputEls[thumbIndex]?.focus({ preventScroll: true });

    if (raw !== null && event.target !== inputEls[0] && event.target !== inputEls[1]) {
      commitThumbValue(thumbIndex, raw);
    }
  };

  const handlePointerMove = (event: DomEvent<HTMLDivElement, PointerEvent>) => {
    const thumbIndex = activeThumb;
    if (props.disabled || thumbIndex === null) {
      return;
    }

    const next = valueFromClientX(event.clientX);
    if (next !== null) {
      commitThumbValue(thumbIndex, next);
    }
  };

  const handlePointerUp = () => {
    activeThumb = null;
  };

  const handleInputValue = (index: 0 | 1, input: HTMLInputElement) => {
    if (props.disabled) {
      input.value = String(props.value[index]);
      return;
    }

    const parsed = Number(input.value);
    if (Number.isFinite(parsed)) {
      commitThumbValue(index, parsed);
    }

    // Re-sync the DOM value when clamping or parent rejection leaves the
    // controlled value unchanged, since Solid skips DOM writes on equal values.
    const controlled = String(props.value[index]);
    if (input.value !== controlled) {
      input.value = controlled;
    }
  };

  const handleInputKeyDown = (index: 0 | 1, event: DomEvent<HTMLInputElement, KeyboardEvent>) => {
    if (props.disabled) {
      return;
    }

    const current = props.value[index];
    let candidate: number;
    switch (event.key) {
      case "ArrowRight":
      case "ArrowUp":
        candidate = current + props.step;
        break;
      case "ArrowLeft":
      case "ArrowDown":
        candidate = current - props.step;
        break;
      case "PageUp":
        candidate = current + props.step * 10;
        break;
      case "PageDown":
        candidate = current - props.step * 10;
        break;
      case "Home":
        candidate = index === 0 ? props.min : props.value[0];
        break;
      case "End":
        candidate = index === 0 ? props.value[1] : props.max;
        break;
      default:
        return;
    }

    event.preventDefault();
    commitThumbValue(index, candidate);
  };

  const startPercent = () => toPercent(props.value[0], props.min, props.max);
  const endPercent = () => toPercent(props.value[1], props.min, props.max);

  return (
    <div class="w-full" data-disabled={props.disabled ? "" : undefined}>
      <div
        class="flex h-5 w-full touch-none items-center select-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <div
          ref={(el) => {
            trackEl = el;
          }}
          class="relative h-1 w-full rounded-full bg-border-medium"
        >
          <div
            class="absolute top-0 bottom-0 rounded-full bg-accent"
            style={{
              left: `${startPercent()}%`,
              width: `${Math.max(0, endPercent() - startPercent())}%`,
            }}
          />
          <For each={thumbs}>
            {(index) => (
              <div
                data-disabled={props.disabled ? "" : undefined}
                style={{ left: `${index === 0 ? startPercent() : endPercent()}%` }}
                class="absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-surface-100 bg-accent outline-none has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent data-[disabled]:opacity-40"
              >
                <input
                  ref={(node) => {
                    inputEls[index] = node;
                  }}
                  type="range"
                  min={props.min}
                  max={props.max}
                  step={props.step}
                  value={props.value[index]}
                  disabled={props.disabled}
                  aria-label={props.getAriaLabel(index)}
                  aria-valuetext={
                    props.getAriaValueText ? props.getAriaValueText(index) : undefined
                  }
                  onInput={(event) => handleInputValue(index, event.currentTarget)}
                  onChange={(event) => handleInputValue(index, event.currentTarget)}
                  onKeyDown={(event) => handleInputKeyDown(index, event)}
                  class="absolute inset-0 m-0 size-full cursor-pointer opacity-0 disabled:cursor-default"
                />
              </div>
            )}
          </For>
        </div>
      </div>
    </div>
  );
};
