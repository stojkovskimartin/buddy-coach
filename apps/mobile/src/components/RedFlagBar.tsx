import type { RedFlag } from "@buddy/api-client";
import { useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage } from "../lib/session";
import { colors, font, space } from "../theme";
import { Button, ErrorBanner } from "./ui";

/** Says that the coach pauses because of a red flag, with the button to go on, like the web's.
 * After an emergency it asks once more. */
export function RedFlagBar({
  flag,
  release,
  style,
}: {
  flag: RedFlag;
  release: () => Promise<void>;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emergency = flag.safety_category === "emergency";
  const doctor = emergency || flag.safety_category === "injury";

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await release();
    } catch (e) {
      setError(errorMessage(e));
      setConfirming(false);
      setBusy(false);
    }
  }

  return (
    <View style={[styles.bar, style]}>
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {confirming ? t.coach.releaseConfirm : doctor ? t.coach.pausedDoctor : t.coach.pausedOther}
      </Text>
      <ErrorBanner message={error} />
      {confirming ? (
        <>
          <Button label={t.coach.releaseYes} busy={busy} onPress={() => void go()} />
          <Button variant="secondary" label={t.cancel} disabled={busy} onPress={() => setConfirming(false)} />
        </>
      ) : (
        <Button
          variant="secondary"
          label={doctor ? t.coach.releaseDoctor : t.coach.releaseOther}
          busy={busy}
          onPress={() => (emergency ? setConfirming(true) : void go())}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { gap: space.sm },
  text: { fontSize: font.body, color: colors.text },
});
