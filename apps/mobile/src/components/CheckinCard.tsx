import type { Checkin, CheckinIn, Readiness } from "@buddy/api-client";
import { SCALE_VALUES, athleteDay, dayMark, formatDate, type CheckinScale } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useI18n } from "../i18n";
import { useMoveFocus } from "../lib/a11y";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed, useColors, type Colors } from "../theme";
import { useDeviceFields } from "./DeviceFields";
import { Button, Card, ErrorBanner, InfoBanner, Switch } from "./ui";

/** Background and text colour per readiness level (also used for the ramp check on Today). */
export const LEVEL_COLORS: Record<Readiness["level"], { background: keyof Colors; text: keyof Colors }> = {
  green: { background: "goodSurface", text: "good" },
  amber: { background: "warnSurface", text: "warn" },
  red: { background: "dangerSurface", text: "danger" },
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
  headingRef?: RefObject<ComponentRef<typeof Text> | null>;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [today, setToday] = useState<Checkin | null>(null);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** A check-in just saved for a day that is over: said here, because today's is shown next. */
  const [savedLate, setSavedLate] = useState<Checkin | null>(null);
  const ownHeading = useRef<ComponentRef<typeof Text>>(null);
  const heading = headingRef ?? ownHeading;
  const focusLater = useMoveFocus();
  const request = useRef(0);
  const [loaded] = useState(dayMark);
  /** The day a new check-in is for: the one on which its first answer was given (`over`:
   * whether that is over by now). Null while nothing is answered. */
  const draft = useRef<{ over: () => boolean; day: string } | null>(null);
  const begin = (answered: boolean, deviceDay?: string) => {
    // What the page knows of the server's day may be from the day before. The day of the devices'
    // values on screen is the server's too.
    const day = deviceDay ?? (loaded.past() ? null : serverDay);
    const begun = dayMark();
    begun.set();
    draft.current = answered ? { over: begun.past, day: day ?? athleteDay() } : null;
  };
  const [forms, setForms] = useState(0); // a new number is a new, empty form
  /** Its day once that is over, else undefined: the server then picks today. */
  const lateDay = () => (draft.current?.over() ? draft.current.day : undefined);

  /** Today's check-in from the server, in a new form when there is none yet. */
  const startToday = () => {
    draft.current = null;
    setEditing(false);
    setLoad({ state: "loading" });
    setToday(null);
    setForms((n) => n + 1);
    void fetchToday();
  };

  const fetchToday = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    if (loaded.past() && !draft.current) {
      // The answers of the day before are neither shown as today's nor changed as today's. What is
      // being typed stays, with its day.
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
      setEditing((open) => open && checkin !== null);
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
    body = <ReadinessView checkin={today} // Left open overnight, "today's answers" are the day before's: today's are loaded instead.
        onEdit={() => (loaded.past() ? void fetchToday() : setEditing(true))} />;
  } else {
    body = (
      <>
        <ErrorBanner message={saveError} />
        <CheckinForm
          key={`${today?.day ?? "new"} ${forms}`}
          initial={today}
          reloadKey={reloadKey}
          onBegin={begin}
          lateDay={lateDay}
          onStartToday={() => {
            startToday();
            focusLater(() => heading.current); // its button goes
          }}
          onSaving={() => {
            setSaveError(null);
            setSavedLate(null);
          }}
          onSaved={(saved, wasLate) => {
            if (wasLate) {
              setSavedLate(saved);
              startToday();
              return announce(t.checkin.savedFor(formatDate(saved.day, locale, "medium"), saved.readiness.score));
            }
            request.current++; // a load started before the save must not undo it
            setEditing(false);
            if (loaded.past()) {
              startToday(); // the card is of the day before
            } else {
              setToday(saved);
              onToday?.(saved);
            }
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
      <Text ref={heading} accessibilityRole="header" style={styles.title}>
        {t.checkin.title}
      </Text>
      <InfoBanner
        message={
          savedLate &&
          t.checkin.savedFor(formatDate(savedLate.day, locale, "medium"), savedLate.readiness.score)
        }
      />
      {body}
    </Card>
  );
}

/** Android reads live regions by itself; iOS needs an explicit announcement. */
function announce(text: string) {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

function ReadinessView({ checkin, onEdit }: { checkin: Checkin; onEdit: () => void }) {
  const colors = useColors();
  const styles = useStyles();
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
        style={[styles.traffic, { backgroundColor: colors[tone.background] }]}
      >
        <Text style={[styles.score, { color: colors[tone.text] }]}>{t.checkin.readiness(score)}</Text>
        <Text style={{ color: colors[tone.text] }}>{s.readinessText[level]}</Text>
      </View>
      {limiting && <Text style={styles.muted}>{limiting}</Text>}
      {checkin.new_baseline_values?.map((value) => (
        <Text key={value} style={styles.small}>
          {s.newBaseline[value]}
        </Text>
      ))}
      {checkin.pain && <Text style={styles.body}>{s.painNote}</Text>}
      <Text style={styles.small}>{s.readinessNote}</Text>
      <Button variant="secondary" label={t.checkin.change} onPress={onEdit} />
    </View>
  );
}

function CheckinForm({
  initial,
  reloadKey,
  onBegin,
  lateDay,
  onStartToday,
  onSaving,
  onSaved,
  onError,
}: {
  initial: Checkin | null;
  /** A new value asks for the devices' values again (a sync may have brought last night's). */
  reloadKey: number;
  /** A new check-in got its first answer, or has none any more. */
  onBegin: (answered: boolean, deviceDay?: string) => void;
  /** The day a new check-in was begun for, when that is over by now. */
  lateDay: () => string | undefined;
  /** Puts a check-in begun for a day that is over aside, for today's. */
  onStartToday: () => void;
  onSaving: () => void;
  /** `wasLate`: for a day that is over. */
  onSaved: (checkin: Checkin, wasLate: boolean) => void;
  onError: (message: string) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [answers, setAnswers] = useState<Partial<Record<CheckinScale, number>>>(() =>
    initial
      ? { sleep_quality: initial.sleep_quality, soreness: initial.soreness, mood: initial.mood }
      : {},
  );
  const measured = useDeviceFields(initial, lateDay, reloadKey);
  const [pain, setPain] = useState(initial?.pain ?? false);
  const [busy, setBusy] = useState(false);

  const answered = !initial && (Object.keys(answers).length > 0 || measured.typed || pain);
  const reportBegin = useRef<(answered: boolean) => void>(undefined);
  useEffect(() => {
    // Read anew after each render: the server's day may arrive after the form.
    reportBegin.current = (answered) => {
      onBegin(answered, measured.deviceDay);
      if (answered) measured.renew();
    };
  });
  useEffect(() => {
    // Only the first answer decides the day, not those given after midnight.
    if (!answered) return;
    const report = reportBegin.current;
    report?.(true);
    return () => report?.(false);
  }, [answered]);
  const over = lateDay();
  const late = over && (measured.boundDay ?? over);

  const complete = s.checkinQuestions.every((q) => answers[q.key] !== undefined) && measured.valid;

  async function submit() {
    if (!complete || busy) return;
    const body: CheckinIn = {
      sleep_quality: answers.sleep_quality!,
      soreness: answers.soreness!,
      mood: answers.mood!,
      pain,
      ...measured.values(),
    };
    onSaving();
    setBusy(true);
    try {
      // Editing keeps the day that was loaded; a new check-in lets the server pick today.
      const over = lateDay();
      const day = initial?.day ?? measured.boundDay ?? over;
      const saved = day ? await api.saveCheckin(day, body) : await api.saveTodayCheckin(body);
      onSaved(saved, over !== undefined);
    } catch (e) {
      onError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.gap}>
      {late && (
        <>
          <Text style={styles.body}>{t.checkin.forDay(formatDate(late, locale, "medium"))}</Text>
          <Button variant="secondary" label={t.checkin.startToday} disabled={busy} onPress={onStartToday} />
        </>
      )}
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
      {measured.inputs}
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

const useStyles = themed((colors) => StyleSheet.create({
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
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  optionText: { fontSize: font.body, fontWeight: "600", color: colors.text },
  selectedText: { color: colors.primaryText },
  ends: { flexDirection: "row", justifyContent: "space-between" },
  small: { fontSize: font.small, color: colors.muted },
  body: { fontSize: font.body, color: colors.text },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, minHeight: TOUCH_TARGET },
  rowLabel: { flex: 1, fontSize: font.body, color: colors.text },
  traffic: { borderRadius: radius.sm, padding: space.md, gap: space.xs },
  score: { fontSize: font.body, fontWeight: "700" },
  muted: { fontSize: font.small, color: colors.muted },
}));
