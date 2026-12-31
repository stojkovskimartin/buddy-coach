import type { Goal } from "@buddy/api-client";
import {
  RACE_CATEGORIES,
  RACE_REGIONS,
  RACES,
  filterRaces,
  formatDistance,
  monthName,
  raceGoalPrefill,
  racePlace,
  type RaceCategory,
  type RaceEvent,
  type RaceRegion,
} from "@buddy/shared";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";

import { GoalForm } from "../components/GoalForm";
import { Button, Card, ErrorBanner, Field } from "../components/ui";
import { useI18n } from "../i18n";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { useUnits } from "../units";

/**
 * Curated, independent catalogue of worldwide endurance events opened as an overlay from Today
 * or Training (keeps the 5-tab bar clean). Selecting a race prefills GoalForm in create mode with
 * canonical metric km and leaves the date to the athlete, with the month as a hint.
 */
export function RacesScreen({
  hasPrimary,
  currentWeightKg,
  onClose,
  onGoalCreated,
}: {
  hasPrimary: boolean;
  currentWeightKg?: number | undefined;
  onClose: () => void;
  onGoalCreated: (goal: Goal) => void;
}) {
  const styles = useStyles();
  const { s, locale } = useI18n();
  const units = useUnits();
  const [category, setCategory] = useState<RaceCategory | "all">("all");
  const [region, setRegion] = useState<RaceRegion | "all">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<RaceEvent | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);

  const races = useMemo(
    () => filterRaces(RACES, { category, region, query }),
    [category, region, query],
  );
  const prefill = useMemo(() => (selected ? raceGoalPrefill(selected) : undefined), [selected]);

  async function openOfficialSite(url: string) {
    setLinkError(null);
    if (!url.startsWith("https://")) {
      setLinkError(s.races.linkFailed);
      return;
    }
    try {
      await Linking.openURL(url);
    } catch {
      setLinkError(s.races.linkFailed);
    }
  }

  return (
    <ScrollView
      ref={scrollRef}
      contentContainerStyle={styles.screen}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      <Button variant="secondary" label={s.races.back} onPress={onClose} />
      <Text ref={heading} accessibilityRole="header" style={styles.title}>
        {s.races.title}
      </Text>
      <Text style={styles.muted}>{s.races.intro}</Text>

      <Card>
        <Text style={styles.muted}>{s.races.disclaimer}</Text>
        <Field
          label={s.races.searchLabel}
          placeholder={s.races.searchPlaceholder}
          value={query}
          onChangeText={setQuery}
        />
        <Text style={styles.label}>{s.races.categoryLabel}</Text>
        <View style={styles.chips}>
          {(["all", ...RACE_CATEGORIES] as const).map((value) => {
            const active = category === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setCategory(value)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {value === "all" ? s.races.all : s.races.categories[value]}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={styles.label}>{s.races.regionLabel}</Text>
        <View style={styles.chips}>
          {(["all", ...RACE_REGIONS] as const).map((value) => {
            const active = region === value;
            return (
              <Pressable
                key={value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setRegion(value)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {value === "all" ? s.races.all : s.races.regions[value]}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </Card>

      <ErrorBanner message={linkError} />

      {selected && prefill && (
        <View style={styles.prefillWrap}>
          <Text style={styles.muted}>{s.races.taperHint}</Text>
          <GoalForm
            key={selected.id}
            hasPrimary={hasPrimary}
            currentWeightKg={currentWeightKg}
            prefill={prefill}
            dateHint={s.races.dateHint(monthName(selected.typicalMonth, locale))}
            onCancel={() => setSelected(null)}
            onCreated={(goal) => {
              setSelected(null);
              onGoalCreated(goal);
            }}
          />
        </View>
      )}

      {races.length === 0 ? (
        <Text style={styles.muted}>{s.races.empty}</Text>
      ) : (
        races.map((race) => {
          const monthLabel = monthName(race.typicalMonth, locale);
          return (
            <Card key={race.id}>
              <Text accessibilityRole="header" style={styles.heading}>
                {race.name}
              </Text>
              <Text style={styles.muted}>
                {racePlace(race, locale)} · {s.races.categories[race.category]} ·{" "}
                {formatDistance(race.distanceKm, locale, units)}
                {race.isFlagshipDistance ? ` (${s.races.flagshipDistance})` : ""}
              </Text>
              <Text style={styles.body}>{race.notes[locale]}</Text>
              <Text style={styles.muted}>{s.races.typicalMonth(monthLabel)}</Text>
              <View style={styles.actions}>
                <Button
                  label={s.races.setAsGoal}
                  onPress={() => {
                    setLinkError(null);
                    setSelected(race);
                    scrollRef.current?.scrollTo({ y: 0, animated: true });
                  }}
                />
                <Button
                  variant="secondary"
                  label={s.races.officialSite}
                  onPress={() => void openOfficialSite(race.website)}
                />
              </View>
            </Card>
          );
        })
      )}
    </ScrollView>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  label: { fontSize: font.small, fontWeight: "600", color: colors.muted },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.md,
    justifyContent: "center",
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipActive: { borderColor: colors.primary, backgroundColor: colors.primary },
  chipText: { fontSize: font.small, color: colors.text },
  chipTextActive: { color: colors.primaryText, fontWeight: "600" },
  prefillWrap: { gap: space.sm },
  actions: { gap: space.sm },
}));
