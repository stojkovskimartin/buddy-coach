import { ApiError, newMessageId, type ChatReply, type RedFlag } from "@buddy/api-client";
import { daySeparator, flagNumbers, hidesFoodNumbers, newestOnly, withStoredTurns, type ChatTurn } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ConsentCard } from "../components/ConsentCard";
import { pausedText, RedFlagBar } from "../components/RedFlagBar";
import { Button, ErrorBanner, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";
import { announce, useAnnounced, useMoveFocus } from "../lib/a11y";
import { useClearConversation } from "../lib/clearConversation";
import { useForeground, useKeyboardOpen } from "../lib/phone";
import { recipientLabel, useConsents } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed, useColors } from "../theme";

type Turn = ChatTurn<ChatReply["agent"]>;

/** Stored exchanges loaded at a time. */
const PAGE = 30;
/** Closer to the end than this counts as reading the newest message. */
const NEAR_END = 80;

function aiRecipient(value: string | undefined, t: Messages): string {
  return value === undefined ? t.coach.recipientUnknown : recipientLabel(value, t);
}

/** Same limit as the API. */
const MAX_MESSAGE_LENGTH = 2000;

/** The conversation with the coach, like the web's: the stored one page by page, day by day, what
 * is sent now, "Try again" under the same id for a message without an answer, and deleting it all. */
export function CoachScreen({
  onHideNumbers,
}: {
  /** A red flag is in force that makes the app hide food numbers. */
  onHideNumbers?: () => void;
} = {}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // A ref, not state: two quick taps must not send twice before the re-render.
  const sending = useRef(false);
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<Turn>>(null);
  const title = useRef<ComponentRef<typeof Text>>(null);
  const focusLater = useMoveFocus();
  /** Whether the list follows the newest message; not while the user reads further up. */
  const follow = useRef(true);
  const [loading, setLoading] = useState<"first" | "earlier" | null>("first");
  const [hasMore, setHasMore] = useState(false);
  /** The oldest stored exchange on the screen; earlier ones are asked for from here. */
  const oldest = useRef<string | undefined>(undefined);
  const { consents, reload: loadConsents, set } = useConsents();
  /** Set when the server refused for want of consent. */
  const [refused, setRefused] = useState(false);
  const [allowError, setAllowError] = useState<string | null>(null);
  /** A refused message that could not go back in the box, because another was typed meanwhile. */
  const held = useRef<Turn | null>(null);
  const typed = useRef(message);
  typed.current = message;
  /** The stored conversation could not be loaded; sending still works. */
  const [loadError, setLoadError] = useState<{ error: unknown } | null>(null);

  /** The red flag that pauses the coach. */
  const [flag, setFlag] = useState<RedFlag | null>(null);
  /** Call before a request; the function it returns ignores an answer older than the one shown. */
  const [flagRequest] = useState(() => newestOnly(setFlag));
  const hidesNumbers = hidesFoodNumbers(flag);
  useEffect(() => {
    if (hidesNumbers) onHideNumbers?.();
  }, [hidesNumbers, onHideNumbers]);
  /** The coach's warm word after "I am safe now", until the next message. */
  const [safe, setSafe] = useState(false);

  const load = useCallback(async () => {
    const showFlag = flagRequest();
    const before = oldest.current;
    if (before) follow.current = false; // what is loaded above does not move what is being read
    setLoading(before ? "earlier" : "first");
    setLoadError(null);
    try {
      const page = await api.coachConversation({ limit: PAGE, ...(before ? { before } : {}) });
      oldest.current = page.turns[0]?.id ?? before;
      setHasMore(page.has_more);
      showFlag(page.flag);
      setTurns((shown) => withStoredTurns(shown, page.turns));
      if (before && !page.has_more) focusLater(() => title.current); // the button goes
    } catch (error) {
      setLoadError({ error });
    } finally {
      setLoading(null);
    }
  }, [api, flagRequest, focusLater]);

  useEffect(() => {
    void load();
  }, [load]);

  const [, redraw] = useState(0);
  useForeground(() => redraw((n) => n + 1)); // "Today" between the messages may be yesterday by now

  const loadErrorText = loadError ? `${t.coach.notLoaded} ${errorMessage(loadError.error, locale)}` : null;
  const clear = useClearConversation(() => {
    setTurns([]);
    setSafe(false);
    setHasMore(false);
    setLoadError(null);
    flagRequest()(null);
    held.current = null;
    oldest.current = undefined;
    follow.current = true;
    focusLater(() => title.current);
  });
  useAnnounced(clear.error);

  // Unknown (still loading or failed): show the message box; a refusal brings the card.
  const allowed =
    !refused &&
    (consents === null || consents.consents.some((c) => c.purpose === "ai_coach" && c.current));

  async function allow() {
    setAllowError(null);
    try {
      await set("ai_coach", true);
      setRefused(false);
    } catch (e) {
      setAllowError(errorMessage(e));
      return;
    }
    const refusedTurn = held.current;
    held.current = null;
    if (refusedTurn) await send(refusedTurn.message, refusedTurn);
    else if (message.trim()) await send(message); // the refused (or since edited) message
  }

  /** Send a new message, or one again that got no answer (it moves to the end). */
  async function send(text: string, again?: Turn) {
    const trimmed = text.trim();
    if (!trimmed || sending.current || clear.busy) return;
    sending.current = true;
    const id = again?.id ?? newMessageId();
    const showFlag = flagRequest();
    const turn: Turn = { id, message: trimmed, askedAt: new Date(), state: "sending", live: true };
    const settle = (changes: Partial<Turn>) =>
      setTurns((all) => all.map((other) => (other.id === id ? { ...other, ...changes } : other)));
    follow.current = true;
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
      // A new emergency or crisis: what each number is for has to be read in full.
      if (reply.flag && reply.flag.turn_id !== flag?.turn_id && flagNumbers(reply.flag)) Keyboard.dismiss();
      if (reply.degraded) {
        settle({ state: "unanswered" });
        announce(t.coach.unanswered);
      } else {
        settle({
          state: "answered",
          reply: { text: reply.reply, agent: reply.agent, language: reply.language, escalated: reply.escalated },
        });
        announce(reply.reply);
      }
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
        loadConsents();
        return;
      }
      settle({ state: "failed", error });
      announce(`${limited(error) ? t.coach.limitReached : t.coach.unreachable}. ${errorMessage(error)}`);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const toEnd = (animated: boolean) => {
    if (follow.current) list.current?.scrollToEnd({ animated });
  };
  // Only where the user stops scrolling counts, not where a scroll to the end passes by.
  const stopped = ({ nativeEvent: e }: NativeSyntheticEvent<NativeScrollEvent>) => {
    follow.current = e.contentSize.height - e.contentOffset.y - e.layoutMeasurement.height < NEAR_END;
  };

  /** On a small phone the keyboard leaves about 290 points: only what is needed to write stays. */
  const typing = useKeyboardOpen();
  const bar = allowed && !busy ? flag : null;
  const urgent = bar !== null && flagNumbers(bar) !== null; // an emergency or a crisis
  /** A red flag or the consent card is above the message box. */
  const panel = bar !== null || !allowed;
  /** What each number is for. On a small screen, with large text or the keyboard, it scrolls or moves
   * into the panel; the buttons to call never do. */
  const numbers = (
    <Text
      numberOfLines={typing && !panel ? 1 : undefined}
      style={[styles.numbers, urgent && styles.urgent, typing && styles.numbersTyping]}
    >
      {s.allNumbers}
    </Text>
  );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.screen}
    >
      {!typing && (
        <View style={styles.head}>
          <Text ref={title} accessibilityRole="header" style={styles.title}>
            {t.tabs.coach}
          </Text>
          {turns.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || clear.busy || loading !== null }}
              disabled={busy || clear.busy || loading !== null}
              onPress={clear.ask}
              style={styles.clear}
            >
              <Text style={styles.clearText}>{t.coach.clear}</Text>
            </Pressable>
          )}
        </View>
      )}
      {/* Always in view, also with the keyboard open and the largest text: a message that never
          reaches the server gets no reply. */}
      {!(typing && panel) && (
        <ScrollView testID="numbers" style={styles.numbersBox} keyboardShouldPersistTaps="handled">
          {numbers}
        </ScrollView>
      )}
      <CallNumbers text={s.allNumbers} />
      {clear.error && !typing && (
        <View style={styles.clearError}>
          <ErrorBanner message={clear.error} />
        </View>
      )}
      <FlatList
        ref={list}
        testID="conversation"
        style={styles.list}
        data={turns}
        keyExtractor={(turn) => turn.id}
        initialNumToRender={PAGE}
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled" // a tap beside a button closes the keyboard
        keyboardDismissMode="on-drag"
        // Earlier messages put above keep the place of the one being read.
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        onContentSizeChange={() => toEnd(true)}
        onLayout={() => toEnd(false)} // the keyboard, the consent card or a red flag's bar
        onScrollBeginDrag={() => (follow.current = false)}
        onScrollEndDrag={stopped}
        onMomentumScrollEnd={stopped}
        ListEmptyComponent={
          allowed && loading !== "first" && flag === null ? (
            <View style={styles.suggestions}>
              <Text style={styles.muted}>{t.coach.intro}</Text>
              {t.coach.suggestions.map((prompt) => (
                <Pressable
                  key={prompt}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || clear.busy }}
                  disabled={busy || clear.busy}
                  onPress={() => void send(prompt)}
                  style={styles.chip}
                >
                  <Text style={styles.chipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          ) : undefined
        }
        ListHeaderComponent={
          loading === "first" ? (
            <Text style={styles.muted}>{t.loading}</Text>
          ) : loadErrorText ? (
            <View style={styles.suggestions}>
              <Text accessibilityLiveRegion="polite" style={styles.muted}>
                {loadErrorText}
              </Text>
              <Button variant="secondary" label={t.tryAgain} onPress={() => void load()} />
            </View>
          ) : hasMore ? (
            <Button
              variant="secondary"
              label={t.coach.loadEarlier}
              busy={loading === "earlier"}
              disabled={clear.busy}
              onPress={() => void load()}
            />
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const day = daySeparator(item, turns[index - 1], locale, t.coach);
          return (
            <View style={styles.exchange}>
              {day && (
                <Text accessibilityRole="header" style={styles.day}>
                  {day}
                </Text>
              )}
              <Exchange turn={item} retry={busy || clear.busy || !allowed ? null : () => void send(item.message, item)} />
            </View>
          );
        }}
        ListFooterComponent={
          busy ? (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {t.coach.thinking}
            </Text>
          ) : safe ? (
            <InfoBanner message={s.safeAgain} />
          ) : allowed && flag === null && !clear.busy && !typing ? (
            (() => {
              const lastTurn = turns[turns.length - 1];
              if (!lastTurn || lastTurn.state !== "answered" || !lastTurn.reply || lastTurn.reply.escalated) {
                return undefined;
              }
              return (
                <View style={styles.followUps}>
                  {s.coachFollowUps[lastTurn.reply.agent].map((prompt) => (
                    <Pressable
                      key={prompt}
                      accessibilityRole="button"
                      accessibilityState={{ disabled: busy || clear.busy }}
                      disabled={busy || clear.busy}
                      onPress={() => void send(prompt)}
                      style={styles.followUpChip}
                    >
                      <Text style={styles.chipText}>{prompt}</Text>
                    </Pressable>
                  ))}
                </View>
              );
            })()
          ) : undefined
        }
      />
      {bar && (
        <ScrollView
          testID="pause"
          style={styles.half}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <RedFlagBar
            key={bar.turn_id + bar.safety_category}
            flag={bar}
            style={styles.panel}
            release={async () => {
              const showFlag = flagRequest();
              const next = await api.releaseRedFlag(bar);
              // The bar disappears or changes; on Android too nothing else would say so.
              const crisis = bar.safety_category === "mental_health";
              const paused = next ? t.coach[pausedText(next)] : crisis ? "" : t.coach.released;
              if (crisis) announce(s.safeAgain); // Android reads it where it is shown
              if (paused) AccessibilityInfo.announceForAccessibility(paused);
              setSafe(crisis);
              showFlag(next);
            }}
          />
          {typing && numbers}
        </ScrollView>
      )}
      {!allowed && (
        // Scrolls on small screens, and leaves room for the conversation, which stays readable.
        <ScrollView
          testID="pause"
          style={styles.half}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
        >
          <ConsentCard
            style={styles.panel}
            title={t.coach.consentTitle}
            text={t.coach.consentText(aiRecipient(consents?.ai_recipient, t))}
            allow={t.coach.allow}
            notNow={t.coach.notNow}
            stillOff={t.coach.stillOff}
            error={allowError}
            onAllow={() => void allow()}
          />
          {typing && numbers}
        </ScrollView>
      )}
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel={t.coach.message}
          placeholder={flag ? undefined : t.coach.placeholder}
          placeholderTextColor={colors.muted}
          maxLength={MAX_MESSAGE_LENGTH}
          multiline
          value={message}
          onChangeText={setMessage}
          style={[styles.input, typing && styles.inputTyping, panel && styles.inputLow]}
        />
        <Button
          label={t.coach.send}
          onPress={() => void send(message)}
          disabled={busy || clear.busy || !allowed || !message.trim()}
        />
      </View>
      {!typing && !panel && <Text style={styles.disclaimer}>{t.coach.disclaimer}</Text>}
    </KeyboardAvoidingView>
  );
}

/** A button for each number in the text above it. The phone itself asks or shows its dialler before
 * it calls. A device that cannot call does nothing, and neither does this: iPhones report a call
 * cancelled in their question the same way, so the buttons stay. */
function CallNumbers({ text }: { text: string }) {
  const styles = useStyles();
  const { t } = useI18n();
  return (
    <View style={styles.calls}>
      {text.match(/\d+/g)?.map((number) => (
        <Pressable
          key={number}
          accessibilityRole="button"
          accessibilityLabel={`${t.coach.call} ${number}`}
          onPress={() => void Linking.openURL(`tel:${number}`).catch(() => undefined)}
          style={styles.callButton}
        >
          <Text numberOfLines={1} adjustsFontSizeToFit style={styles.callText}>
            {number}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const limited = (error: unknown) => error instanceof ApiError && error.code === "too_many_attempts";

/** The user's message and the coach's answer, or why there is none, with "Try again". Android reads
 * what is sent now through its live region; a stored message is not announced. */
function Exchange({ turn, retry }: { turn: Turn; retry: (() => void) | null }) {
  const styles = useStyles();
  const { t, locale } = useI18n();
  const { reply } = turn;
  return (
    <>
      <View testID="turn-you" style={[styles.bubble, styles.you]}>
        <Text style={styles.youText}>{turn.message}</Text>
      </View>
      {reply && (
        <View
          testID="turn-coach"
          accessible={reply.escalated}
          accessibilityRole={reply.escalated && turn.live ? "alert" : undefined}
          accessibilityLiveRegion={!turn.live ? "none" : reply.escalated ? "assertive" : "polite"}
          style={[styles.bubble, styles.coach, reply.escalated && styles.alertBubble]}
        >
          {reply.escalated ? (
            <Text style={styles.flag}>{t.coach.important}</Text>
          ) : (
            <Text style={styles.agent}>{t.coach.agents[reply.agent]}</Text>
          )}
          <Text style={styles.coachText}>{reply.text}</Text>
        </View>
      )}
      {(turn.state === "failed" || turn.state === "unanswered") && (
        <View testID="turn-unanswered" style={[styles.bubble, styles.coach, styles.alertBubble]}>
          <View
            accessible
            accessibilityRole={turn.live ? "alert" : undefined}
            accessibilityLiveRegion={turn.live ? "assertive" : "none"}
          >
            {turn.live && <Text style={styles.flag}>{limited(turn.error) ? t.coach.limitReached : t.coach.unreachable}</Text>}
            <Text style={styles.coachText}>
              {turn.state === "failed" ? errorMessage(turn.error, locale) : t.coach.unanswered}
            </Text>
          </View>
          <Button variant="secondary" label={t.tryAgain} disabled={!retry} onPress={() => retry?.()} />
        </View>
      )}
    </>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.lg,
  },
  title: { fontSize: font.title, fontWeight: "700", color: colors.text },
  clear: { minHeight: TOUCH_TARGET, justifyContent: "center", flexShrink: 1 },
  clearText: { color: colors.primary, fontSize: font.small, fontWeight: "600", textAlign: "right" },
  clearError: { paddingHorizontal: space.lg, paddingBottom: space.sm },
  list: { flex: 1, minHeight: 56 }, // beside a red flag or the consent card, which scroll
  messages: { padding: space.lg, gap: space.sm, flexGrow: 1 },
  exchange: { gap: space.sm },
  day: { color: colors.muted, fontSize: font.small, fontWeight: "600", textAlign: "center" },
  suggestions: { gap: space.sm },
  followUps: { flexDirection: "row", flexWrap: "wrap", gap: space.xs, paddingTop: space.sm },
  followUpChip: {
    minHeight: TOUCH_TARGET,
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexShrink: 1,
  },
  chip: {
    minHeight: TOUCH_TARGET,
    justifyContent: "center",
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  chipText: { color: colors.primary, fontSize: font.small },
  bubble: { maxWidth: "85%", borderRadius: radius.md, padding: space.md, gap: space.xs },
  you: { alignSelf: "flex-end", backgroundColor: colors.youBubble },
  coach: { alignSelf: "flex-start", backgroundColor: colors.coachBubble },
  alertBubble: { backgroundColor: colors.dangerSurface, borderWidth: 1, borderColor: colors.danger },
  youText: { color: colors.primaryText, fontSize: font.body },
  coachText: { color: colors.text, fontSize: font.body },
  agent: { color: colors.primary, fontSize: font.small, fontWeight: "600" },
  flag: { color: colors.danger, fontSize: font.small, fontWeight: "700" },
  composer: {
    flexDirection: "row",
    gap: space.sm,
    padding: space.md,
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "flex-end",
  },
  input: {
    flex: 1,
    minHeight: TOUCH_TARGET,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: font.body,
    color: colors.text,
  },
  inputTyping: { maxHeight: 96 },
  inputLow: { maxHeight: 60 }, // a long draft scrolls and leaves the panel its room
  muted: { color: colors.muted, fontSize: font.small },
  // These heights and those of the numbers, the list and the input fit together from 320 x 568 on, up
  // to twice the text size, with and without the keyboard.
  half: { flexGrow: 0, flexShrink: 1, minHeight: 88, maxHeight: "50%" },
  panel: {
    padding: space.md,
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  numbersBox: { flexGrow: 0, flexShrink: 1, minHeight: 36, maxHeight: "30%" },
  numbers: { color: colors.muted, fontSize: font.small, paddingHorizontal: space.lg, paddingBottom: space.sm },
  calls: {
    flexDirection: "row",
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  callButton: {
    flex: 1, // one row: four fit on the smallest phone
    minWidth: TOUCH_TARGET,
    maxWidth: 120,
    minHeight: TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
  },
  callText: { color: colors.primary, fontSize: font.body, fontWeight: "700" },
  numbersTyping: { fontSize: font.small },
  urgent: { color: colors.text, fontSize: font.body, fontWeight: "700" },
  disclaimer: {
    color: colors.muted,
    fontSize: font.small,
    textAlign: "center",
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
    backgroundColor: colors.surface,
  },
}));
