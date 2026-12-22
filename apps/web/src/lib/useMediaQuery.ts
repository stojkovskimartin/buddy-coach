import { useCallback, useSyncExternalStore } from "react";

/** Phones and small tablets: the width where styles/layout.css puts the menu at the bottom. */
export const PHONE = "(max-width: 860px)";

/** Whether a media query matches, kept up to date (false where the browser cannot tell). */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia?.(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(query).matches ?? false);
}
