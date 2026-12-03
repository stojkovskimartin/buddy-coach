/** Pieces shared by the steps that take an e-mailed code: confirming the address after sign-up
 * and setting a new password. */
import { ApiError } from "@buddy/api-client";
import { useCallback, useEffect, useState } from "react";

import { useI18n } from "../i18n";
import { Button, Field } from "./ui";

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

/** The 6-digit code from the e-mail; anything but digits is dropped while typing. */
export function CodeField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { t } = useI18n();
  return (
    <Field
      label={t.verify.code}
      keyboardType="number-pad"
      autoComplete="one-time-code"
      textContentType="oneTimeCode"
      maxLength={6}
      value={value}
      onChangeText={(text) => onChange(text.replace(/\D/g, ""))}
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
