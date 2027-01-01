import { ApiError, newMessageId, type ChatReply, type RedFlag } from "@buddy/api-client";
import { daySeparator, flagNumbers, newestOnly, withStoredTurns, type ChatTurn } from "@buddy/shared";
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
import { pausedText, RedFlagBar } from "./RedFlagBar";

const PAGE = 20;
/** Closer to the end than this counts as reading the newest message. */
const NEAR_END_PX = 80;

type Turn = ChatTurn<ChatReply["agent"]>;

export function CoachPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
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
  /** A refused message that could not go back in the box, because another was typed meanwhile. */
  const held = useRef<Turn | null>(null);
  const typed = useRef(message);
  typed.current = message;
  const [clearing, setClearing] = useState(false);
  /** Set when the server refused for want of consent after the page thought it was given. */
  const [refused, setRefused] = useState(false);
  /** What a button that is gone now did, for screen readers. */
  const [done, setDone] = useState<{ text: "cleared" | "released" | ReturnType<typeof pausedText> } | null>(null);
  /** The coach's warm word after "I am safe now", until the next message. */
  const [safe, setSafe] = useState(false);
  const doneCount = useRef(0);
  // Unknown (still loading or failed): show the message box; a refusal brings the card.
  const allowed = !refused && (consents === null || findConsent(consents, "ai_coach")?.current === true);

  /** The red flag that pauses the coach, from the newest answer of the server. */
  const [flag, setFlag] = useState<RedFlag | null>(null);
  /** Call before a request; the function it returns ignores an answer older than the one shown. */
  const [flagRequest] = useState(() => newestOnly(setFlag));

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
      setTurns((shown) => withStoredTurns(shown, page.turns));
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

  const [, redraw] = useState(0);
  useEffect(() => {
    // "Today" between the messages may be yesterday by now.
    const onVisible = () => redraw((n) => n + 1);
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  /** Send a new message, or one again that got no answer (it moves to the end). */
  async function send(text: string, again?: Turn) {
    const trimmed = text.trim();
    if (!trimmed || sending.current || busy || clearing) return;
    sending.current = true;
    const id = again?.id ?? newMessageId();
    const showFlag = flagRequest();
    const turn: Turn = { id, message: trimmed, askedAt: new Date(), state: "sending", live: true };
    const settle = (changes: Partial<Turn>) =>
      setTurns((all) => all.map((other) => (other.id === id ? { ...other, ...changes } : other)));
    follow.current = true;
    setDone(null);
    setSafe(false);
    setTurns((all) => [...all.filter((other) => other.id !== id), turn]);
    if (!again) {
      setMessage("");
      typed.current = "";
    }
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
        // Ask for consent, not an error. A new message goes back in the box for after "Allow", or
        // stays where it is when something else was typed meanwhile.
        if (again) settle(again);
        else if (typed.current.trim()) {
          held.current = { ...turn, state: "failed", error }; // refused again, it is put back like this
          settle(held.current);
        } else {
          setTurns((all) => all.filter((other) => other.id !== id));
          setMessage(trimmed);
        }
        setRefused(true);
        void reload();
        return;
      }
      settle({ state: "failed", error });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  async function allow() {
    await set("ai_coach", true);
    setRefused(false);
    const refusedTurn = held.current;
    held.current = null;
    if (refusedTurn) await send(refusedTurn.message, refusedTurn);
    else if (message.trim()) await send(message); // the refused (or since edited) message
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (allowed) void send(message);
  }

  function cleared() {
    setTurns([]);
    setSafe(false);
    setDone({ text: "cleared" });
    setHasMore(false);
    setLoadError(null);
    flagRequest()(null);
    held.current = null;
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
      {barNumbers !== "allNumbers" && barNumbers !== "crisisNumbers" && <p>{s.allNumbers}</p>}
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
          <ClearConversation label={t.coach.clear} disabled={busy || loading !== null} onBusy={setClearing} onCleared={cleared} />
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
            disabled={loading !== null || clearing}
            onClick={() => void load()}
          >
            {loading === "earlier" ? t.loading : t.coach.loadEarlier}
          </button>
        )}
        {empty && !loadError && allowed && flag === null && (
          <div className="suggestions">
            {t.coach.suggestions.map((text) => (
              <button
                key={text}
                type="button"
                className="chip"
                disabled={busy || clearing}
                onClick={() => void send(text)}
              >
                {text}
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
        {allowed &&
          flag === null &&
          !safe &&
          !busy &&
          !clearing &&
          (() => {
            const lastTurn = turns[turns.length - 1];
            if (!lastTurn || lastTurn.state !== "answered" || !lastTurn.reply || lastTurn.reply.escalated) return null;
            return (
              <div className="suggestions">
                {s.coachFollowUps[lastTurn.reply.agent].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="chip"
                    disabled={busy || clearing}
                    onClick={() => void send(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            );
          })()}
      </div>
      <p role="status" className={safe ? "notice" : "visually-hidden"}>
        {safe && s.safeAgain}
        {/* A new element per release: the next pause may have the same words and is still announced. */}
        {done && (
          <span key={doneCount.current} className="visually-hidden">
            {t.coach[done.text]}
          </span>
        )}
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
            const crisis = bar.safety_category === "mental_health";
            setSafe(crisis);
            setDone(next ? { text: pausedText(next) } : crisis ? null : { text: "released" });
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
          placeholder={flag ? undefined : t.coach.placeholder}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button type="submit" disabled={busy || clearing || !allowed || !message.trim()}>
          {t.coach.send}
        </button>
      </form>
      {allowed && note}
    </main>
  );

  function exchange(turn: Turn, index: number) {
    const day = daySeparator(turn, turns[index - 1], locale, t.coach);
    return (
      <Fragment key={turn.id}>
        {day && <h2 className="chat-day">{day}</h2>}
        <Exchange turn={turn} retry={busy || clearing || !allowed ? null : () => void send(turn.message, turn)} />
      </Fragment>
    );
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
