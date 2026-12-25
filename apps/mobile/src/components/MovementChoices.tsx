import { DAILY_MOVEMENTS, type DailyMovement } from "@buddy/shared";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";

/** An ordinary day outside training: four answers under each other, each with its example, and
 * "not answered yet" where an answer can be taken back (`withNone`). */
export function MovementChoices({
  label,
  value,
  withNone,
  onChange,
}: {
  label: string;
  value: DailyMovement | null;
  withNone?: boolean;
  onChange: (value: DailyMovement | null) => void;
}) {
  const styles = useStyles();
  const { s } = useI18n();
  const options: { value: DailyMovement | null; label: string; example?: string }[] = [
    ...(withNone ? [{ value: null, label: s.start.notAnswered }] : []),
    ...DAILY_MOVEMENTS.map((choice) => ({ value: choice, ...s.dailyMovement[choice] })),
  ];
  return (
    <View style={styles.list}>
      <Text accessible={false} importantForAccessibility="no" style={styles.question}>
        {label}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.list}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Pressable
              key={option.value ?? "none"}
              accessibilityRole="radio"
              accessibilityLabel={option.example ? `${option.label}. ${option.example}` : option.label}
              accessibilityState={{ checked: on }}
              onPress={() => onChange(option.value)}
              style={[styles.option, on && styles.on]}
            >
              <Text style={[styles.label, on && styles.textOn]}>{option.label}</Text>
              {option.example && <Text style={[styles.example, on && styles.textOn]}>{option.example}</Text>}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  list: { gap: space.sm },
  question: { fontSize: font.small, fontWeight: "600", color: colors.text },
  option: {
    minHeight: TOUCH_TARGET,
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
  },
  on: { backgroundColor: colors.primary, borderColor: colors.primary },
  label: { fontSize: font.body, fontWeight: "600", color: colors.text },
  example: { fontSize: font.small, color: colors.muted },
  textOn: { color: colors.primaryText },
}));
