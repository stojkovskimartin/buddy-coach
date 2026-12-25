/** Small shared building blocks so every screen uses the same sizes, colours and accessibility. */
import type { ComponentRef, ReactNode, Ref } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch as NativeSwitch,
  Text,
  TextInput,
  View,
  type SwitchProps,
  type TextInputProps,
} from "react-native";

import { TOUCH_TARGET, font, radius, space, themed, useColors } from "../theme";

export function Button({
  ref,
  label,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  disabled,
  busy,
  variant = "primary",
}: {
  ref?: Ref<ComponentRef<typeof Pressable>>;
  label: string;
  /** Spoken name when the visible label needs context, e.g. "Abandon Zurich Marathon". */
  accessibilityLabel?: string;
  /** Read after the label, e.g. the question a "Yes" answers. */
  accessibilityHint?: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** `danger` for actions that cannot be undone (withdrawing a consent, deleting the account). */
  variant?: "primary" | "secondary" | "danger";
}) {
  const colors = useColors();
  const styles = useStyles();
  const inactive = disabled || busy;
  return (
    <Pressable
      ref={ref ?? null}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        variant === "secondary" && styles.secondary,
        variant === "danger" && styles.danger,
        inactive && styles.inactive,
        pressed && styles.pressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={variant === "secondary" ? colors.primary : colors.primaryText} />
      ) : (
        <Text style={[styles.buttonText, variant === "secondary" && styles.secondaryText]}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** A labelled text input; the visible label is not read twice by screen readers. */
export function Field({ label, ...input }: { label: string } & TextInputProps) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text accessible={false} importantForAccessibility="no" style={styles.label}>
        {label}
      </Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={styles.input}
        {...input}
      />
    </View>
  );
}

/** The system's switch in the app's colours: the knob stands out from the track, on and off. Android
 * does not dim a disabled switch that has colours of its own. */
export function Switch(props: SwitchProps) {
  const colors = useColors();
  return (
    <NativeSwitch
      trackColor={{ true: colors.primary, false: colors.borderStrong }}
      ios_backgroundColor={colors.borderStrong}
      thumbColor={colors.surface}
      style={Platform.OS === "android" && props.disabled && { opacity: 0.5 }}
      {...props}
    />
  );
}

/** A labelled single choice as a row of chips (radio buttons for screen readers). */
export function Choices<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
}) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <Text accessible={false} importantForAccessibility="no" style={styles.label}>
        {label}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.chips}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: on }}
              onPress={() => onChange(option.value)}
              style={[styles.chip, on && styles.chipOn]}
            >
              <Text style={[styles.chipText, on && styles.chipTextOn]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function ErrorBanner({ message }: { message: string | null }) {
  const styles = useStyles();
  if (!message) return null;
  return (
    <View
      accessible
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      style={styles.error}
    >
      <Text style={styles.errorText}>{message}</Text>
    </View>
  );
}

/** Info message, e.g. "Your session expired". Announced politely. */
export function InfoBanner({ message }: { message: string | null }) {
  const styles = useStyles();
  if (!message) return null;
  return (
    <View accessible accessibilityLiveRegion="polite" style={styles.info}>
      <Text style={styles.infoText}>{message}</Text>
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.card}>{children}</View>;
}

const useStyles = themed((colors) => StyleSheet.create({
  button: {
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  secondary: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.primary },
  danger: { backgroundColor: colors.danger },
  inactive: { opacity: 0.5 },
  pressed: { opacity: 0.8 },
  buttonText: { color: colors.primaryText, fontSize: font.body, fontWeight: "600", textAlign: "center" },
  secondaryText: { color: colors.primary },
  field: { gap: space.xs },
  label: { color: colors.text, fontSize: font.small, fontWeight: "600" },
  input: {
    minHeight: TOUCH_TARGET,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: space.md,
    fontSize: font.body,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: TOUCH_TARGET,
    minWidth: TOUCH_TARGET,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: font.body, color: colors.text },
  chipTextOn: { color: colors.primaryText, fontWeight: "600" },
  error: { backgroundColor: colors.dangerSurface, borderRadius: radius.sm, padding: space.md },
  errorText: { color: colors.danger, fontSize: font.small },
  info: { backgroundColor: colors.coachBubble, borderRadius: radius.sm, padding: space.md },
  infoText: { color: colors.text, fontSize: font.small },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
    borderWidth: 1,
    borderColor: colors.border,
  },
}));
