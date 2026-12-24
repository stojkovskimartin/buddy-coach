import type { Checkin, CheckinIn, Readiness } from "@buddy/api-client";
import { SCALE_VALUES, dayMark, parseSleepHours, type CheckinScale } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, radius, space } from "../theme";
import { Button, Card, ErrorBanner } from "./ui";

/** Background and text colour per readiness level (also used for the ramp check on Today). */
export const LEVEL_COLORS: Record<Readiness["level"], { background: string; text: string }> = {
  green: { background: "#dcfce7", text: "#14532d" },
  amber: { background: "#fef3c7", text: "#78350f" },
  red: { background: colors.dangerSurface, text: colors.danger },
};

type Load = { state: "loading" } | { state: "failed"; error: string } | { state: "ready" };

/** Morning check-in: three taps, then today's readiness. A new `reloadKey` reloads it; `onToday`
 * receives today's check-in (null: none yet) after each load and save. */
export function CheckinCard({
  reloadKey = 0,
  serverDay = null,
  onToday,
  headingRef,
}: {
  reloadKey?: number;
  /** The athlete's today as the server counts it, or null while unknown. */
  serverDay?: string | null;
  onToday?: (checkin: Checkin | null) => void;
  /** The card's heading, for moving screen-reader focus to it. */
  headingRef?: Ref<ComponentRef<typeof Text>>;
}) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [today, setToday] = useState<Checkin | null>(null);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const request = useRef(0);
  const [loaded] = useState(dayMark);

  const fetchToday = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    if (loaded.past()) {
      // The answers of the day before are neither shown as today's nor changed as today's.
      setLoad({ state: "loading" });
      setToday(null);
      setEditing(false);
    }
    setSaveError(null);
    try {
      const checkin = await api.getTodayCheckin();
      if (id !== request.current) return;
      loaded.set();
      setToday(checkin);
      setLoad({ state: "ready" });
      onToday?.(checkin);
    } catch (e) {
      if (id !== request.current) return;
      // After a first successful load, a failed background refresh keeps what is on screen
      // (and anything being typed) and only reports the problem.
      const message = errorMessage(e);
      setLoad((current) => (current.state === "ready" ? current : { state: "failed", error: message }));
      setSaveError((current) => current ?? message);
    }
  }, [api, onToday, loaded]);

  useEffect(() => {
    void fetchToday();
  }, [fetchToday, reloadKey]);

  let body;
  if (load.state === "loading") {
    body = <Text style={styles.muted}>{t.loading}</Text>;
  } else if (load.state === "failed") {
    // Never show an empty form here: saving it would overwrite a check-in we could not load.
    body = (
      <>
        <ErrorBanner message={load.error} />
        <Button variant="secondary" label={t.tryAgain} onPress={() => void fetchToday()} />
      </>
    );
  } else if (today && !editing) {
    body = <ReadinessView checkin={today} onEdit={() => setEditing(true)} />;
  } else {
    body = (
      <>
        <ErrorBanner message={saveError} />
        <CheckinForm
          initial={today}
          lateDay={() => (loaded.past() ? (serverDay ?? undefined) : undefined)}
          onSaving={() => setSaveError(null)}
          onSaved={(saved) => {
            request.current++; // a load started before the save must not undo it
            setToday(saved);
            setEditing(false);
            onToday?.(saved);
            if (loaded.past()) void fetchToday(); // saved past midnight, for the day the form was opened
            announce(t.checkin.announce(saved.readiness.score, s.readinessText[saved.readiness.level]));
          }}
          onError={(message) => {
            setSaveError(message);
            announce(message);
          }}
        />
      </>
    );
  }

  return (
    <Card>
      <Text ref={headingRef} accessibilityRole="header" style={styles.title}>
        {t.checkin.title}
      </Text>
      {body}
    </Card>
  );
}

/** Android reads live regions by itself; iOS needs an explicit announcement. */
function announce(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

function ReadinessView({ checkin, onEdit }: { checkin: Checkin; onEdit: () => void }) {
  const { t, s } = useI18n();
  const { score, level, limiting_factors } = checkin.readiness;
  const tone = LEVEL_COLORS[level];
  const limiting = s.limitingText(limiting_factors);
  return (
    <View style={styles.gap}>
      <View
        accessible
        accessibilityLiveRegion="polite"
        testID="readiness"
        style={[styles.traffic, { backgroundColor: tone.background }]}
      >
        <Text style={[styles.score, { color: tone.text }]}>{t.checkin.readiness(score)}</Text>
        <Text style={{ color: tone.text }}>{s.readinessText[level]}</Text>
      </View>
      {limiting && <Text style={styles.muted}>{limiting}</Text>}
      {checkin.pain && <Text style={styles.body}>{s.painNote}</Text>}
      <Text style={styles.small}>{s.readinessNote}</Text>
      <Button variant="secondary" label={t.checkin.change} onPress={onEdit} />
    </View>
  );
}

function CheckinForm({
  initial,
  lateDay,
  onSaving,
  onSaved,
  onError,
}: {
  initial: Checkin | null;
  /** The day a new check-in was opened for, when that is over by now. */
  lateDay: () => string | undefined;
  onSaving: () => void;
  onSaved: (checkin: Checkin) => void;
  onError: (message: string) => void;
}) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [answers, setAnswers] = useState<Partial<Record<CheckinScale, number>>>(() =>
    initial
      ? { sleep_quality: initial.sleep_quality, soreness: initial.soreness, mood: initial.mood }
      : {},
  );
  const [sleepHours, setSleepHours] = useState(initial?.sleep_hours?.toString() ?? "");
  const [pain, setPain] = useState(initial?.pain ?? false);
  const [busy, setBusy] = useState(false);

  const hours = parseSleepHours(sleepHours);
  const complete =
    s.checkinQuestions.every((q) => answers[q.key] !== undefined) && hours !== "invalid";

  async function submit() {
    if (hours === "invalid" || !complete || busy) return;
    const body: CheckinIn = {
      sleep_quality: answers.sleep_quality!,
      soreness: answers.soreness!,
      mood: answers.mood!,
      pain,
      ...(hours !== null ? { sleep_hours: hours } : {}),
    };
    onSaving();
    setBusy(true);
    try {
      // Editing keeps the day that was loaded; a new check-in lets the server pick today.
      const day = initial?.day ?? lateDay();
      const saved = day ? await api.saveCheckin(day, body) : await api.saveTodayCheckin(body);
      onSaved(saved);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.gap}>
      {s.checkinQuestions.map((q) => (
        <View key={q.key} style={styles.question}>
          <Text style={styles.label} importantForAccessibility="no" accessible={false}>
            {q.question}
          </Text>
          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={q.question}
            testID={`scale-${q.key}`}
            style={styles.scale}
          >
            {SCALE_VALUES.map((value) => {
              const selected = answers[q.key] === value;
              return (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  // iOS has no radio groups, so every option names its question.
                  accessibilityLabel={`${q.question} ${s.scaleOptionLabel(value, q)}`}
                  accessibilityState={{ checked: selected }}
                  onPress={() => setAnswers((a) => ({ ...a, [q.key]: value }))}
                  style={[styles.option, selected && styles.selected]}
                >
                  <Text style={[styles.optionText, selected && styles.selectedText]}>{value}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.ends} importantForAccessibility="no-hide-descendants">
            <Text style={styles.small}>{q.low}</Text>
            <Text style={styles.small}>{q.high}</Text>
          </View>
        </View>
      ))}
      <View style={styles.question}>
        <Text style={styles.label}>{t.checkin.sleepHours}</Text>
        <TextInput
          accessibilityLabel={t.checkin.sleepHours}
          keyboardType="decimal-pad"
          value={sleepHours}
          onChangeText={setSleepHours}
          style={styles.input}
        />
        {hours === "invalid" && <Text style={styles.error}>{s.sleepHoursError}</Text>}
      </View>
      {/* The whole row is one switch: tapping the text toggles it, and it is read once. */}
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={s.painLabel}
        accessibilityState={{ checked: pain }}
        onPress={() => setPain((p) => !p)}
        style={styles.row}
      >
        <Text style={styles.rowLabel}>{s.painLabel}</Text>
        <Switch
          accessible={false}
          importantForAccessibility="no"
          value={pain}
          onValueChange={setPain}
          trackColor={{ true: colors.primary, false: colors.border }}
        />
      </Pressable>
      <Button
        label={t.checkin.save}
        onPress={() => void submit()}
        disabled={!complete}
        busy={busy}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: font.title, fontWeight: "600", color: colors.text },
  gap: { gap: space.md },
  question: { gap: space.xs },
  label: { fontSize: font.body, fontWeight: "600", color: colors.text },
  scale: { flexDirection: "row", gap: space.sm },
  option: {
    flex: 1,
    minHeight: TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { fontSize: font.body, fontWeight: "600", color: colors.text },
  selectedText: { color: colors.primaryText },
  ends: { flexDirection: "row", justifyContent: "space-between" },
  small: { fontSize: font.small, color: colors.muted },
  body: { fontSize: font.body, color: colors.text },
  input: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    fontSize: font.body,
    color: colors.text,
  },
  error: { fontSize: font.small, color: colors.danger },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  rowLabel: { flex: 1, fontSize: font.body, color: colors.text },
  traffic: { borderRadius: radius.sm, padding: space.md, gap: space.xs },
  score: { fontSize: font.body, fontWeight: "700" },
  muted: { fontSize: font.small, color: colors.muted },
});
