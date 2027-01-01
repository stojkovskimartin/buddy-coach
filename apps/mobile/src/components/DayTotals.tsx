import type { MealDay, NutritionTargets } from "@buddy/api-client";
import { MACROS, aboveTarget, formatNumber } from "@buddy/shared";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { font, radius, space, themed } from "../theme";

/** Calories and macros eaten on a day against the targets, each with a small bar. Above a target
 * nothing changes its colour: the numbers and one neutral line say it (docs/science.md). */
export function DayTotals({ eaten, targets }: { eaten: MealDay["totals"]; targets: NutritionTargets | null }) {
  const styles = useStyles();
  const { locale, t, s } = useI18n();
  const amount = (n: number) => formatNumber(Math.round(n), locale);
  const rows = [
    { key: "kcal" as const, label: t.food.calories, unit: t.units.kcal },
    ...MACROS.map(({ key }) => ({ key, label: s.macroLabels[key], unit: t.units.g })),
  ];
  return (
    <View style={styles.totals}>
      {rows.map((r) => {
        const target = targets?.[r.key];
        const value = eaten[r.key];
        if (value === null) return null; // held back by the server
        const text = target ? t.food.ofTarget(amount(value), amount(target), r.unit) : `${amount(value)} ${r.unit}`;
        return (
          <View key={r.key} accessible accessibilityLabel={`${r.label}: ${text}`} style={styles.total}>
            <View style={styles.row}>
              <Text style={styles.body}>{r.label}</Text>
              <Text style={styles.body}>{text}</Text>
            </View>
            {target ? (
              <View style={styles.bar}>
                <View style={[styles.fill, { width: `${Math.min(100, (value / target) * 100)}%` }]} />
              </View>
            ) : null}
          </View>
        );
      })}
      {targets && eaten.kcal !== null && aboveTarget(eaten.kcal, targets.kcal) && <Text style={styles.muted}>{t.food.above}</Text>}
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  totals: { gap: space.sm },
  total: { gap: space.xs },
  row: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", columnGap: space.sm },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  bar: { height: 6, borderRadius: radius.pill, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 6, backgroundColor: colors.primary },
}));
