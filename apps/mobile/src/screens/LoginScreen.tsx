import { ApiError } from "@buddy/api-client";
import { useState } from "react";
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from "react-native";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, ErrorBanner, Field, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, space } from "../theme";

/** Same rule as the API: 10 to 128 characters. */
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

export function LoginScreen() {
  const { login, register, expired } = useSession();
  const insets = useSafeAreaInsets();
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once a code is on its way (sign-up) or the address still needs confirming (login). */
  const [verifying, setVerifying] = useState<"sent" | "unverified" | null>(null);

  const registering = mode === "register";
  const passwordTooShort = registering && password.length < MIN_PASSWORD_LENGTH;
  const canSubmit =
    email.trim().length > 0 && password.length > 0 && !passwordTooShort && (!registering || consent);

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      if (registering) {
        await register(email.trim(), password, consent, locale);
        setVerifying("sent");
      } else await login(email.trim(), password);
    } catch (e) {
      if (e instanceof ApiError && e.code === "email_not_verified") setVerifying("unverified");
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (verifying) {
    return (
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.screen}>
        <VerifyEmail
          email={email.trim()}
          password={password}
          reason={verifying}
          onBack={() => {
            setVerifying(null);
            setMode("login");
            setError(null);
          }}
        />
      </KeyboardAvoidingView>
    );
  }

  return (
    <KeyboardAvoidingView
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.screen}
    >
      <View style={styles.form}>
        <Text accessibilityRole="header" style={styles.title}>
          Buddy Coach
        </Text>
        <Text style={styles.subtitle}>
          {registering ? t.login.create : t.login.welcome}
        </Text>
        <InfoBanner message={expired ? t.login.expired : null} />
        <Field
          label={t.login.email}
          autoCapitalize="none"
          autoComplete="email"
          keyboardType="email-address"
          textContentType="emailAddress"
          value={email}
          onChangeText={setEmail}
        />
        <Field
          label={t.login.password}
          secureTextEntry
          maxLength={MAX_PASSWORD_LENGTH}
          accessibilityHint={
            registering ? t.login.passwordHint(MIN_PASSWORD_LENGTH) : undefined
          }
          autoComplete={registering ? "new-password" : "current-password"}
          textContentType={registering ? "newPassword" : "password"}
          value={password}
          onChangeText={setPassword}
        />
        {passwordTooShort && password.length > 0 && (
          <Text style={styles.hint}>{t.login.passwordHint(MIN_PASSWORD_LENGTH)}</Text>
        )}
        {registering && (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: consent }}
            onPress={() => setConsent((c) => !c)}
            style={styles.consent}
          >
            <View style={[styles.box, consent && styles.boxChecked]}>
              {consent && <Text style={styles.tick}>✓</Text>}
            </View>
            <Text style={styles.consentText}>{t.login.consent}</Text>
          </Pressable>
        )}
        <ErrorBanner message={error} />
        <Button
          label={registering ? t.login.createButton : t.login.logIn}
          onPress={() => void submit()}
          disabled={!canSubmit}
          busy={busy}
        />
        <Button
          variant="secondary"
          label={registering ? t.login.haveAccount : t.login.newAccount}
          onPress={() => {
            setError(null);
            setMode(registering ? "login" : "register");
          }}
        />
        <LanguageSwitch />
      </View>
    </KeyboardAvoidingView>
  );
}

/** Enter the 6-digit code from the e-mail; with the password from the sign-up or login form
 * before it (kept in memory only), a correct code logs in. The step is reached only from those
 * forms, so the password is always known: after reopening the app, logging in leads here again. */
function VerifyEmail({
  email,
  password,
  reason,
  onBack,
}: {
  email: string;
  password: string;
  reason: "sent" | "unverified";
  onBack: () => void;
}) {
  const { api, verify } = useSession();
  const { t, locale } = useI18n();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await verify(email, code, password);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setInfo(null);
    try {
      await api.resendVerification(email, locale);
      setInfo(t.verify.resent);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.verify.title}
      </Text>
      <Text style={styles.subtitle}>{reason === "sent" ? t.verify.sent(email) : t.verify.unverified}</Text>
      <Field
        label={t.verify.code}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        value={code}
        onChangeText={(text) => setCode(text.replace(/\D/g, ""))}
      />
      <InfoBanner message={info} />
      <ErrorBanner message={error} />
      <Button label={t.verify.confirm} onPress={() => void confirm()} disabled={code.length !== 6} busy={busy} />
      <Button variant="secondary" label={t.verify.resend} onPress={() => void resend()} />
      <Button variant="secondary" label={t.verify.back} onPress={onBack} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: "center", backgroundColor: colors.background },
  form: { padding: space.xl, gap: space.md },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.primary },
  subtitle: { fontSize: font.body, color: colors.muted, marginBottom: space.sm },
  hint: { fontSize: font.small, color: colors.muted },
  consent: { flexDirection: "row", alignItems: "flex-start", gap: space.sm, minHeight: TOUCH_TARGET },
  box: {
    width: 24,
    height: 24,
    borderWidth: 2,
    borderColor: colors.muted,
    borderRadius: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  boxChecked: { backgroundColor: colors.primary, borderColor: colors.primary },
  tick: { color: colors.primaryText, fontWeight: "700" },
  consentText: { flex: 1, fontSize: font.small, color: colors.text },
});
