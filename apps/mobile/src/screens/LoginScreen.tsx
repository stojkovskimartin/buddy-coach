import { ApiError, type MfaRequired } from "@buddy/api-client";
import { useState } from "react";
import { KeyboardAvoidingView, Pressable, StyleSheet, Text, View } from "react-native";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  CodeField,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  RESEND_WAIT_SECONDS,
  ResendButton,
  ResetCodeField,
  SecondFactor,
  isResetCode,
  retryAfter,
  useCountdown,
} from "../components/codeStep";
import { Button, ErrorBanner, Field, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { LanguageSwitch } from "../i18n/LanguageSwitch";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";

export function LoginScreen() {
  const styles = useStyles();
  const { login, completeMfa, register, expired, notice } = useSession();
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
  const [forgot, setForgot] = useState(false);
  const [passwordReset, setPasswordReset] = useState(false);
  /** The password was right and the account has two-step login: the second step comes next. */
  const [challenge, setChallenge] = useState<MfaRequired | null>(null);

  const registering = mode === "register";
  const passwordTooShort = registering && password.length < MIN_PASSWORD_LENGTH;
  const canSubmit =
    email.trim().length > 0 && password.length > 0 && !passwordTooShort && (!registering || consent);

  async function submit() {
    setError(null);
    setPasswordReset(false);
    setBusy(true);
    try {
      if (registering) {
        await register(email.trim(), password, consent, locale);
        setVerifying("sent");
      } else {
        const step = await login(email.trim(), password);
        if (step.status === "mfa_required") setChallenge(step);
      }
    } catch (e) {
      if (e instanceof ApiError && e.code === "email_not_verified") setVerifying("unverified");
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (forgot) {
    return (
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.screen}>
        <ForgotPassword
          initialEmail={email.trim()}
          onBack={() => setForgot(false)}
          onDone={(address) => {
            setForgot(false);
            setEmail(address);
            setPassword("");
            setPasswordReset(true);
          }}
        />
      </KeyboardAvoidingView>
    );
  }

  if (challenge) {
    return (
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top} style={styles.screen}>
        <SecondFactor
          challenge={challenge}
          intro={t.mfa.text}
          onSubmit={(token, method, code) => completeMfa(token, method, code)}
          onExpired={(message) => {
            setChallenge(null);
            setError(message);
          }}
          onBack={() => setChallenge(null)}
        />
      </KeyboardAvoidingView>
    );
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
        <InfoBanner
          message={
            passwordReset
              ? t.reset.done
              : notice === "mfaChanged"
                ? t.security.loggedOut
                : notice === "accountDeleted"
                  ? t.settings.accountDeleted
                  : notice === "deleteFailed"
                    ? t.settings.deleteFailed
                    : expired
                      ? t.login.expired
                      : null
          }
        />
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
        {!registering && (
          <Button
            variant="secondary"
            label={t.reset.link}
            onPress={() => {
              setError(null);
              setPasswordReset(false);
              setForgot(true);
            }}
          />
        )}
        <Button
          variant="secondary"
          label={registering ? t.login.haveAccount : t.login.newAccount}
          onPress={() => {
            setError(null);
            setPasswordReset(false);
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
  const styles = useStyles();
  const { api, verify } = useSession();
  const { t, locale } = useI18n();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  // After a sign-up a code was just sent; after a login none was.
  const [resendWait, startResendWait] = useCountdown(reason === "sent" ? RESEND_WAIT_SECONDS : 0);

  async function confirm() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      await verify(email, code, password);
    } catch (e) {
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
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
      startResendWait(RESEND_WAIT_SECONDS);
    } catch (e) {
      startResendWait(retryAfter(e) ?? 0);
      setError(errorMessage(e));
    }
  }

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.verify.title}
      </Text>
      <Text style={styles.subtitle}>{reason === "sent" ? t.verify.sent(email) : t.verify.unverified}</Text>
      <CodeField value={code} onChange={setCode} />
      <InfoBanner message={info} />
      <ErrorBanner message={error} />
      <Button
        label={wait > 0 ? t.verify.retryIn(wait) : t.verify.confirm}
        onPress={() => void confirm()}
        disabled={code.length !== 6 || wait > 0}
        busy={busy}
      />
      <ResendButton wait={resendWait} onResend={() => void resend()} />
      <Button variant="secondary" label={t.verify.back} onPress={onBack} />
    </View>
  );
}

/**
 * A forgotten password: the e-mail address, then the e-mailed code with a new password. The first
 * step answers the same whether or not the address has an account. Address, code and password
 * stay in memory only.
 */
export function ForgotPassword({
  initialEmail,
  onBack,
  onDone,
}: {
  initialEmail: string;
  onBack: () => void;
  /** The password is set; every session was ended, so the user logs in again. */
  onDone: (email: string) => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [email, setEmail] = useState(initialEmail);
  /** Where the code comes from: just asked for, or from an e-mail of before. */
  const [code, setCode] = useState<"sent" | "had" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  const address = email.trim();

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await api.forgotPassword(address, locale);
      setCode("sent");
    } catch (e) {
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (code)
    return (
      <ResetPassword email={address} justSent={code === "sent"} onBack={onBack} onDone={() => onDone(address)} />
    );

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.reset.title}
      </Text>
      <Text style={styles.subtitle}>{t.reset.text}</Text>
      <Field
        label={t.login.email}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="emailAddress"
        value={email}
        onChangeText={setEmail}
      />
      <ErrorBanner message={error} />
      <Button
        label={wait > 0 ? t.verify.retryIn(wait) : t.reset.send}
        onPress={() => void submit()}
        disabled={address.length === 0 || wait > 0}
        busy={busy}
      />
      <Button
        variant="secondary"
        label={t.reset.haveCode}
        disabled={address.length === 0}
        onPress={() => setCode("had")}
      />
      <Button variant="secondary" label={t.verify.back} onPress={onBack} />
    </View>
  );
}

/** The code from the e-mail and the new password, under the same rules as at sign-up. */
function ResetPassword({
  email,
  justSent,
  onBack,
  onDone,
}: {
  email: string;
  justSent: boolean;
  onBack: () => void;
  onDone: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  const [resendWait, startResendWait] = useCountdown(justSent ? RESEND_WAIT_SECONDS : 0);
  const tooShort = password.length < MIN_PASSWORD_LENGTH;
  /** The e-mailed code was right (and is used up); with two-step login the app's code comes next. */
  const [challenge, setChallenge] = useState<MfaRequired | null>(null);

  async function save() {
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const step = await api.resetPassword(email, code, password);
      if (step.status === "mfa_required") {
        setChallenge(step);
        setBusy(false);
        return;
      }
      onDone();
    } catch (e) {
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setInfo(null);
    try {
      await api.forgotPassword(email, locale);
      setInfo(t.reset.resent);
      startResendWait(RESEND_WAIT_SECONDS);
    } catch (e) {
      startResendWait(retryAfter(e) ?? 0);
      setError(errorMessage(e));
    }
  }

  if (challenge) {
    return (
      <SecondFactor
        challenge={challenge}
        intro={t.mfa.resetText}
        onSubmit={async (token, method, mfaCode) => {
          await api.resetPasswordMfa(token, method, mfaCode);
          onDone();
        }}
        onExpired={(message) => {
          // The e-mailed code is used up: ask for a new one.
          setChallenge(null);
          setCode("");
          setError(message);
        }}
        onBack={onBack}
      />
    );
  }

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.verify.title}
      </Text>
      <Text style={styles.subtitle}>{justSent ? t.reset.sent(email) : t.reset.haveCodeText(email)}</Text>
      <ResetCodeField value={code} onChange={setCode} />
      <Field
        label={t.reset.newPassword}
        secureTextEntry
        maxLength={MAX_PASSWORD_LENGTH}
        accessibilityHint={t.login.passwordHint(MIN_PASSWORD_LENGTH)}
        autoComplete="new-password"
        textContentType="newPassword"
        value={password}
        onChangeText={setPassword}
      />
      {tooShort && password.length > 0 && (
        <Text style={styles.hint}>{t.login.passwordHint(MIN_PASSWORD_LENGTH)}</Text>
      )}
      <InfoBanner message={info} />
      <ErrorBanner message={error} />
      <Button
        label={wait > 0 ? t.verify.retryIn(wait) : t.reset.save}
        onPress={() => void save()}
        disabled={!isResetCode(code) || tooShort || wait > 0}
        busy={busy}
      />
      <ResendButton wait={resendWait} onResend={() => void resend()} />
      <Button variant="secondary" label={t.verify.back} onPress={onBack} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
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
}));
