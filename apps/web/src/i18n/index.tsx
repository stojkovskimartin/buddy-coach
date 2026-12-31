import { ApiError, NetworkError } from "@buddy/api-client";
import { REFUSAL_DE, REFUSAL_MK, SHARED_TEXT, pickLocale, type Locale, type SharedText } from "@buddy/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { MESSAGES, type Messages } from "./messages";

export type { Locale };

const LOCALE_KEY = "buddy-locale";

/** The language in use, also for code outside React (error texts). */
let current: Locale = "en";

function savedLocale(): string | null {
  try {
    return window.localStorage.getItem(LOCALE_KEY);
  } catch {
    return null;
  }
}

/** The saved choice, else the browser's languages, else English. */
export function initialLocale(): Locale {
  return pickLocale(savedLocale(), typeof navigator === "undefined" ? [] : navigator.languages ?? []);
}

interface I18n {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /** This app's texts. */
  t: Messages;
  /** Wording shared with the phone app. */
  s: SharedText;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children, locale: fixed }: { children: ReactNode; locale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => fixed ?? initialLocale());

  const setLocale = useCallback((next: Locale) => {
    try {
      window.localStorage.setItem(LOCALE_KEY, next);
    } catch {
      // Not remembered; it still applies until the page is reloaded.
    }
    setLocaleState(next);
  }, []);

  useEffect(() => {
    current = locale;
    document.documentElement.lang = locale;
  }, [locale]);
  current = locale; // also during the first render, before effects run

  const value = useMemo(
    () => ({ locale, setLocale, t: MESSAGES[locale], s: SHARED_TEXT[locale] }),
    [locale, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n needs an I18nProvider");
  return value;
}

type ErrorCode = keyof Messages["errors"];

/** Picks a text in the language shown; kept instead of the text, so a message already on screen
 * follows a language switch. */
export type TextPick = (i18n: { t: Messages; s: SharedText; locale: Locale }) => string;

function textsIn(locale: Locale) {
  return { t: MESSAGES[locale], s: SHARED_TEXT[locale], locale };
}

/** A failure with its own wording in the app's texts (e.g. "no food with this barcode"). */
export class LocalizedError extends Error {
  constructor(readonly pick: TextPick) {
    super(pick(textsIn("en")));
  }
}

/** The text of a failure, picked in the language shown. */
export function failure(error: unknown): TextPick {
  return ({ locale }) => errorText(error, locale);
}

/**
 * An error or status message for the screen: the text is picked when rendered, so it follows a
 * language switch. Set a `TextPick` (`failure(e)` for a thrown value), or null to clear it;
 * `unlessShown` keeps a message already on screen.
 */
export function useMessage(): [string | null, (pick: TextPick | null, unlessShown?: boolean) => void] {
  const { locale } = useI18n();
  const [shown, setShown] = useState<{ pick: TextPick } | null>(null);
  const set = useCallback(
    (pick: TextPick | null, unlessShown = false) =>
      setShown((current) => (unlessShown && current ? current : pick ? { pick } : null)),
    [],
  );
  return [shown ? shown.pick(textsIn(locale)) : null, set];
}

/** Server codes that mean the same to the user as one of the translated codes. */
const SAME_AS: Record<string, ErrorCode> = { invalid_request: "validation_failed" };
const REFUSALS: Record<Exclude<Locale, "en">, Readonly<Record<string, string>>> = {
  de: REFUSAL_DE,
  mk: REFUSAL_MK,
};

/**
 * The text to show for a failure. English shows the server's own message. Other languages
 * translate by the problem's reason or code and never show the English text. A limit says how long
 * to wait. A request that reached no server
 * has its own text in every language, never the browser's ("Failed to fetch").
 */
export function errorText(error: unknown, locale: Locale = current): string {
  const errors = MESSAGES[locale].errors;
  if (error instanceof LocalizedError) return error.pick(textsIn(locale));
  if (error instanceof NetworkError) return errors.network;
  if (error instanceof TypeError) return errors.unknown; // a mistake in the code: never its text
  if (error instanceof ApiError && error.code === "too_many_attempts" && error.retryAfter) {
    return MESSAGES[locale].tooManyAttempts(error.retryAfter);
  }
  if (locale === "en") return error instanceof Error ? error.message : errors.unknown;
  if (error instanceof ApiError) {
    const refusals = REFUSALS[locale];
    if (error.reason && Object.hasOwn(refusals, error.reason)) return refusals[error.reason]!;
    const code = SAME_AS[error.code] ?? error.code;
    return Object.hasOwn(errors, code) && errors[code as ErrorCode] ? errors[code as ErrorCode] : errors.unknown;
  }
  return errors.unknown;
}
