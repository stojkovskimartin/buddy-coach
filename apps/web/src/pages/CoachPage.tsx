import { ApiError, newMessageId, type ChatReply, type CoachTurn, type RedFlag } from "@buddy/api-client";
import { daysBefore, formatDate, localToday } from "@buddy/shared";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { errorText, useI18n } from "../i18n";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";
import { ClearConversation } from "./ClearConversation";
import { AiConsentCard, findConsent, useConsents } from "./Consent";
import { flagNumbers, pausedText, RedFlagBar } from "./RedFlagBar";

const PAGE = 20;
/** Closer to the end than this counts as reading the newest message. */
const NEAR_END_PX = 80;

/** One exchange on the page: a stored one, or one just sent. */
interface Turn {
  /** Also the id the server stores it under, so sending it again never adds it twice. */
  id: string;
  message: string;
  language?: string;
  askedAt: Date;
  /** `unanswered`: stored, but the coach could not answer. `failed`: the request failed (`error`). */
  state: "sending" | "answered" | "unanswered" | "failed";
  reply?: { text: string; agent: ChatReply["agent"]; language?: string; escalated: boolean };
  error?: unknown;
  /** Sent on this page: its answer is announced; a stored one is not. */
  live?: boolean;
}

function stored(turn: CoachTurn): Turn {
  const { id, message, language, reply } = turn;
  return {
    id,
    message,
    language,
    askedAt: new Date(turn.asked_at),
    ...(reply ? { state: "answered", reply } : { state: "unanswered" }),
  };
}

export function CoachPage() {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState<"first" | "earlier" | null>("first");
  const [hasMore, setHasMore] = useState(false);
  /** The oldest stored exchange on the page; earlier ones are asked for from here. */
  const oldest = useRef<string | undefined>(undefined);
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const end = useRef<HTMLDivElement>(null);
  /** Whether the list follows the newest message; not while the user reads further up. */
  const follow = useRef(true);
  /** Height of the list before earlier messages are put above, to keep the place. */
  const heightBefore = useRef<number | null>(null);
  const { consents, reload, set } = useConsents();
  /** Set when the server refused for want of consent after the page thought it was given. */
  const [refused, setRefused] = useState(false);
  /** What a button that is gone now did, for screen readers. */
  const [done, setDone] = useState<{ text: "cleared" | "released" | ReturnType<typeof pausedText> } | null>(null);
  const doneCount = useRef(0);
  // Unknown (still loading or failed): show the message box; a refusal brings the card.
  const allowed = !refused && (consents === null || findConsent(consents, "ai_coach")?.current === true);

  /** The red flag that pauses the coach, from the newest answer of the server. */
  const [flag, setFlag] = useState<RedFlag | null>(null);
  const requests = useRef({ sent: 0, shown: 0 });
  /** Call before a request; the function it returns ignores an answer older than the one shown. */
  const flagRequest = useCallback(() => {
    const number = ++requests.current.sent;
    return (next: RedFlag | null) => {
      if (number < requests.current.shown) return;
      requests.current.shown = number;
      setFlag(next);
    };
  }, []);

  const load = useCallback(async () => {
    const showFlag = flagRequest();
    const before = oldest.current;
    setLoading(before ? "earlier" : "first");
    setLoadError(null);
    try {
      const page = await api.coachConversation({ limit: PAGE, ...(before ? { before } : {}) });
      oldest.current = page.turns[0]?.id ?? before;
      setHasMore(page.has_more);
      showFlag(page.flag);
      heightBefore.current = before ? (list.current?.scrollHeight ?? null) : null;
      setTurns((shown) => {
        const known = new Set(shown.map((turn) => turn.id)); // sent while the page was loading
        return [...page.turns.filter((turn) => !known.has(turn.id)).map(stored), ...shown];
      });
      if (before && !page.has_more) keepFocus(list.current); // the button goes
    } catch (error) {
      setLoadError({ error });
    } finally {
      setLoading(null);
    }
  }, [api, flagRequest]);

  useEffect(() => {
    void load();
  }, [load]);

  useLayoutEffect(() => {
    const element = list.current;
    if (!element) return;
    if (heightBefore.current !== null) {
      element.scrollTop += element.scrollHeight - heightBefore.current;
      heightBefore.current = null;
    } else if (follow.current) {
      element.scrollTop = element.scrollHeight;
    }
  }, [turns, busy, allowed, flag]);

  // The list changes its height with the window, the phone's keyboard and the consent card.
  useEffect(() => {
    const element = list.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (follow.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  /** Send a new message, or one again that got no answer (it moves to the end). */
  async function send(text: string, again?: Turn) {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    const id = again?.id ?? newMessageId();
    const showFlag = flagRequest();
    const turn: Turn = { id, message: trimmed, askedAt: new Date(), state: "sending", live: true };
    const settle = (changes: Partial<Turn>) =>
      setTurns((all) => all.map((other) => (other.id === id ? { ...other, ...changes } : other)));
    follow.current = true;
    setDone(null);
    setTurns((all) => [...all.filter((other) => other.id !== id), turn]);
    if (!again) setMessage("");
    setBusy(true);
    try {
      const reply = await api.chat(trimmed, id);
      showFlag(reply.flag);
      if (reply.degraded) settle({ state: "unanswered" });
      else
        settle({
          state: "answered",
          reply: { text: reply.reply, agent: reply.agent, language: reply.language, escalated: reply.escalated },
        });
    } catch (error) {
      if (error instanceof ApiError && error.code === "consent_required") {
        // Ask for consent, not an error. A new message goes back in the box for after "Allow".
        if (again) settle(again);
        else {
          setTurns((all) => all.filter((other) => other.id !== id));
          setMessage(trimmed);
        }
        setRefused(true);
        void reload();
        return;
      }
      settle({ state: "failed", error });
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    await set("ai_coach", true);
    setRefused(false);
    if (message.trim()) await send(message); // the refused (or since edited) message
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (allowed) void send(message);
  }

  function cleared() {
    setTurns([]);
    setDone({ text: "cleared" });
    setHasMore(false);
    setLoadError(null);
    flagRequest()(null);
    oldest.current = undefined;
    keepFocus(input.current);
  }

  const empty = turns.length === 0 && loading !== "first";
  const bar = allowed && !busy ? flag : null;
  const barKey = bar && bar.turn_id + bar.safety_category;
  // The numbers never depend on an answer of the server. The bar of a crisis has them all already.
  const barNumbers = bar && flagNumbers(bar);
  const note = (
    <div className="coach-note muted small" ref={end}>
      {/* First, so the smallest phones show them whole above the tab bar. */}
      {barNumbers !== "allNumbers" && barNumbers !== "crisisNumbers" && <p>{t.coach.allNumbers}</p>}
      <p>{t.coach.disclaimer}</p>
    </div>
  );

  // On a low screen the bar's button and the message box would start below the edge.
  useEffect(() => {
    if (barKey) end.current?.scrollIntoView?.({ block: "end" });
  }, [barKey]);

  return (
    <main className={allowed ? "card chat fill" : "card chat"}>
      <div className="chat-head">
        <h1>{t.coach.title}</h1>
        {turns.length > 0 && (
          <ClearConversation label={t.coach.clear} disabled={busy || loading !== null} onCleared={cleared} />
        )}
      </div>
      <div
        ref={list}
        className="messages"
        role="region"
        aria-label={t.coach.conversation}
        aria-busy={loading !== null}
        tabIndex={0}
        onScroll={(e) => {
          const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
          follow.current = scrollHeight - scrollTop - clientHeight < NEAR_END_PX;
        }}
      >
        {loading === "first" && <p className="muted">{t.loading}</p>}
        {loadError && (
          <div role="alert" className="error">
            <p>
              {t.coach.notLoaded} {errorText(loadError.error, locale)}
            </p>
            <button type="button" className="secondary small-button" onClick={() => void load()}>
              {t.tryAgain}
            </button>
          </div>
        )}
        {hasMore && !loadError && (
          <button
            type="button"
            className="secondary small-button earlier"
            disabled={loading !== null}
            onClick={() => void load()}
          >
            {loading === "earlier" ? t.loading : t.coach.loadEarlier}
          </button>
        )}
        {empty && !loadError && allowed && (
          <div className="suggestions">
            {t.coach.suggestions.map((s) => (
              <button key={s} type="button" className="chip" disabled={busy} onClick={() => void send(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
        {turns.map((turn, index) => !turn.live && exchange(turn, index))}
        {/* What is sent on this page always comes last, and only that is announced. */}
        <div role="log" aria-label={t.coach.newMessages} className="live-turns">
          {turns.map((turn, index) => turn.live && exchange(turn, index))}
          {busy && <p className="muted">{t.coach.thinking}</p>}
        </div>
      </div>
      <p role="status" className="visually-hidden">
        {/* A new element per release: the next pause may have the same words and is still announced. */}
        {done && <span key={doneCount.current}>{t.coach[done.text]}</span>}
      </p>
      {bar && (
        <RedFlagBar
          key={barKey}
          flag={bar}
          release={async () => {
            const showFlag = flagRequest();
            const next = await api.releaseRedFlag(bar);
            showFlag(next);
            doneCount.current += 1;
            setDone({ text: next ? pausedText(next) : "released" });
            keepFocus(input.current);
          }}
        />
      )}
      {!allowed && note /* above the long consent text, so it is seen without scrolling */}
      {!allowed && <AiConsentCard recipient={consents?.ai_recipient} onAllow={allow} />}
      <form onSubmit={submit} className="composer" aria-label={t.coach.form}>
        <input
          ref={input}
          aria-label={t.coach.message}
          maxLength={2000}
          placeholder={t.coach.placeholder}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button type="submit" disabled={busy || !allowed || !message.trim()}>
          {t.coach.send}
        </button>
      </form>
      {allowed && note}
    </main>
  );

  function exchange(turn: Turn, index: number) {
    const day = localToday(turn.askedAt);
    const previous = turns[index - 1];
    return (
      <Fragment key={turn.id}>
        {(!previous || localToday(previous.askedAt) !== day) && <h2 className="chat-day">{dayLabel(day)}</h2>}
        <Exchange turn={turn} retry={busy || !allowed ? null : () => void send(turn.message, turn)} />
      </Fragment>
    );
  }

  function dayLabel(day: string): string {
    const today = localToday();
    if (day === today) return t.coach.today;
    if (day === daysBefore(today, 1)) return t.coach.yesterday;
    return formatDate(day, locale, "long");
  }
}

const limited = (error: unknown) => error instanceof ApiError && error.code === "too_many_attempts";

/** The user's message and the coach's answer, or why there is none, with "Try again". */
function Exchange({ turn, retry }: { turn: Turn; retry: (() => void) | null }) {
  const { t, locale } = useI18n();
  const { reply } = turn;
  return (
    <>
      <div className="bubble you" data-testid="turn-you" lang={turn.language}>
        <p>{turn.message}</p>
      </div>
      {reply && (
        <div
          className={reply.escalated ? "bubble coach escalated" : "bubble coach"}
          data-testid="turn-coach"
          {...(reply.escalated && turn.live ? { role: "alert" } : {})}
        >
          {reply.escalated ? (
            <span className="flag">{t.coach.important}</span>
          ) : (
            <span className="agent">{t.coach.agents[reply.agent]}</span>
          )}
          <p lang={reply.language}>{reply.text}</p>
        </div>
      )}
      {(turn.state === "failed" || turn.state === "unanswered") && (
        <div
          className="bubble coach failed"
          data-testid="turn-unanswered"
          {...(turn.live ? { role: "alert" } : {})}
        >
          {turn.live && <span className="flag">{limited(turn.error) ? t.coach.limitReached : t.coach.unreachable}</span>}
          <p>{turn.state === "failed" ? errorText(turn.error, locale) : t.coach.unanswered}</p>
          <button type="button" className="secondary small-button" disabled={!retry} onClick={() => retry?.()}>
            {t.tryAgain}
          </button>
        </div>
      )}
    </>
  );
}
