import type { MfaRequired } from "@buddy/api-client";
import { useState, type FormEvent } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";
import {
  addressFailure,
  PasswordField,
  RESEND_WAIT_SECONDS,
  ResendButton,
  ResetCodeField,
  retryAfter,
  useCountdown,
} from "./AuthParts";
import { SecondFactor } from "./SecondFactor";

/**
 * A forgotten password: the e-mail address, then the e-mailed code with a new password. The first
 * step answers the same whether or not the address has an account. Address, code and password
 * stay in this component's state: never in the URL or in storage.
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
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [email, setEmail] = useState(initialEmail);
  /** Where the code comes from: just asked for, or from an e-mail of before. */
  const [code, setCode] = useState<"sent" | "had" | null>(null);
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.forgotPassword(email, locale);
      setCode("sent");
    } catch (e) {
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(addressFailure(e));
    } finally {
      setBusy(false);
    }
  }

  if (code) return <ResetPassword email={email} justSent={code === "sent"} onBack={onBack} onDone={() => onDone(email)} />;

  return (
    <>
      <h1>{t.reset.title}</h1>
      <p className="muted">{t.reset.text}</p>
      <form onSubmit={submit} aria-label={t.reset.requestForm}>
        <label>
          {t.login.email}
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy || wait > 0} className="block">
          {busy ? t.login.busy : wait > 0 ? t.verify.retryIn(wait) : t.reset.send}
        </button>
      </form>
      <button type="button" className="ghost" disabled={!email.trim()} onClick={() => setCode("had")}>
        {t.reset.haveCode}
      </button>
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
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
  const { api } = useSession();
  const { t, locale } = useI18n();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useMessage();
  const [status, setStatus] = useMessage();
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  const [resendWait, startResendWait] = useCountdown(justSent ? RESEND_WAIT_SECONDS : 0);
  /** The e-mailed code was right (and is used up); with two-step login the app's code comes next. */
  const [challenge, setChallenge] = useState<MfaRequired | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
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
      setError(failure(e));
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setStatus(null);
    try {
      await api.forgotPassword(email, locale);
      setStatus(({ t }) => t.reset.resent);
      startResendWait(RESEND_WAIT_SECONDS);
    } catch (e) {
      startResendWait(retryAfter(e) ?? 0);
      setError(failure(e));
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
    <>
      <h1>{t.verify.title}</h1>
      <p className="muted">{justSent ? t.reset.sent(email) : t.reset.haveCodeText(email)}</p>
      <form onSubmit={submit} aria-label={t.reset.form}>
        {/* Lets password managers save the new password for this account. */}
        <input type="email" autoComplete="username" value={email} readOnly hidden />
        <ResetCodeField value={code} onChange={setCode} />
        <PasswordField label={t.reset.newPassword} value={password} onChange={setPassword} isNew />
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {status && (
          <p role="status" className="notice">
            {status}
          </p>
        )}
        <button type="submit" disabled={busy || wait > 0} className="block">
          {busy ? t.login.busy : wait > 0 ? t.verify.retryIn(wait) : t.reset.save}
        </button>
      </form>
      <ResendButton wait={resendWait} onResend={() => void resend()} />
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
  );
}
