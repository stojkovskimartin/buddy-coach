import { ApiError, type MailLocale, type MfaRequired } from "@buddy/api-client";

/** Auth emails currently support English and Macedonian; German falls back to English until backend templates land. */
const mailLocale = (locale: string): MailLocale => (locale === "mk" ? "mk" : "en");
import { useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { failure, useI18n, useMessage } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import type { Messages } from "../i18n/messages";
import { BrandMark } from "../lib/icons";
import { useSession, type SessionNotice } from "../lib/session";
import {
  addressFailure,
  CodeField,
  PasswordField,
  RESEND_WAIT_SECONDS,
  ResendButton,
  retryAfter,
  useCountdown,
} from "./AuthParts";
import { ForgotPassword } from "./ForgotPassword";
import { SecondFactor } from "./SecondFactor";

type Mode = "login" | "register";

const NOTICES: Record<SessionNotice, (t: Messages) => string> = {
  accountDeleted: (t) => t.login.accountDeleted,
  mfaChanged: (t) => t.security.loggedOut,
  sessionExpired: (t) => t.login.sessionExpired,
};

/** Login and sign-up. Once logged in, the route leads on (`afterLogin`). */
export function LoginPage() {
  const { login, completeMfa, register, notice } = useSession();
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);
  /** Set once a code is on its way (sign-up) or the address still needs confirming (login). */
  const [verifying, setVerifying] = useState<"sent" | "unverified" | null>(null);
  const [forgot, setForgot] = useState(false);
  const [passwordReset, setPasswordReset] = useState(false);
  /** The password was right and the account has two-step login: the second step comes next. */
  const [challenge, setChallenge] = useState<MfaRequired | null>(null);
  const registering = mode === "register";

  function choose(next: Mode) {
    setMode(next);
    setError(null);
    setPasswordReset(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPasswordReset(false);
    setBusy(true);
    try {
      if (registering) {
        await register(email, password, consent, mailLocale(locale));
        setVerifying("sent");
        return;
      }
      const step = await login(email, password);
      if (step.status === "mfa_required") {
        setChallenge(step);
        return;
      }
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      if (code === "email_not_verified") setVerifying("unverified");
      else if (code === "unauthenticated") setError(({ t }) => t.login.wrong);
      else setError(addressFailure(e));
    } finally {
      setBusy(false);
    }
  }

  if (forgot) {
    return (
      <AuthLayout>
        <ForgotPassword
          initialEmail={email}
          onBack={() => setForgot(false)}
          onDone={(address) => {
            setForgot(false);
            setEmail(address);
            setPassword("");
            setPasswordReset(true);
          }}
        />
      </AuthLayout>
    );
  }

  if (challenge) {
    return (
      <AuthLayout>
        <SecondFactor
          challenge={challenge}
          intro={t.mfa.text}
          onSubmit={completeMfa}
          onExpired={(message) => {
            setChallenge(null);
            setError(message);
          }}
          onBack={() => setChallenge(null)}
        />
      </AuthLayout>
    );
  }

  if (verifying) {
    return (
      <AuthLayout>
        <VerifyEmail
          email={email}
          password={password}
          reason={verifying}
          onBack={() => {
            setVerifying(null);
            setMode("login");
            setError(null);
          }}
        />
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <h1>{registering ? t.login.create : t.login.welcome}</h1>
      <p className="muted">{registering ? t.login.createText : t.login.welcomeText}</p>
      {passwordReset && (
        <p role="status" className="notice">
          {t.reset.done}
        </p>
      )}
      {notice && !passwordReset && (
        <p role="status" className="notice">
          {NOTICES[notice](t)}
        </p>
      )}
      <div className="segmented auth-switch" role="group" aria-label={t.login.account}>
        <button type="button" aria-pressed={!registering} onClick={() => choose("login")}>
          {t.login.haveAccount}
        </button>
        <button type="button" aria-pressed={registering} onClick={() => choose("register")}>
          {t.login.newAccount}
        </button>
      </div>
      <form onSubmit={submit} aria-label={registering ? t.login.createButton : t.login.logIn}>
        <label>
          {t.login.email}
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <PasswordField label={t.login.password} value={password} onChange={setPassword} isNew={registering} />
        {!registering && (
          <p className="small">
            <button
              type="button"
              className="link"
              onClick={() => {
                setError(null);
                setPasswordReset(false);
                setForgot(true);
              }}
            >
              {t.reset.link}
            </button>
          </p>
        )}
        {registering && (
          <div className="consent-field">
            <label className="checkbox">
              <input type="checkbox" required checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              {t.login.consent}
            </label>
            <Link to="/privacy" target="_blank" rel="noopener" className="small">
              {t.login.noticeLink}
            </Link>
          </div>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className="block">
          {busy ? t.login.busy : registering ? t.login.createButton : t.login.logIn}
        </button>
      </form>
    </AuthLayout>
  );
}

/** Shown instead of the login page when the server could not be reached on load: the session may
 * still exist, so the user tries again rather than logs in. */
export function ServerUnavailable() {
  const { restoreFailed, retrySession } = useSession();
  const { t } = useI18n();
  const retrying = restoreFailed === "retrying";
  return (
    <AuthLayout>
      <h1>{t.unavailable.title}</h1>
      <p role="alert" className="muted">
        {t.unavailable.text}
      </p>
      <p role="status" className="muted">
        {retrying ? t.unavailable.checking : ""}
      </p>
      <button type="button" className="block" disabled={retrying} onClick={retrySession}>
        {t.tryAgain}
      </button>
    </AuthLayout>
  );
}

function AuthLayout({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <main className="auth">
      <aside className="auth-brand" aria-hidden="true">
        <BrandMark />
        <p className="auth-brand-name">Buddy Coach</p>
        <p className="auth-tagline">{t.login.tagline}</p>
      </aside>
      <section className="auth-panel card">
        <LanguageSwitcher />
        {children}
      </section>
    </main>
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
  const [error, setError] = useMessage();
  const [status, setStatus] = useMessage();
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useCountdown();
  // After a sign-up a code was just sent; after a login none was.
  const [resendWait, startResendWait] = useCountdown(reason === "sent" ? RESEND_WAIT_SECONDS : 0);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await verify(email, code, password);
    } catch (e) {
      const seconds = retryAfter(e);
      if (seconds) startWait(seconds);
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setStatus(null);
    try {
      await api.resendVerification(email, mailLocale(locale));
      setStatus(({ t }) => t.verify.resent);
      startResendWait(RESEND_WAIT_SECONDS);
    } catch (e) {
      startResendWait(retryAfter(e) ?? 0);
      setError(failure(e));
    }
  }

  return (
    <>
      <h1>{t.verify.title}</h1>
      <p className="muted">{reason === "sent" ? t.verify.sent(email) : t.verify.unverified}</p>
      <form onSubmit={submit} aria-label={t.verify.form}>
        <CodeField value={code} onChange={setCode} />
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
          {busy ? t.login.busy : wait > 0 ? t.verify.retryIn(wait) : t.verify.confirm}
        </button>
      </form>
      <ResendButton wait={resendWait} onResend={() => void resend()} />
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
  );
}
