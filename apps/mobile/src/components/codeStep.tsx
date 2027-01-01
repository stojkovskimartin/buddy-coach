/** Pieces shared by the steps that take a code: confirming the address after sign-up, setting a
 * new password, and the second step of two-step login. */
import { ApiError, type MfaMethod, type MfaRequired } from "@buddy/api-client";
import { formatMoment } from "@buddy/shared";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";
import { font, space, themed } from "../theme";
import { Button, ErrorBanner, Field } from "./ui";

/** Same rule as the API: 10 to 128 characters. */
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 128;

/** The server sends a new code at most once a minute (ADR-0011). */
export const RESEND_WAIT_SECONDS = 60;

/** Seconds left of a wait, from its end time (right even after the app was in the background);
 * `start` begins a new wait. */
export function useCountdown(initialSeconds = 0): [number, (seconds: number) => void] {
  const [until, setUntil] = useState(() => Date.now() + initialSeconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const running = left > 0;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  const start = useCallback((seconds: number) => {
    const at = Date.now();
    setNow(at);
    setUntil(at + seconds * 1000);
  }, []);
  return [left, start];
}

/** Seconds to wait after too many attempts (429), or null for any other failure. */
export function retryAfter(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 429) return null;
  return error.retryAfter ?? RESEND_WAIT_SECONDS;
}

/** A 6-digit code (from the e-mail, or the authenticator app with its own `label`); anything but
 * digits is dropped while typing. */
export function CodeField({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (code: string) => void;
  label?: string;
}) {
  const { t } = useI18n();
  return (
    <Field
      label={label ?? t.verify.code}
      keyboardType="number-pad"
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
      maxLength={6}
      value={value}
      onChangeText={(text) => onChange(text.replace(/\D/g, ""))}
    />
  );
}

/** A reset code as typed: the 6 digits from the e-mail, or the long one (like `abcde-fghij`) sent to
 * the previous address after a change. */
export function isResetCode(typed: string): boolean {
  return /^\s*([0-9]{6}|[a-z2-7]{5}[\s-]?[a-z2-7]{5})\s*$/i.test(typed);
}

/** The code of a password reset: six digits, or the long one that undoes a change of the address.
 * Letters and digits for everybody, so the field tells nothing about the address; without a letter
 * anything but digits is dropped while typing. */
export function ResetCodeField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { t } = useI18n();
  return (
    <Field
      label={t.verify.code}
      keyboardType="numbers-and-punctuation"
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
      maxLength={16}
      value={value}
      onChangeText={(text) => onChange(/[a-z]/i.test(text) ? text : text.replace(/\D/g, ""))}
    />
  );
}

/** Asks for a new code; disabled while `wait` seconds remain. */
export function ResendButton({ wait, onResend }: { wait: number; onResend: () => void }) {
  const { t } = useI18n();
  return (
    <Button
      variant="secondary"
      label={wait > 0 ? t.verify.resendIn(wait) : t.verify.resend}
      onPress={onResend}
      disabled={wait > 0}
    />
  );
}

/**
 * The second step of a login or a password reset: the code from the authenticator app, or a
 * recovery code. The `mfa_token` stays in memory only; an expired or burned step
 * (`mfa_expired`) goes back to the first step. "Lost your phone and recovery codes?" starts the
 * 7-day recovery (ADR-0018) and shows the date from which a password reset removes it.
 */
export function SecondFactor({
  challenge,
  intro,
  onSubmit,
  onExpired,
  onBack,
}: {
  challenge: MfaRequired;
  intro: string;
  onSubmit: (mfaToken: string, method: MfaMethod, code: string) => Promise<void>;
  onExpired: (message: string) => void;
  onBack: () => void;
}) {
  const styles = useStyles();
  const { t } = useI18n();
  const [lost, setLost] = useState(false);
  const [method, setMethod] = useState<MfaMethod>("totp");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  const recovery = method === "recovery_code";
  const ready = recovery ? code.trim().length >= 10 : code.length === 6;

  async function submit() {
    setError(null);
    setBusy(true);
    try {
      await onSubmit(challenge.mfa_token, method, code);
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.code === "mfa_expired") {
        onExpired(t.mfa.expired);
        return;
      }
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(e instanceof ApiError && e.code === "invalid_code" ? t.mfa.wrongCode : errorMessage(e));
      setCode("");
    }
  }

  if (lost)
    return (
      <LostPhone mfaToken={challenge.mfa_token} onExpired={onExpired} onBack={() => setLost(false)} onDone={onBack} />
    );

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.mfa.title}
      </Text>
      <Text style={styles.subtitle}>{recovery ? t.mfa.recoveryText : intro}</Text>
      {recovery ? (
        <Field
          label={t.mfa.recoveryCode}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          maxLength={32}
          value={code}
          onChangeText={setCode}
        />
      ) : (
        <CodeField label={t.mfa.appCode} value={code} onChange={setCode} />
      )}
      <ErrorBanner message={error} />
      <Button
        label={wait > 0 ? t.verify.retryIn(wait) : t.mfa.confirm}
        onPress={() => void submit()}
        disabled={!ready || wait > 0}
        busy={busy}
      />
      {(challenge.methods?.includes("recovery_code") ?? true) && (
        <Button
          variant="secondary"
          label={recovery ? t.mfa.useApp : t.mfa.useRecovery}
          onPress={() => {
            setMethod(recovery ? "totp" : "recovery_code");
            setCode("");
            setError(null);
          }}
        />
      )}
      <Button variant="secondary" label={t.mfa.lostLink} onPress={() => setLost(true)} />
      <Button variant="secondary" label={t.verify.back} onPress={onBack} />
    </View>
  );
}

/** The phone and the recovery codes are lost: start the 7-day wait, then show its date. */
function LostPhone({
  mfaToken,
  onExpired,
  onBack,
  onDone,
}: {
  mfaToken: string;
  onExpired: (message: string) => void;
  onBack: () => void;
  /** After starting: the step is used up, so leave it. */
  onDone: () => void;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [eligibleAt, setEligibleAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setError(null);
    setBusy(true);
    try {
      setEligibleAt(await api.startMfaRecovery(mfaToken));
    } catch (e) {
      if (e instanceof ApiError && e.code === "mfa_expired") {
        onExpired(t.mfa.expired);
        return;
      }
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const when = eligibleAt ? new Date(eligibleAt) : null;
  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t.mfa.lostTitle}
      </Text>
      {when ? (
        <Text accessibilityLiveRegion="polite" style={styles.body}>
          {when.getTime() <= Date.now()
            ? t.mfa.lostReady
            : t.mfa.lostPending(formatMoment(when, locale))}
        </Text>
      ) : (
        <>
          <Text style={styles.subtitle}>{t.mfa.lostText}</Text>
          <ErrorBanner message={error} />
          <Button label={t.mfa.lostStart} busy={busy} onPress={() => void start()} />
        </>
      )}
      <Button
        variant="secondary"
        label={when ? t.verify.back : t.mfa.lostBack}
        onPress={when ? onDone : onBack}
      />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  form: { padding: space.xl, gap: space.md },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.primary },
  subtitle: { fontSize: font.body, color: colors.muted, marginBottom: space.sm },
  body: { fontSize: font.body, color: colors.text },
}));
