/** Pieces shared by the login, sign-up, e-mail confirmation and password reset steps. */
import { ApiError } from "@buddy/api-client";
import { useCallback, useEffect, useId, useState } from "react";

import { failure, useI18n, type TextPick } from "../i18n";

/** Same rule as the API: 10 to 128 characters. */
export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 128;

/** The server sends a new code at most once a minute (ADR-0011). */
export const RESEND_WAIT_SECONDS = 60;

/** Seconds left of a wait, from its end time (right even when a background tab slows timers);
 * `start` begins a new wait. */
export function useCountdown(initialSeconds = 0): [number, (seconds: number) => void] {
  const [until, setUntil] = useState(() => Date.now() + initialSeconds * 1000);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const running = left > 0;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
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

/** The text of a failure of a form with an e-mail address. The server checks an address more
 * closely than the browser ("ana@home" passes there); the other fields are checked before sending. */
export function addressFailure(error: unknown): TextPick {
  if (error instanceof ApiError && error.code === "invalid_request") return ({ t }) => t.fields.email;
  return failure(error);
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
    <label>
      {label ?? t.verify.code}
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ""))}
      />
    </label>
  );
}

/** The code of a password reset: six digits, or the long one that undoes a change of the address.
 * Letters and digits for everybody, so the field tells nothing about the address; without a letter
 * anything but digits is dropped while typing. */
export function ResetCodeField({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const { t } = useI18n();
  return (
    <label>
      {t.verify.code}
      <input
        autoComplete="one-time-code"
        autoCapitalize="none"
        spellCheck={false}
        pattern="\s*([0-9]{6}|[A-Za-z2-7]{5}[\s\-]?[A-Za-z2-7]{5})\s*"
        maxLength={16}
        required
        value={value}
        onChange={(e) => onChange(/[a-z]/i.test(e.target.value) ? e.target.value : e.target.value.replace(/\D/g, ""))}
      />
    </label>
  );
}

/** Asks for a new code; disabled while `wait` seconds remain. */
export function ResendButton({ wait, onResend }: { wait: number; onResend: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" className="ghost" disabled={wait > 0} onClick={onResend}>
      {wait > 0 ? t.verify.resendIn(wait) : t.verify.resend}
    </button>
  );
}

/** A password input with a show/hide toggle. A new password gets the sign-up rules and a hint. */
export function PasswordField({
  label,
  value,
  onChange,
  isNew,
}: {
  label: string;
  value: string;
  onChange: (password: string) => void;
  isNew: boolean;
}) {
  const { t } = useI18n();
  const hintId = useId();
  const [shown, setShown] = useState(false);
  return (
    <>
      <div className="password-field">
        <label>
          {label}
          <input
            type={shown ? "text" : "password"}
            autoComplete={isNew ? "new-password" : "current-password"}
            minLength={isNew ? MIN_PASSWORD : 1}
            maxLength={MAX_PASSWORD}
            required
            aria-describedby={isNew ? hintId : undefined}
            value={value}
            onChange={(e) => onChange(e.target.value)}
          />
        </label>
        <button type="button" className="ghost reveal" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
          {t.login.showPassword}
        </button>
      </div>
      {isNew && (
        <p id={hintId} className="muted small">
          {t.login.passwordHint(MIN_PASSWORD)}
        </p>
      )}
    </>
  );
}
