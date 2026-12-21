import type { Profile } from "@buddy/api-client";
import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes } from "react-router-dom";

import {
  BrandMark,
  CoachIcon,
  ConnectIcon,
  FoodIcon,
  HomeIcon,
  LogoutIcon,
  ProfileIcon,
  ProgressIcon,
  SettingsIcon,
  TrainingIcon,
} from "./lib/icons";
import { failure, I18nProvider, useI18n, useMessage, type Locale } from "./i18n";
import { LanguageSwitcher } from "./i18n/LanguageSwitcher";
import { SessionProvider, useSession, type CoachApi } from "./lib/session";
import { ThemeSwitcher } from "./lib/ThemeSwitcher";
import { CoachPage } from "./pages/CoachPage";
import { ConsentGate } from "./pages/Consent";
import { ConnectionCallback, ConnectionsPage } from "./pages/ConnectionsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { FoodPage } from "./pages/FoodPage";
import { LoginPage, ServerUnavailable } from "./pages/LoginPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PhotoStrip } from "./pages/Photos";
import { PrivacyPage } from "./pages/PrivacyPage";
import { ProgressPage } from "./pages/ProgressPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TrainingPage } from "./pages/TrainingPage";

/** Logged-in users without a profile go to onboarding first. */
function RequireProfile({ children }: { children: ReactNode }) {
  const { api, loggedIn } = useSession();
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [error, setError] = useMessage();

  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    api.getProfile().then(
      (p) => active && setProfile(p),
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, loggedIn]);

  if (!loggedIn) return <Navigate to="/login" replace />;
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  if (profile === undefined) return <Loading />;
  if (profile === null) return <Navigate to="/onboarding" replace />;
  return <>{children}</>;
}

/** A busy indicator (an indeterminate progress bar to assistive technology). */
function Loading() {
  const { t } = useI18n();
  return (
    <div role="progressbar" aria-label={t.loading.replace("…", "")} className="loading">
      <span className="skeleton" />
      <span className="skeleton short" />
    </div>
  );
}

const SECTIONS = [
  { to: "/", key: "dashboard", icon: <HomeIcon /> },
  { to: "/food", key: "food", icon: <FoodIcon /> },
  { to: "/training", key: "training", icon: <TrainingIcon /> },
  { to: "/progress", key: "progress", icon: <ProgressIcon /> },
  { to: "/coach", key: "coach", icon: <CoachIcon /> },
  { to: "/connections", key: "connections", icon: <ConnectIcon /> },
  { to: "/onboarding", key: "profile", icon: <ProfileIcon /> },
  { to: "/settings", key: "settings", icon: <SettingsIcon /> },
] as const;

/** One navigation: a sidebar on wide screens, a top bar with a scrolling strip on phones. */
function Sidebar() {
  const { logout } = useSession();
  const { t } = useI18n();
  return (
    <header className="sidebar">
      <Link to="/" className="brand" aria-label={t.shell.brandHome}>
        <BrandMark />
        <span>Buddy Coach</span>
      </Link>
      <nav aria-label={t.shell.mainNav} className="nav">
        {SECTIONS.map((section) => (
          <NavLink key={section.to} to={section.to} end={section.to === "/"} className="nav-link">
            {section.icon}
            <span>{t.shell.nav[section.key]}</span>
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-footer">
        <div className="switchers">
          <LanguageSwitcher />
          <ThemeSwitcher />
        </div>
        <button type="button" className="ghost nav-link" onClick={() => void logout()}>
          <LogoutIcon />
          <span>{t.shell.logout}</span>
        </button>
      </div>
    </header>
  );
}

function ProfileEditor() {
  const { api, loggedIn } = useSession();
  const { t } = useI18n();
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [error, setError] = useMessage();
  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    api.getProfile().then(
      (p) => active && setProfile(p),
      // Never fall back to an empty form: saving it would overwrite the real profile.
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, loggedIn]);
  if (!loggedIn) return <Navigate to="/login" replace />;
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  if (profile === undefined) return <Loading />;
  return (
    <OnboardingPage initial={profile}>
      {profile && (
        <section className="card" aria-labelledby="avatar-title">
          <h2 id="avatar-title">{t.shell.profilePicture}</h2>
          <PhotoStrip kind="avatar" title={t.shell.profilePicture} />
        </section>
      )}
    </OnboardingPage>
  );
}

export function AppRoutes() {
  const { loggedIn, restoreFailed } = useSession();
  const { t } = useI18n();
  if (restoreFailed) return <ServerUnavailable />;
  return (
    <div className={loggedIn ? "shell" : "shell guest"}>
      <a href="#content" className="skip-link">
        {t.shell.skip}
      </a>
      {loggedIn && <Sidebar />}
      <div id="content" className="content" tabIndex={-1}>
        <ConsentGate>
          <Routes>
            <Route path="/login" element={loggedIn ? <Navigate to="/" replace /> : <LoginPage />} />
            <Route path="/onboarding" element={<ProfileEditor />} />
            <Route
              path="/"
              element={
                <RequireProfile>
                  <DashboardPage />
                </RequireProfile>
              }
            />
            <Route
              path="/coach"
              element={
                <RequireProfile>
                  <CoachPage />
                </RequireProfile>
              }
            />
            <Route
              path="/food"
              element={
                <RequireProfile>
                  <FoodPage />
                </RequireProfile>
              }
            />
            <Route
              path="/training"
              element={
                <RequireProfile>
                  <TrainingPage />
                </RequireProfile>
              }
            />
            <Route
              path="/progress"
              element={
                <RequireProfile>
                  <ProgressPage />
                </RequireProfile>
              }
            />
            <Route
              path="/connections"
              element={
                <RequireProfile>
                  <ConnectionsPage />
                </RequireProfile>
              }
            />
            <Route
              path="/connections/callback"
              element={
                <RequireProfile>
                  <ConnectionCallback />
                </RequireProfile>
              }
            />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ConsentGate>
      </div>
    </div>
  );
}

export function App({
  api,
  initiallyLoggedIn,
  locale,
}: {
  api?: CoachApi;
  initiallyLoggedIn?: boolean;
  /** Fixed language (tests); otherwise saved choice, browser language, English. */
  locale?: Locale;
}) {
  return (
    <I18nProvider {...(locale ? { locale } : {})}>
      <SessionProvider {...(api ? { api } : {})} {...(initiallyLoggedIn !== undefined ? { initiallyLoggedIn } : {})}>
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </SessionProvider>
    </I18nProvider>
  );
}
