/**
 * Design tokens for the mobile app, in one place so every screen looks the same. The colours are
 * the web's (`apps/web/src/styles/tokens.css`); `__tests__/theme.test.tsx` compares them and checks
 * their contrast in both themes.
 *
 * Screens never hold a colour of their own: styles come from `themed`, single colours from
 * `useColors`, so everything changes at once with the theme.
 */
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";
import { Appearance } from "react-native";

const light = {
  primary: "#16704c",
  primaryText: "#ffffff",
  background: "#f4f6f5",
  surface: "#ffffff",
  text: "#13201b",
  muted: "#52625b",
  /** Lines that only divide; an input or a choice needs `borderStrong` to be seen. */
  border: "#dce3df",
  borderStrong: "#78897f",
  danger: "#b42318",
  dangerSurface: "#fdecea",
  good: "#14532d",
  goodSurface: "#dcfce7",
  warn: "#78350f",
  warnSurface: "#fef3c7",
  coachBubble: "#e2f2ea",
  youBubble: "#16704c",
  chartWarm: "#c2410c",
};

export type Colors = Readonly<typeof light>;

const dark: Colors = {
  primary: "#4fc893",
  primaryText: "#052417",
  background: "#0c1311",
  surface: "#141d1a",
  text: "#e6eeea",
  muted: "#9bada5",
  border: "#27342f",
  borderStrong: "#5d6f67",
  danger: "#ff8f85",
  dangerSurface: "#3a1714",
  good: "#8fe0b0",
  goodSurface: "#11301f",
  warn: "#f5c86b",
  warnSurface: "#33270b",
  coachBubble: "#163328",
  youBubble: "#4fc893",
  chartWarm: "#fb923c",
};

export const palettes = { light, dark } as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { sm: 8, md: 12, pill: 999 } as const;

export const font = { small: 13, body: 16, title: 22, heading: 28 } as const;

/** Minimum touch target recommended by Apple and Google. */
export const TOUCH_TARGET = 44;

/** "system" follows the phone; the others are a saved choice. */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_KEY = "buddy-theme";

/** No secret, but the secure store is the only storage here that can be read synchronously, and
 * so before the first screen is drawn: the other theme never flashes at the start. */
const STORE: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

function savedTheme(): Theme {
  try {
    const value = SecureStore.getItem(THEME_KEY, STORE);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Not readable: follow the phone.
  }
  return "system";
}

/** Tells the system too: the keyboard, questions, menus and the status bar follow the choice. */
function tellSystem(theme: Theme): void {
  Appearance.setColorScheme(theme === "system" ? "auto" : theme);
}

let choice = savedTheme();
if (choice !== "system") tellSystem(choice);

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const system = Appearance.addChangeListener(listener);
  return () => {
    listeners.delete(listener);
    system.remove();
  };
}

let writes: Promise<unknown> = Promise.resolve();

/** Applies the choice at once and remembers it on this phone. */
export function setTheme(theme: Theme): void {
  choice = theme;
  tellSystem(theme);
  listeners.forEach((listener) => listener());
  // One after the other: of two quick taps the later one is kept.
  writes = writes
    .then(() =>
      theme === "system"
        ? SecureStore.deleteItemAsync(THEME_KEY, STORE)
        : SecureStore.setItemAsync(THEME_KEY, theme, STORE),
    )
    .catch(() => undefined); // still applies until restart
}

/** The choice in Settings. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => choice);
}

function currentScheme(): keyof typeof palettes {
  if (choice !== "system") return choice;
  return Appearance.getColorScheme() === "dark" ? "dark" : "light";
}

/** The theme on screen, with "system" resolved. */
export function useScheme(): keyof typeof palettes {
  return useSyncExternalStore(subscribe, currentScheme);
}

export function useColors(): Colors {
  return palettes[useScheme()];
}

/** A hook with a component's styles in the theme on screen; each theme's are made once. */
export function themed<T>(make: (colors: Colors) => T): () => T {
  const made: { light?: T; dark?: T } = {};
  return () => {
    const scheme = useScheme();
    return (made[scheme] ??= make(palettes[scheme]));
  };
}
