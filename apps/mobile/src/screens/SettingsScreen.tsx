import { ApiError, type Consent, type ConsentPurpose, type Profile } from "@buddy/api-client";
import { UNIT_SYSTEMS, formatDate, localToday } from "@buddy/shared";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import {
  AccessibilityInfo,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RemindersCard } from "../components/RemindersCard";
import { SecurityCard } from "../components/SecurityCard";
import { Button, Card, Choices, ErrorBanner, Field, InfoBanner, Switch } from "../components/ui";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { useClearConversation } from "../lib/clearConversation";
import { saveAndShareFile } from "../lib/exportFile";
import { findConsent, recipientLabel, useConsents, useRecognitionStatus } from "../lib/recognition";
import { errorMessage, useSession, webBaseUrl } from "../lib/session";
import { THEMES, TOUCH_TARGET, font, radius, space, setTheme, themed, useTheme } from "../theme";
import { setUnits, useUnits } from "../units";

/**
 * The phone's Settings, like the web's: language, theme, this phone's reminders, the health-data,
 * AI coach and food-photo consents, the account's security, a copy of all data, deleting the account
 * and the privacy notice. Opened from Today, from the profile and from the consent screen (so data can be
 * downloaded or the account deleted without agreeing). `onClose` goes back to where it was opened.
 */
export function SettingsScreen({
  onClose,
  onProfileSaved,
  onConversationCleared,
}: {
  onClose: () => void;
  /** Gets the profile after the language switch saved the new language in it. */
  onProfileSaved?: (profile: Profile) => void;
  /** After the conversation with the coach was deleted here. */
  onConversationCleared?: (() => void) | undefined;
}) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const units = useUnits();
  const { healthConsent } = useSession();
  const heading = useRef<ComponentRef<typeof Text>>(null);

  // The screen replaces the one it was opened from: the screen reader starts at its heading.
  useEffect(() => {
    if (heading.current) AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
  }, []);

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.fill}>
      <ScrollView contentContainerStyle={styles.screen} keyboardShouldPersistTaps="handled">
        <Button variant="secondary" label={t.settings.back} onPress={onClose} />
        <Text ref={heading} accessibilityRole="header" style={styles.title}>
          {t.settings.title}
        </Text>
        <Card>
          <Text accessibilityRole="header" style={styles.heading}>
            {t.language}
          </Text>
          <LanguageSwitch onProfileSaved={onProfileSaved} />
        </Card>
        <Card>
          <Choices
            label={t.theme}
            options={THEMES.map((value) => ({ value, label: t.themes[value] }))}
            value={theme}
            onChange={setTheme}
          />
        </Card>
        <Card>
          <Choices
            label={s.unitsLabel}
            options={UNIT_SYSTEMS.map((value) => ({ value, label: s.unitSystemLabels[value] }))}
            value={units}
            onChange={setUnits}
          />
          <Text style={styles.muted}>{s.unitsNote}</Text>
        </Card>
        {healthConsent !== false && <RemindersCard />}
        <PrivacyCard onConversationCleared={onConversationCleared} />
        <SecurityCard />
        <ExportCard />
        <DeleteCard />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** Opens a page of the web app in the browser; says where it is when no browser opens. */
function useWebLink() {
  const { t } = useI18n();
  const [failed, setFailed] = useState<string | null>(null);
  async function open(path: string) {
    setFailed(null);
    let url: string | null = null;
    try {
      url = `${webBaseUrl()}${path}`;
      await Linking.openURL(url);
    } catch (e) {
      setFailed(url ? t.settings.linkFailed(url) : errorMessage(e));
    }
  }
  return { open, failed };
}

/** One consent as a switch with the line under it (when it was given, or what "off" means). */
function ConsentSwitch({
  label,
  value,
  disabled,
  onChange,
  note,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
  note: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.consent}>
      <View style={styles.switchRow}>
        <Text style={[styles.body, styles.switchLabel]} accessible={false} importantForAccessibility="no">
          {label}
        </Text>
        <Switch
          accessibilityRole="switch"
          accessibilityLabel={label}
          accessibilityHint={note}
          accessibilityState={{ checked: value, disabled }}
          value={value}
          disabled={disabled}
          onValueChange={onChange}
        />
      </View>
      <Text style={styles.muted}>{note}</Text>
    </View>
  );
}

/** The health-data, AI coach and food-photo consents, deleting the conversation with the coach (also
 * without any consent) and the privacy notice, as on the web.
 * Withdrawing the health-data consent asks first; the consent screen then takes over. The
 * food-photo switch shows where the server recognises food, or while the consent is given (so it
 * can always be withdrawn). */
function PrivacyCard({ onConversationCleared }: { onConversationCleared: (() => void) | undefined }) {
  const styles = useStyles();
  const { t, locale } = useI18n();
  const v = t.settings;
  const status = useRecognitionStatus();
  const { consents, error: loadError, set } = useConsents();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const link = useWebLink();
  const [cleared, setCleared] = useState(false);
  const clear = useClearConversation(() => {
    setCleared(true);
    onConversationCleared?.();
  });

  // The question appears below the switch: the screen reader reads it out at once.
  useEffect(() => {
    if (confirmWithdraw) AccessibilityInfo.announceForAccessibility(v.healthConfirm);
  }, [confirmWithdraw, v.healthConfirm]);

  const health = findConsent(consents, "health_data");
  const ai = findConsent(consents, "ai_coach");
  const photos = findConsent(consents, "food_photos_ai");
  const on = (c: Consent | undefined) => c?.current === true;
  const given = (c: Consent | undefined, off: string) =>
    on(c) && c?.changed_at ? v.given(formatDate(new Date(c.changed_at), locale, "medium")) : off;

  async function toggle(purpose: ConsentPurpose, granted: boolean) {
    setBusy(true);
    setError(null);
    try {
      await set(purpose, granted);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {v.privacyTitle}
      </Text>
      <ErrorBanner message={error ?? loadError} />
      {consents && (
        <>
          <ConsentSwitch
            label={v.healthLabel}
            value={on(health)}
            disabled={busy || confirmWithdraw}
            onChange={(granted) => (granted ? void toggle("health_data", true) : setConfirmWithdraw(true))}
            note={given(health, v.healthOff)}
          />
          {confirmWithdraw && (
            <View accessibilityRole="alert" style={styles.confirm}>
              <Text style={styles.body}>{v.healthConfirm}</Text>
              <Button
                variant="danger"
                label={v.healthWithdraw}
                disabled={busy}
                onPress={() => {
                  setConfirmWithdraw(false);
                  void toggle("health_data", false);
                }}
              />
              <Button variant="secondary" label={t.cancel} disabled={busy} onPress={() => setConfirmWithdraw(false)} />
            </View>
          )}
          <ConsentSwitch
            label={v.aiLabel}
            value={on(ai)}
            disabled={busy}
            onChange={(granted) => void toggle("ai_coach", granted)}
            note={`${given(ai, v.aiOff)} ${v.aiRecipient(recipientLabel(consents.ai_recipient, t))}`}
          />
          {(status?.enabled || on(photos)) && (
            <ConsentSwitch
              label={v.photosLabel}
              value={on(photos)}
              disabled={busy}
              onChange={(granted) => void toggle("food_photos_ai", granted)}
              note={
                given(photos, v.photosOff) +
                (status?.provider_label ? ` ${v.photosRecipient(recipientLabel(status.provider_label, t))}` : "")
              }
            />
          )}
        </>
      )}
      <ErrorBanner message={clear.error} />
      <Button
        variant="secondary"
        label={v.clearCoach}
        busy={clear.busy}
        onPress={() => {
          setCleared(false);
          clear.ask();
        }}
      />
      <InfoBanner message={cleared ? t.coach.cleared : null} />
      <Pressable
        accessibilityRole="link"
        accessibilityHint={v.opensBrowser}
        onPress={() => void link.open("/privacy")}
        style={styles.link}
      >
        <Text style={styles.linkText}>{v.noticeLink}</Text>
      </Pressable>
      <InfoBanner message={link.failed} />
    </Card>
  );
}

/** All data and full-size photos as one ZIP file, saved to cache and handed to the phone's share
 * menu. When sharing is unavailable or fails locally, offers the web app's Settings instead. */
function ExportCard() {
  const styles = useStyles();
  const { api } = useSession();
  const { t } = useI18n();
  const v = t.settings;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareUnavailable, setShareUnavailable] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const link = useWebLink();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  async function download() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setShareUnavailable(false);
    try {
      let zip: Blob;
      try {
        zip = await api.exportArchive();
      } catch (e) {
        if (mountedRef.current) setError(errorMessage(e));
        return;
      }
      if (!mountedRef.current) return;
      try {
        const shared = await saveAndShareFile(zip, `buddy-coach-export-${localToday()}.zip`);
        if (!shared && mountedRef.current) setShareUnavailable(true);
      } catch {
        if (mountedRef.current) setShareUnavailable(true);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {v.exportTitle}
      </Text>
      <Text style={styles.muted}>{v.exportText}</Text>
      <ErrorBanner message={error} />
      <Button
        variant="secondary"
        label={busy ? v.exporting : v.exportButton}
        busy={busy}
        onPress={() => void download()}
      />
      {shareUnavailable && (
        <>
          <InfoBanner message={v.exportUnavailable} />
          <Button variant="secondary" label={v.openWebSettings} onPress={() => void link.open("/settings")} />
          <InfoBanner message={link.failed} />
        </>
      )}
    </Card>
  );
}

/** Deletes the account with the password after a confirmation tick; the session then ends, the
 * stored tokens are removed and the login screen says so. */
function DeleteCard() {
  const styles = useStyles();
  const { deleteAccount, logout } = useSession();
  const { t } = useI18n();
  const v = t.settings;
  const [password, setPassword] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteAccount(password); // on success the login screen takes over
    } catch (e) {
      if (e instanceof ApiError && e.status >= 500) {
        // The server may have deleted part of it: end the session and say to check by logging in.
        await logout("deleteFailed");
        return;
      }
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {v.deleteTitle}
      </Text>
      <Text style={styles.body}>{v.deleteText}</Text>
      <View accessibilityRole="list">
        {v.deleteItems.map((item) => (
          <Text key={item} style={styles.body}>
            {`• ${item}`}
          </Text>
        ))}
      </View>
      <Text style={styles.muted}>{v.deleteHint}</Text>
      <Field
        label={v.deletePassword}
        secureTextEntry
        autoComplete="current-password"
        textContentType="password"
        value={password}
        onChangeText={setPassword}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={v.deleteConfirm}
        accessibilityState={{ checked: confirmed }}
        onPress={() => setConfirmed((value) => !value)}
        style={styles.check}
      >
        <View style={[styles.box, confirmed && styles.boxChecked]}>
          {confirmed && <Text style={styles.tick}>✓</Text>}
        </View>
        <Text style={styles.checkText}>{v.deleteConfirm}</Text>
      </Pressable>
      <ErrorBanner message={error} />
      <Button
        variant="danger"
        label={busy ? v.deleting : v.deleteButton}
        busy={busy}
        disabled={!confirmed || !password}
        onPress={() => void submit()}
      />
    </Card>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  consent: { gap: space.xs },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  switchLabel: { flexShrink: 1 },
  confirm: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSurface,
  },
  link: { minHeight: TOUCH_TARGET, justifyContent: "center" },
  linkText: { fontSize: font.body, color: colors.primary, textDecorationLine: "underline" },
  check: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: TOUCH_TARGET },
  box: {
    width: 24,
    height: 24,
    borderRadius: radius.sm / 2,
    borderWidth: 2,
    borderColor: colors.muted,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
  tick: { color: colors.primaryText, fontWeight: "700" },
  checkText: { flex: 1, fontSize: font.small, color: colors.text },
}));
