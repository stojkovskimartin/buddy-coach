import { formatDate, monthGrid, shiftMonth, weekdayHeaders } from "@buddy/shared";
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useI18n } from "../i18n";
import { announce } from "../lib/a11y";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { Button } from "./ui";

const pad2 = (n: number) => String(n).padStart(2, "0");

function parseMonth(day: string): { year: number; month: number } {
  const [y, m] = day.split("-").map(Number);
  return { year: y!, month: m! };
}

function monthFirst(year: number, month: number): string {
  return `${year}-${pad2(month)}-01`;
}

function monthLast(year: number, month: number): string {
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad2(month)}-${pad2(days)}`;
}

/**
 * Full-screen Monday-first month calendar for picking a food-diary day within `[min, max]`.
 * Written without a native picker module so it matches the app's theme and languages (EN/MK).
 */
export function CalendarModal({
  value,
  min,
  max,
  onPick,
  onToday,
  onClose,
}: {
  value: string;
  min: string;
  max: string;
  onPick: (day: string) => void;
  onToday: () => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const { t, locale } = useI18n();
  const [shown, setShown] = useState(() => parseMonth(value));

  const prev = shiftMonth(shown.year, shown.month, -1);
  const next = shiftMonth(shown.year, shown.month, 1);
  const prevDisabled = monthLast(prev.year, prev.month) < min;
  const nextDisabled = monthFirst(next.year, next.month) > max;
  const weeks = monthGrid(shown.year, shown.month);
  const headers = weekdayHeaders(locale);

  const goTo = (target: { year: number; month: number }) => {
    setShown(target);
    announce(formatDate(monthFirst(target.year, target.month), locale, "month"));
  };

  return (
    <Modal testID="calendar-modal" visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.screen}>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>
              {t.food.calendarTitle}
            </Text>
            <Button variant="secondary" label={t.close} onPress={onClose} />
          </View>
          <View style={styles.monthRow}>
            <Button
              variant="secondary"
              label="‹"
              accessibilityLabel={t.food.previousMonth}
              disabled={prevDisabled}
              onPress={() => goTo(prev)}
            />
            <Text accessibilityLiveRegion="polite" style={styles.monthLabel}>
              {formatDate(monthFirst(shown.year, shown.month), locale, "month")}
            </Text>
            <Button
              variant="secondary"
              label="›"
              accessibilityLabel={t.food.nextMonth}
              disabled={nextDisabled}
              onPress={() => goTo(next)}
            />
          </View>
          <View style={styles.grid}>
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.weekRow}
            >
              {headers.map((label) => (
                <View key={label} style={styles.cell}>
                  <Text numberOfLines={1} adjustsFontSizeToFit style={styles.weekday}>
                    {label}
                  </Text>
                </View>
              ))}
            </View>
            {weeks.map((week, rowIndex) => (
              <View key={rowIndex} style={styles.weekRow}>
                {week.map((day, colIndex) => {
                  if (day === null) return <View key={`empty-${colIndex}`} style={styles.cell} />;
                  const selected = day === value;
                  const disabled = day < min || day > max;
                  const number = Number(day.slice(8, 10));
                  return (
                    <Pressable
                      key={day}
                      accessibilityRole="button"
                      accessibilityLabel={formatDate(day, locale, "full")}
                      accessibilityState={{ selected, disabled }}
                      disabled={disabled}
                      onPress={() => onPick(day)}
                      style={[
                        styles.cell,
                        styles.dayCell,
                        selected && styles.selectedCell,
                        disabled && styles.disabledCell,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={[styles.dayText, selected && styles.selectedText]}
                      >
                        {number}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
          <View style={styles.footer}>
            <Button variant="secondary" label={t.food.today} onPress={onToday} />
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = themed((colors) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    content: { paddingVertical: space.lg, gap: space.lg },
    header: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: space.lg,
      gap: space.md,
    },
    title: { flex: 1, fontSize: font.title, fontWeight: "700", color: colors.text },
    monthRow: {
      flexDirection: "row",
      alignItems: "center",
      paddingHorizontal: space.lg,
      gap: space.sm,
    },
    monthLabel: {
      flex: 1,
      textAlign: "center",
      fontSize: font.body,
      fontWeight: "600",
      color: colors.text,
    },
    grid: { paddingHorizontal: space.xs, gap: space.xs },
    weekRow: { flexDirection: "row" },
    cell: {
      flex: 1,
      minHeight: TOUCH_TARGET,
      alignItems: "center",
      justifyContent: "center",
    },
    dayCell: { borderRadius: radius.md },
    selectedCell: { backgroundColor: colors.primary },
    disabledCell: { opacity: 0.45 },
    weekday: { fontSize: font.small, fontWeight: "600", color: colors.muted },
    dayText: { fontSize: font.body, color: colors.text },
    selectedText: { color: colors.primaryText, fontWeight: "700" },
    footer: { paddingHorizontal: space.lg, alignItems: "center" },
  }),
);
