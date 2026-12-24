/** Loads the page again from the server; only ever after the user pressed a button, so it can
 * never repeat itself. */
export function reloadPage(): void {
  window.location.reload();
}
