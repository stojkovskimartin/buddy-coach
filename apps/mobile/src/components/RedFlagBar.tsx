import type { RedFlag } from "@buddy/api-client";
import { tapGuard } from "@buddy/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage } from "../lib/session";
import { font, space, themed } from "../theme";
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

/** Says that the coach pauses because of a red flag, with the button to go on, like the web's. The
 * numbers to call are at the top of the screen, always; an emergency and a crisis are each
 * released on its own, and their buttons ask once more. A tap right after the bar appeared or changed
 * counts for nothing, except with a screen reader, which never presses by accident. */
export function RedFlagBar({
  flag,
  release,
  style,
}: {
  flag: RedFlag;
  release: () => Promise<void>;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emergency = flag.safety_category === "emergency";
  const crisis = flag.safety_category === "mental_health";
  const question = crisis ? s.safeQuestion : t.coach.releaseConfirm;
  const [guard] = useState(() => tapGuard(() => performance.now()));
  useLayoutEffect(() => guard.changed(), [guard, confirming, flag.turn_id, flag.safety_category]);
  const reader = useRef(false);
  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(
      (on) => (reader.current = on),
      () => undefined,
    );
    const changes = AccessibilityInfo.addEventListener("screenReaderChanged", (on) => (reader.current = on));
    return () => changes.remove();
  }, []);
  const meant = (action: () => void) => () => {
    if (reader.current || !guard.early()) action();
  };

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
        {confirming ? question : t.coach[pausedText(flag)]}
      </Text>
      <ErrorBanner message={error} />
      {confirming ? (
        <>
          <Button
            label={crisis ? s.safeYes : t.coach.releaseYes}
            accessibilityHint={question}
            busy={busy}
            onPress={meant(() => void go())}
          />
          <Button
            variant="secondary"
            label={t.cancel}
            accessibilityHint={question}
            disabled={busy}
            onPress={() => setConfirming(false)}
          />
        </>
      ) : (
        <Button
          variant="secondary"
          label={needsDoctor(flag) ? t.coach.releaseDoctor : crisis ? t.coach.releaseCrisis : t.coach.releaseOther}
          busy={busy}
          onPress={meant(() => (emergency || crisis ? setConfirming(true) : void go()))}
        />
      )}
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  bar: { gap: space.sm },
  text: { fontSize: font.body, color: colors.text },
}));
