/** The conversation with the coach as both apps show it (ADR-0021). */
import { formatDate } from "./format";
import type { Locale } from "./i18n";
import { daysBefore, localToday } from "./progress";

/** One exchange on the screen: a stored one, or one just sent. */
export interface ChatTurn<Agent extends string = string> {
  /** Also the id the server stores it under, so sending it again never adds it twice. */
  id: string;
  message: string;
  language?: string;
  askedAt: Date;
  /** `unanswered`: stored, but the coach could not answer. `failed`: the request failed (`error`). */
  state: "sending" | "answered" | "unanswered" | "failed";
  reply?: { text: string; agent: Agent; language?: string; escalated: boolean };
  error?: unknown;
  /** Sent on this screen: its answer is announced; a stored one is not. */
  live?: boolean;
}

/** An exchange as the API lists it. */
interface StoredTurn<Agent extends string> {
  id: string;
  message: string;
  language: string;
  asked_at: string;
  reply?: { text: string; agent: Agent; language: string; escalated: boolean } | null;
}

function storedTurn<Agent extends string>(turn: StoredTurn<Agent>): ChatTurn<Agent> {
  const { id, message, language, reply } = turn;
  return {
    id,
    message,
    language,
    askedAt: new Date(turn.asked_at),
    ...(reply ? { state: "answered", reply } : { state: "unanswered" }),
  };
}

/** A page of stored exchanges above the ones shown; one sent while it was loading stays as it is. */
export function withStoredTurns<Agent extends string>(
  shown: readonly ChatTurn<Agent>[],
  page: readonly StoredTurn<Agent>[],
): ChatTurn<Agent>[] {
  const known = new Set(shown.map((turn) => turn.id));
  return [...page.filter((turn) => !known.has(turn.id)).map(storedTurn), ...shown];
}

/** The separator above an exchange: its day ("Today", "Yesterday" or the date) when the exchange
 * before it is of another day on this device, else null. */
export function daySeparator(
  turn: { askedAt: Date },
  previous: { askedAt: Date } | undefined,
  locale: Locale,
  names: { today: string; yesterday: string },
): string | null {
  const day = localToday(turn.askedAt);
  if (previous && localToday(previous.askedAt) === day) return null;
  const today = localToday();
  if (day === today) return names.today;
  if (day === daysBefore(today, 1)) return names.yesterday;
  return formatDate(day, locale, "long");
}

/** Whom to call, on the coach's screen at all times: a message that never reaches the server gets no
 * reply. Also in a red flag's bar when a message named an emergency and a crisis. */
export const ALL_NUMBERS =
  "In an emergency: 144 (Switzerland) or 112 (Europe). To talk at any time: 143 (Switzerland).";

/** Which numbers a red flag's bar shows: one line, also when a message named an emergency and a
 * crisis. The crisis line and the combined one hold every number, so nothing has to repeat them. */
export function flagNumbers(flag: {
  safety_category: string;
  also?: readonly string[];
}): "allNumbers" | "crisisNumbers" | "emergencyNumbers" | null {
  const inForce = [flag.safety_category, ...(flag.also ?? [])];
  const emergency = inForce.includes("emergency");
  if (inForce.includes("mental_health")) return emergency ? "allNumbers" : "crisisNumbers";
  return emergency ? "emergencyNumbers" : null;
}

/** How long a tap counts as meant for what was there before. */
const SETTLE_MS = 1000;

/** For the button that releases a red flag: it appears, or changes its meaning, right where somebody may
 * be tapping already. `early` tells a tap within a second of that (`changed`); `now` is a clock nobody
 * can set. Taps only: a keyboard or a screen reader chooses the button itself. */
export function tapGuard(now: () => number) {
  let since = now();
  return {
    changed: () => {
      since = now();
    },
    early: () => now() - since < SETTLE_MS,
  };
}

/** Whether these red flags make the app hide food and body-weight numbers. The server decides what it
 * sends; with this an app drops at once what it loaded before. */
export function hidesFoodNumbers(flag: { safety_category: string; also?: readonly string[] } | null): boolean {
  return flag !== null && [flag.safety_category, ...(flag.also ?? [])].includes("eating_disorder");
}

/** For a value that several requests bring: call it before a request, and the function it returns
 * shows the answer unless a later request was answered first. */
export function newestOnly<T>(show: (value: T) => void): () => (value: T) => void {
  let sent = 0;
  let shown = 0;
  return () => {
    const number = ++sent;
    return (value) => {
      if (number < shown) return;
      shown = number;
      show(value);
    };
  };
}
