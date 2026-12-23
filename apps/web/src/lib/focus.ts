/**
 * Moves the focus to `target` because what was pressed goes away or is disabled: the browser would
 * drop it to the top of the page. Someone who has moved on to another field meanwhile stays there.
 * `closing` is what disappears with the button (e.g. its form).
 */
export function keepFocus(target: HTMLElement | null | undefined, closing?: Element | null): void {
  const active = document.activeElement;
  if (!active || active === document.body || active.matches(":disabled") || closing?.contains(active)) {
    target?.focus();
  }
}
