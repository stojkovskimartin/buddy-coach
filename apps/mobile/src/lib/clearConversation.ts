import { useState } from "react";
import { AccessibilityInfo, Alert } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "./session";

/** Deletes the conversation with the coach after a question: on the coach screen, and in Settings,
 * where it also works without the health-data consent. */
export function useClearConversation(onCleared: () => void) {
  const { api } = useSession();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function clear() {
    setBusy(true);
    setError(null);
    try {
      await api.clearCoachConversation();
      AccessibilityInfo.announceForAccessibility(t.coach.cleared); // the messages just disappear
      onCleared();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const ask = () =>
    Alert.alert(t.coach.clear, t.coach.clearConfirm, [
      { text: t.cancel, style: "cancel" },
      { text: t.delete, style: "destructive", onPress: () => void clear() },
    ]);

  return { ask, busy, error };
}
