import { Pressable, StyleSheet, Text } from "react-native";

import { useI18n } from "../i18n";
import { TOUCH_TARGET, font, themed } from "../theme";

/** In place of food and body-weight numbers while the app hides them (ADR-0021), like the web's: one
 * quiet sentence and the way to help, which is the coach's screen with the numbers to call. */
export function NumbersPaused({ onHelp }: { onHelp: () => void }) {
  const styles = useStyles();
  const { s } = useI18n();
  return (
    <>
      <Text style={styles.text}>{s.numbersPaused}</Text>
      <Pressable accessibilityRole="button" onPress={onHelp} style={styles.link}>
        <Text style={styles.linkText}>{s.helpContacts}</Text>
      </Pressable>
    </>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  text: { fontSize: font.body, color: colors.muted },
  link: { minHeight: TOUCH_TARGET, justifyContent: "center" },
  linkText: { fontSize: font.small, color: colors.primary, textDecorationLine: "underline" },
}));
