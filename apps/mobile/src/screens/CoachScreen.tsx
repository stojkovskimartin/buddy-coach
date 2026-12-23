import { ApiError, newMessageId, type ChatReply, type CoachTurn, type RedFlag } from "@buddy/api-client";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ConsentCard } from "../components/ConsentCard";
import { needsDoctor, RedFlagBar } from "../components/RedFlagBar";
import { Button } from "../components/ui";
import { useI18n } from "../i18n";
import type { Messages } from "../i18n/messages";
import { recipientLabel, useConsents } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, radius, space } from "../theme";

interface Turn {
  /** The exchange's id for the message; with "-reply" or "-failed" for what follows it. */
  id: string;
  from: "you" | "coach";
  text: string;
  agent?: ChatReply["agent"];
  escalated?: boolean;
  failed?: boolean;
  degraded?: boolean;
  /** From an earlier visit: shown, not announced. */
  stored?: boolean;
}

/** Stored exchanges shown when the screen opens; the web app has the older ones too. */
const STORED_TURNS = 30;

/** The bubbles of a stored exchange: the message and, unless the coach could not answer, the reply. */
function storedTurns({ id, message, reply }: CoachTurn): Turn[] {
  const you: Turn = { id, from: "you", text: message };
  if (!reply) return [you];
  return [
    you,
    { id: `${id}-reply`, from: "coach", text: reply.text, agent: reply.agent, escalated: reply.escalated, stored: true },
  ];
}

function aiRecipient(value: string | undefined, t: Messages): string {
  return value === undefined ? t.coach.recipientUnknown : recipientLabel(value, t);
}

/** Same limit as the API. */
const MAX_MESSAGE_LENGTH = 2000;

export function CoachScreen() {
  const { api } = useSession();
  const { t } = useI18n();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // A ref, not state: two quick taps must not send twice before the re-render.
  const sending = useRef(false);
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<Turn>>(null);
  const { consents, reload: loadConsents, set } = useConsents();
  /** Set when the server refused for want of consent. */
  const [refused, setRefused] = useState(false);
  const [allowError, setAllowError] = useState<string | null>(null);
  /** The stored conversation could not be loaded; sending still works. */
  const [loadError, setLoadError] = useState<unknown>(null);

  /** The red flag that pauses the coach. */
  const [flag, setFlag] = useState<RedFlag | null>(null);
  /** The server has said more about the flag than the page that is still loading. */
  const flagKnown = useRef(false);

  useEffect(() => {
    let active = true;
    api.coachConversation({ limit: STORED_TURNS }).then(
      (page) => {
        if (!active) return;
        if (!flagKnown.current) setFlag(page.flag);
        setTurns((sent) => {
          // A message sent while the page was loading may already be on it.
          const known = new Set(sent.map((turn) => turn.id));
          return [...page.turns.filter((turn) => !known.has(turn.id)).flatMap(storedTurns), ...sent];
        });
      },
      (e: unknown) => active && setLoadError(e),
    );
    return () => {
      active = false;
    };
  }, [api]);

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
    if (message.trim()) await send(message); // the refused (or since edited) message
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending.current) return;
    sending.current = true;
    const turnId = newMessageId();
    setTurns((t) => [...t, { id: turnId, from: "you", text: trimmed }]);
    setMessage("");
    setBusy(true);
    try {
      const reply = await api.chat(trimmed, turnId);
      flagKnown.current = true;
      setFlag(reply.flag);
      setTurns((t) => [
        ...t,
        {
          id: `${turnId}-reply`,
          from: "coach",
          text: reply.reply,
          agent: reply.agent,
          escalated: reply.escalated,
          degraded: reply.degraded,
        },
      ]);
      announce(reply.reply);
    } catch (e) {
      if (e instanceof ApiError && e.code === "consent_required") {
        // Put the message back in the box for after "Allow" and ask for consent, not an error.
        setTurns((t) => t.filter((turn) => turn.id !== turnId));
        setMessage(trimmed);
        setRefused(true);
        loadConsents();
        return;
      }
      announce(errorMessage(e));
      setTurns((t) => [
        ...t,
        { id: `${turnId}-failed`, from: "coach", text: errorMessage(e), failed: true },
      ]);
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.screen}
    >
      <FlatList
        ref={list}
        data={turns}
        keyExtractor={(turn) => turn.id}
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
        ListEmptyComponent={
          allowed ? (
            <View style={styles.suggestions}>
              <Text style={styles.muted}>{t.coach.intro}</Text>
              {t.coach.suggestions.map((s) => (
                <Pressable
                  key={s}
                  accessibilityRole="button"
                  onPress={() => void send(s)}
                  style={styles.chip}
                >
                  <Text style={styles.chipText}>{s}</Text>
                </Pressable>
              ))}
            </View>
          ) : undefined
        }
        ListHeaderComponent={
          loadError ? (
            <Text style={styles.muted}>
              {t.coach.notLoaded} {errorMessage(loadError)}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => <Bubble turn={item} />}
        ListFooterComponent={
          busy ? (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {t.coach.thinking}
            </Text>
          ) : undefined
        }
      />
      {allowed && flag && !busy && (
        <RedFlagBar
          key={flag.turn_id}
          flag={flag}
          style={styles.consent}
          release={async () => {
            const next = await api.releaseRedFlag(flag);
            // The bar disappears or changes; on Android too nothing else would say so.
            AccessibilityInfo.announceForAccessibility(
              !next ? t.coach.released : needsDoctor(next) ? t.coach.pausedDoctor : t.coach.pausedOther,
            );
            flagKnown.current = true;
            setFlag(next);
          }}
        />
      )}
      {!allowed && (
        <ConsentCard
          style={styles.consent}
          title={t.coach.consentTitle}
          text={t.coach.consentText(aiRecipient(consents?.ai_recipient, t))}
          allow={t.coach.allow}
          notNow={t.coach.notNow}
          stillOff={t.coach.stillOff}
          error={allowError}
          onAllow={() => void allow()}
        />
      )}
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel={t.coach.message}
          placeholder={t.coach.placeholder}
          placeholderTextColor={colors.muted}
          maxLength={MAX_MESSAGE_LENGTH}
          multiline
          value={message}
          onChangeText={setMessage}
          style={styles.input}
        />
        <Button
          label={t.coach.send}
          onPress={() => void send(message)}
          disabled={busy || !allowed || !message.trim()}
        />
      </View>
      <Text style={[styles.muted, styles.disclaimer]}>
        {t.coach.disclaimer}
      </Text>
    </KeyboardAvoidingView>
  );
}

/** Android reads new bubbles through their live region; iOS needs an explicit announcement. */
function announce(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

function Bubble({ turn }: { turn: Turn }) {
  const { t } = useI18n();
  const alert = turn.escalated || turn.failed;
  return (
    <View
      testID={`turn-${turn.from}`}
      accessible={alert}
      accessibilityRole={alert && !turn.stored ? "alert" : undefined}
      accessibilityLiveRegion={
        turn.stored || turn.from === "you" ? "none" : alert ? "assertive" : "polite"
      }
      style={[
        styles.bubble,
        turn.from === "you" ? styles.you : styles.coach,
        alert && styles.alertBubble,
      ]}
    >
      {turn.escalated && <Text style={styles.flag}>{t.coach.important}</Text>}
      {turn.failed && <Text style={styles.flag}>{t.coach.unreachable}</Text>}
      {turn.agent && !turn.escalated && (
        <Text style={styles.agent}>{t.coach.agents[turn.agent]}</Text>
      )}
      <Text style={turn.from === "you" ? styles.youText : styles.coachText}>{turn.text}</Text>
      {turn.degraded && (
        <Text style={styles.note}>{t.coach.degraded}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  messages: { padding: space.lg, gap: space.sm, flexGrow: 1 },
  suggestions: { gap: space.sm },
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
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: font.body,
    color: colors.text,
  },
  muted: { color: colors.muted, fontSize: font.small },
  consent: {
    padding: space.md,
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  note: { color: colors.muted, fontSize: font.small, fontStyle: "italic" },
  disclaimer: { textAlign: "center", paddingBottom: space.sm, backgroundColor: colors.surface },
});
