/**
 * Whether what was pressed goes away or is disabled, so that the browser drops the focus to the top
 * of the page. Not when the user has moved on to another field meanwhile (an answer took a while).
 * `closing` is what disappears with the button (e.g. its form). The page's content container counts
 * as nowhere: it has the focus after a page change or a click on nothing in particular.
 */
export function losesFocus(closing?: Element | null): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.id === "content" || active.matches(":disabled") || closing?.contains(active) === true;
}

/** Moves the focus to `target` when it would be lost otherwise; someone typing elsewhere keeps it. */
export function keepFocus(target: HTMLElement | null | undefined, closing?: Element | null): void {
  if (losesFocus(closing)) target?.focus();
}
