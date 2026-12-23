import type { RedFlag } from "@buddy/api-client";
import { useState } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage } from "../lib/session";
import { colors, font, space } from "../theme";
import { Button, ErrorBanner } from "./ui";

/** Emergencies and injuries go on after a doctor's check, the others once they are sorted. */
function needsDoctor(flag: RedFlag): boolean {
  return flag.safety_category === "emergency" || flag.safety_category === "injury";
}

/** The text that says why the coach pauses. */
export function pausedText(flag: RedFlag): "pausedDoctor" | "pausedCrisis" | "pausedOther" {
  if (needsDoctor(flag)) return "pausedDoctor";
  return flag.safety_category === "mental_health" ? "pausedCrisis" : "pausedOther";
}

/** Says that the coach pauses because of a red flag, with the button to go on, like the web's.
 * An emergency and a crisis always show the numbers to call, both when a message named both; each
 * is released on its own, and an emergency's button asks once more. */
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
  const crisis = flag.safety_category === "mental_health";
  const inForce = [flag.safety_category, ...(flag.also ?? [])];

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
        {confirming ? t.coach.releaseConfirm : t.coach[pausedText(flag)]}
      </Text>
      {inForce.includes("emergency") && <Text style={styles.numbers}>{t.coach.emergencyNumbers}</Text>}
      {inForce.includes("mental_health") && <Text style={styles.numbers}>{t.coach.crisisNumbers}</Text>}
      <ErrorBanner message={error} />
      {confirming ? (
        <>
          <Button
            label={t.coach.releaseYes}
            accessibilityHint={t.coach.releaseConfirm}
            busy={busy}
            onPress={() => void go()}
          />
          <Button
            variant="secondary"
            label={t.cancel}
            accessibilityHint={t.coach.releaseConfirm}
            disabled={busy}
            onPress={() => setConfirming(false)}
          />
        </>
      ) : (
        <Button
          variant="secondary"
          label={needsDoctor(flag) ? t.coach.releaseDoctor : crisis ? t.coach.releaseCrisis : t.coach.releaseOther}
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
  numbers: { fontSize: font.body, fontWeight: "700", color: colors.text },
});
