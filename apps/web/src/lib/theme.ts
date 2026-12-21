import { useCallback, useEffect, useState } from "react";

/** "system" follows the device; the others are a saved choice. */
export type Theme = "light" | "dark" | "system";

/** Also read by public/theme-init.js, which applies the choice before the first paint. */
export const THEME_KEY = "buddy-theme";

/** The saved choice; "system" when none is saved or storage is blocked. */
export function savedTheme(): Theme {
  try {
    const value = window.localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Storage blocked (private mode, settings): fall back to the device.
  }
  return "system";
}

/** The browser bar colours (the page background, --bg in styles/tokens.css); index.html and
 * public/theme-init.js use the same values. */
export const THEME_COLORS = { light: "#f4f6f5", dark: "#0c1311" } as const;

/** Colour the browser bar for the choice: both `theme-color` tags (one per device scheme) get
 * the chosen theme's colour, or each its own scheme's colour for "system". */
function applyThemeColor(theme: Theme): void {
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const scheme = meta.media.includes("dark") ? "dark" : "light";
    meta.content = THEME_COLORS[theme === "system" ? scheme : theme];
  }
}

/** Apply the choice to <html> and the browser bar, and remember it on this device. */
export function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  applyThemeColor(theme);
  try {
    if (theme === "system") window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Not remembered; it still applies until the page is reloaded.
  }
}

/** Every mounted switcher (the menu and the settings page), so they always show the same choice. */
const switchers = new Set<(theme: Theme) => void>();

/** The current choice and a setter that applies and saves it. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(savedTheme);
  useEffect(() => {
    switchers.add(setTheme);
    return () => {
      switchers.delete(setTheme);
    };
  }, []);
  const choose = useCallback((next: Theme) => {
    applyTheme(next);
    setTheme(next);
    switchers.forEach((update) => update(next));
  }, []);
  return [theme, choose];
}
