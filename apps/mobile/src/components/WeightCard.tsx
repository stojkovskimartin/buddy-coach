import type { WeightHistory } from "@buddy/api-client";
import {
  displayWeight,
  formatDate,
  formatWeight,
  parseWeightKg,
  scaleSeries,
  weightUnitLabel,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type Ref } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed, useColors } from "../theme";
import { useUnits } from "../units";
import { Button, Card, ErrorBanner, Field } from "./ui";

const CHART = { width: 320, height: 110 };
const RECENT = 3;

type Load = { state: "loading" } | { state: "failed"; error: string } | { state: "ready"; history: WeightHistory };

/** Latest weight, its 90-day trend, quick entry and the last few measurements. Not there while the app
 * hides body-weight numbers (ADR-0021). */
export function WeightCard({
  reloadKey = 0,
  onLatestDay,
  onChanged,
  headingRef,
}: {
  reloadKey?: number;
  /** The card's heading, for moving screen-reader focus to it. */
  headingRef?: Ref<ComponentRef<typeof Text>>;
  /** The day of the newest measurement (null: none) after each load; undefined while the numbers are
   * hidden: no shortcut asks for a weight then. */
  onLatestDay?: (day: string | null | undefined) => void;
  /** After a weight was saved or deleted. */
  onChanged?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const units = useUnits();
  const unit = weightUnitLabel(units, locale);
  const w = (value: number) => formatWeight(value, locale, units);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const fetchHistory = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the card
    try {
      const history = await api.listWeights();
      if (id !== request.current) return;
      setLoad({ state: "ready", history });
      onLatestDay?.(history.numbers_paused ? undefined : (history.weights[0]?.day ?? null));
    } catch (e) {
      if (id === request.current)
        setLoad((current) => (current.state === "ready" ? current : { state: "failed", error: errorMessage(e) }));
    }
  }, [api, onLatestDay]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory, reloadKey]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      onChanged?.();
      await fetchHistory();
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    const weight_kg = parseWeightKg(text);
    if (weight_kg === null) {
      setError(s.weightInputError);
      return;
    }
    if (await change(() => api.logWeight({ weight_kg }))) setText("");
  }

  let body;
  if (load.state === "ready" && load.history.numbers_paused) return null;
  if (load.state === "loading") {
    body = <Text style={styles.muted}>{t.loading}</Text>;
  } else if (load.state === "failed") {
    body = (
      <>
        <ErrorBanner message={load.error} />
        <Button variant="secondary" label={t.tryAgain} onPress={() => void fetchHistory()} />
      </>
    );
  } else {
    const { weights, trend } = load.history;
    const latest = weights[0];
    const scaled = scaleSeries(
      trend.map((p) => ({ day: p.day, value: displayWeight(p.weight_kg, units) })),
      CHART.width,
      CHART.height,
    );
    body = latest ? (
      <>
        <Text style={styles.weight}>
          {w(latest.weight_kg)} <Text style={styles.unit}>{unit}</Text>
        </Text>
        <Text style={styles.muted}>
          {s.trendChangeText(trend, units) ?? t.weight.measured(formatDate(latest.day, locale, "medium"))}
        </Text>
        {scaled.points.length > 1 && (
          <Svg
            width="100%"
            height={CHART.height}
            viewBox={`0 0 ${CHART.width} ${CHART.height}`}
            accessibilityRole="image"
            accessibilityLabel={t.weight.trend(
              w(trend[0]!.weight_kg),
              w(trend[trend.length - 1]!.weight_kg),
              unit,
            )}
          >
            <Path d={scaled.path} stroke={colors.primary} strokeWidth={2.5} fill="none" />
            {scaled.points.map((p) => (
              <Circle key={p.day} cx={p.x} cy={p.y} r={3} fill={colors.primary} />
            ))}
          </Svg>
        )}
        {weights.slice(0, RECENT).map((entry) => (
          <View key={entry.id} style={styles.entry}>
            <Text style={styles.body}>
              {w(entry.weight_kg)} {unit}{" "}
              <Text style={styles.muted}>
                · {formatDate(entry.day, locale, "medium")} · {s.weightSourceLabel[entry.source]}
              </Text>
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t.weight.deleteEntry(
                w(entry.weight_kg),
                formatDate(entry.day, locale, "medium"),
                unit,
              )}
              disabled={busy}
              onPress={() => void change(() => api.deleteWeight(entry.id))}
              style={styles.delete}
            >
              <Text style={styles.link}>{t.delete}</Text>
            </Pressable>
          </View>
        ))}
      </>
    ) : (
      <Text style={styles.muted}>{s.weightEmpty}</Text>
    );
  }

  return (
    <Card>
      <Text ref={headingRef} accessibilityRole="header" style={styles.title}>
        {t.weight.title}
      </Text>
      {body}
      <ErrorBanner message={error} />
      <Field
        label={t.weight.input}
        keyboardType="decimal-pad"
        value={text}
        onChangeText={setText}
        onSubmitEditing={() => void save()}
      />
      <Button label={t.weight.save} busy={busy} disabled={!text.trim()} onPress={() => void save()} />
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  title: { fontSize: font.title, fontWeight: "600", color: colors.text },
  weight: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  unit: { fontSize: font.body, fontWeight: "400" },
  body: { fontSize: font.body, color: colors.text, flexShrink: 1 },
  muted: { fontSize: font.small, color: colors.muted },
  entry: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  delete: { minHeight: TOUCH_TARGET, justifyContent: "center" },
  link: { color: colors.primary, fontWeight: "600", fontSize: font.body },
}));
