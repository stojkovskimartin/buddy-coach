import { useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { font, space, themed } from "../theme";
import { Button, ErrorBanner } from "./ui";

/** Asks for one consent, naming who receives the data: Allow, or Not now (which only says that
 * the feature stays off). Used for the AI coach and for food recognition on meal photos. */
export function ConsentCard({
  title,
  text,
  allow,
  allowing,
  notNow,
  stillOff,
  busy = false,
  error,
  onAllow,
  style,
}: {
  title: string;
  text: string;
  allow: string;
  /** The Allow button's label while saving; the Allow label when not given. */
  allowing?: string;
  notNow: string;
  /** Shown after "Not now". */
  stillOff: string;
  /** While the consent is saved: Allow shows a spinner, Not now is disabled. */
  busy?: boolean;
  error: string | null;
  onAllow: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const [declined, setDeclined] = useState(false);
  return (
    <View style={[styles.card, style]}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.body}>{text}</Text>
      <ErrorBanner message={error} />
      <Button label={busy ? (allowing ?? allow) : allow} busy={busy} onPress={onAllow} />
      <Button variant="secondary" label={notNow} disabled={busy} onPress={() => setDeclined(true)} />
      {declined && <Text style={styles.muted}>{stillOff}</Text>}
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  card: { gap: space.sm },
  title: { fontSize: font.body, fontWeight: "700", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
}));
