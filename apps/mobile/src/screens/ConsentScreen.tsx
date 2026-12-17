import { useEffect, useState } from "react";
import { BackHandler, ScrollView, StyleSheet, Text } from "react-native";

import { Button, ErrorBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { saveInProfile } from "../i18n/LanguageSwitch";
import { errorMessage, useSession } from "../lib/session";
import { colors, font, space } from "../theme";
import { SettingsScreen } from "./SettingsScreen";

/**
 * Shown in place of the tabs whenever the server refuses a call for want of the health-data
 * consent (403 `consent_required`, purpose `health_data`): agree, and the tabs load again; or log
 * out; or open Settings to download the data, delete the account or read the privacy notice
 * (giving the health-data consent there works too). Android's back button closes Settings.
 */
export function ConsentScreen() {
  const { api, healthConsentChanged, logout } = useSession();
  const { t, locale } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);

  useEffect(() => {
    if (!settings) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      setSettings(false);
      return true;
    });
    return () => subscription.remove();
  }, [settings]);

  async function agree() {
    setBusy(true);
    setError(null);
    try {
      const updated = await api.setConsent("health_data", true);
      healthConsentChanged(updated.current);
      // A language chosen while the profile was refused is saved now, so the coach follows it.
      if (updated.current) void saveInProfile(api, locale);
    } catch (e) {
      setError(errorMessage(e, locale));
      setBusy(false);
    }
  }

  if (settings) return <SettingsScreen onClose={() => setSettings(false)} />;

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.consentScreen.title}
      </Text>
      <Text style={styles.text}>{t.consentScreen.text}</Text>
      <Text style={styles.text}>{t.consentScreen.kept}</Text>
      <ErrorBanner message={error} />
      <Button label={t.consentScreen.agree} busy={busy} onPress={() => void agree()} />
      <Text style={styles.muted}>{t.consentScreen.instead}</Text>
      <Button label={t.consentScreen.settings} variant="secondary" disabled={busy} onPress={() => setSettings(true)} />
      <Button label={t.consentScreen.logOut} variant="secondary" disabled={busy} onPress={() => void logout()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.lg, gap: space.md },
  title: { fontSize: font.title, fontWeight: "700", color: colors.text },
  text: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
});
