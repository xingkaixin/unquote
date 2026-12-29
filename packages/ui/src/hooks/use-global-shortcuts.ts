import { onSettled, type Accessor } from "solid-js";

export const isTextEditingElement = (element: Element | null) =>
  element instanceof HTMLInputElement ||
  element instanceof HTMLTextAreaElement ||
  element instanceof HTMLSelectElement ||
  (element instanceof HTMLElement && element.isContentEditable);

export interface GlobalShortcut {
  matches: (event: KeyboardEvent) => boolean;
  // Return `false` to signal the shortcut isn't consuming this event (e.g. no
  // selection to copy) so the browser's default action still runs. Any other
  // return value (including void) consumes the event via preventDefault.
  handler: (event: KeyboardEvent) => boolean | void;
  // Whether the shortcut still fires while an <input>/<textarea>/<select>/
  // contenteditable element has focus. Defaults to false.
  allowInTextEditing?: boolean;
}

// A single window keydown listener dispatching to a command table, instead of
// one effect per shortcut. Callers supply an accessor so the listener reads the
// current shortcut table without tearing down and re-registering.
export const useGlobalShortcuts = (getShortcuts: Accessor<GlobalShortcut[]>): void => {
  onSettled(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      for (const shortcut of getShortcuts()) {
        if (!shortcut.matches(event)) {
          continue;
        }
        if (!shortcut.allowInTextEditing && isTextEditingElement(document.activeElement)) {
          continue;
        }

        const consumed = shortcut.handler(event);
        if (consumed !== false) {
          event.preventDefault();
        }
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });
};
