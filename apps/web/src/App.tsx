import type { Profile } from "@buddy/api-client";
import { setAthleteZone } from "@buddy/shared";
import { useEffect, useState, type ReactNode } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { failure, I18nProvider, useI18n, useMessage, type Locale } from "./i18n";
import { AppBoundary, PageBoundary } from "./lib/ErrorBoundary";
import { FieldMessages } from "./lib/FieldMessages";
import { Loading } from "./lib/Loading";
import { Navigation, PageChange } from "./lib/Navigation";
import { Restoring } from "./lib/Restoring";
import { SessionProvider, useSession, type CoachApi } from "./lib/session";
import { afterLogin, ToLogin } from "./lib/ToLogin";
import { UpdateNotice } from "./lib/UpdateNotice";
import { CoachPage } from "./pages/CoachPage";
import { ConsentGate } from "./pages/Consent";
import { ConnectionsPage } from "./pages/ConnectionsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { FoodPage } from "./pages/FoodPage";
import { GuidedStart } from "./pages/GuidedStart";
import { LoginPage, ServerUnavailable } from "./pages/LoginPage";
import { OnboardingPage } from "./pages/OnboardingPage";
import { PhotoStrip } from "./pages/Photos";
import { PrivacyPage } from "./pages/PrivacyPage";
import { ProgressPage } from "./pages/ProgressPage";
import { RacesPage } from "./pages/RacesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TrainingPage } from "./pages/TrainingPage";

/** Logged-in users without a profile go to the guided start first. While that is not finished, the
 * overview (`home`) leads back to it and the other pages show a link. */
function RequireProfile({ home, children }: { home?: boolean; children: ReactNode }) {
  const { t, s } = useI18n();
  const { api, loggedIn } = useSession();
  const { state } = useLocation(); // names the step of the start an account was connected from
  const [profile, setProfile] = useState<Profile | null | undefined>(undefined);
  const [error, setError] = useMessage();

  useEffect(() => {
    if (!loggedIn) return;
    let active = true;
    api.getProfile().then(
      (p) => {
        if (!active) return;
        setAthleteZone(p?.timezone);
        setProfile(p);
      },
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, loggedIn]);
  useEffect(() => setAthleteZone(profile?.timezone), [profile]);

  if (!loggedIn) return <ToLogin />;
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  if (profile === undefined) return <Loading />;
  if (profile === null || (home && profile.setup_open)) return <Navigate to="/onboarding" replace />;
  return (
    <>
      {profile.setup_open && (
        <p className="setup-open">
          {t.start.notFinished} <Link to="/onboarding" state={{ step: (state as { step?: unknown } | null)?.step }}>
            {s.start.goOn}
          </Link>
        </p>
      )}
      {children}
    </>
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
      (p) => {
        if (!active) return;
        setAthleteZone(p?.timezone);
        setProfile(p);
      },
      // Never fall back to an empty form: saving it would overwrite the real profile.
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api, loggedIn]);
  if (!loggedIn) return <ToLogin />;
  if (error)
    return (
      <p role="alert" className="error">
        {error}
      </p>
    );
  if (profile === undefined) return <Loading />;
  if (profile === null || profile.setup_open) return <GuidedStart profile={profile} />;
  return (
    <OnboardingPage initial={profile}>
      <section className="card" aria-labelledby="avatar-title">
        <h2 id="avatar-title">{t.shell.profilePicture}</h2>
        <PhotoStrip kind="avatar" title={t.shell.profilePicture} />
      </section>
    </OnboardingPage>
  );
}

export function AppRoutes() {
  const { loggedIn, restoreFailed } = useSession();
  const { t } = useI18n();
  const { state } = useLocation();
  if (restoreFailed) return <ServerUnavailable />;
  return (
    <div className={loggedIn ? "shell" : "shell guest"}>
      <a href="#content" className="skip-link">
        {t.shell.skip}
      </a>
      {loggedIn && <Navigation />}
      <PageChange contentId="content" />
      <div id="content" className="content" tabIndex={-1}>
        <UpdateNotice />
        <PageBoundary>
          <ConsentGate>
            <Routes>
              <Route path="/login" element={loggedIn ? <Navigate to={afterLogin(state)} replace /> : <LoginPage />} />
              <Route path="/onboarding" element={<ProfileEditor />} />
              <Route
                path="/"
                element={
                  <RequireProfile home>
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
                path="/races"
                element={
                  <RequireProfile>
                    <RacesPage />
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
                path="/connections/callback?" // one route, so the page stays while its address changes
                element={
                  <RequireProfile>
                    <ConnectionsPage />
                  </RequireProfile>
                }
              />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ConsentGate>
        </PageBoundary>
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
      <AppBoundary>
        <FieldMessages />
        <SessionProvider fallback={<Restoring />} {...(api ? { api } : {})} {...(initiallyLoggedIn !== undefined ? { initiallyLoggedIn } : {})}>
          {/* Without transitions, so a date field bound to the address (FoodPage) keeps up with typing. */}
          <BrowserRouter useTransitions={false}>
            <AppRoutes />
          </BrowserRouter>
        </SessionProvider>
      </AppBoundary>
    </I18nProvider>
  );
}
