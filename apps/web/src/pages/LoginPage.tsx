import { ApiError } from "@buddy/api-client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";

import { useI18n } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { BrandMark } from "../lib/icons";
import { errorMessage, useSession } from "../lib/session";

type Mode = "login" | "register";

const MIN_PASSWORD = 10;

export function LoginPage() {
  const { login, register, notice } = useSession();
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Set once a code is on its way (sign-up) or the address still needs confirming (login). */
  const [verifying, setVerifying] = useState<"sent" | "unverified" | null>(null);
  const registering = mode === "register";

  function choose(next: Mode) {
    setMode(next);
    setError(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (registering) {
        await register(email, password, consent, locale);
        setVerifying("sent");
        return;
      }
      await login(email, password);
      navigate("/");
    } catch (e) {
      if (e instanceof ApiError && e.code === "email_not_verified") setVerifying("unverified");
      else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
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
      {notice === "accountDeleted" && (
        <p role="status" className="notice">
          {t.login.accountDeleted}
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
        <div className="password-field">
          <label>
            {t.login.password}
            <input
              type={showPassword ? "text" : "password"}
              autoComplete={registering ? "new-password" : "current-password"}
              minLength={registering ? MIN_PASSWORD : 1}
              required
              aria-describedby={registering ? "password-hint" : undefined}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="ghost reveal"
            aria-pressed={showPassword}
            onClick={() => setShowPassword((shown) => !shown)}
          >
            {t.login.showPassword}
          </button>
        </div>
        {registering && (
          <p id="password-hint" className="muted small">
            {t.login.passwordHint(MIN_PASSWORD)}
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
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setStatus(null);
    setBusy(true);
    try {
      await verify(email, code.trim(), password);
      navigate("/");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    setStatus(null);
    try {
      await api.resendVerification(email, locale);
      setStatus(t.verify.resent);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <>
      <h1>{t.verify.title}</h1>
      <p className="muted">{reason === "sent" ? t.verify.sent(email) : t.verify.unverified}</p>
      <form onSubmit={submit} aria-label={t.verify.form}>
        <label>
          {t.verify.code}
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            required
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
          />
        </label>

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
        <button type="submit" disabled={busy} className="block">
          {busy ? t.login.busy : t.verify.confirm}
        </button>
      </form>
      <button type="button" className="ghost" onClick={() => void resend()}>
        {t.verify.resend}
      </button>
      <button type="button" className="ghost" onClick={onBack}>
        {t.verify.back}
      </button>
    </>
  );
}
