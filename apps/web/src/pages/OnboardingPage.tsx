import type { ProfileIn } from "@buddy/api-client";
import { PROFILE_LIMITS as L, maxBirthYear } from "@buddy/shared";
import { useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";

import { useI18n } from "../i18n";
import { errorMessage, useSession } from "../lib/session";

/** Form state keeps text, so body data starts empty instead of with made-up numbers. */
interface FormState {
  birth_year: string;
  sex: "" | ProfileIn["sex"];
  height_cm: string;
  weight_kg: string;
  experience: ProfileIn["experience"];
  coach_style: NonNullable<ProfileIn["coach_style"]>;
  available_days_per_week: string;
  minutes_per_session: string;
}

function toForm(profile: ProfileIn | null | undefined): FormState {
  return {
    birth_year: profile ? String(profile.birth_year) : "",
    sex: profile?.sex ?? "",
    height_cm: profile ? String(profile.height_cm) : "",
    weight_kg: profile ? String(profile.weight_kg) : "",
    experience: profile?.experience ?? "beginner",
    coach_style: profile?.coach_style ?? "friendly",
    available_days_per_week: profile ? String(profile.available_days_per_week) : "3",
    minutes_per_session: profile ? String(profile.minutes_per_session) : "45",
  };
}

/** A new profile takes the language the app is shown in (the coach answers in it); an existing
 * one keeps its own, which the language switcher changes. */
function toProfile(form: FormState, previous: ProfileIn | null | undefined, locale: string): ProfileIn {
  return {
    birth_year: Number(form.birth_year),
    sex: form.sex as ProfileIn["sex"],
    height_cm: Number(form.height_cm),
    weight_kg: Number(form.weight_kg),
    experience: form.experience,
    coach_style: form.coach_style,
    available_days_per_week: Number(form.available_days_per_week),
    minutes_per_session: Number(form.minutes_per_session),
    timezone:
      previous?.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Zurich"),
    locale: previous?.locale ?? locale,
  };
}

/** Body data and availability: everything the engines need for the first targets. */
export function OnboardingPage({ initial, children }: { initial?: ProfileIn | null; children?: ReactNode }) {
  const { t, locale } = useI18n();
  const { api } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState<FormState>(() => toForm(initial));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.saveProfile(toProfile(form, initial, locale));
      navigate("/");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{initial ? t.profile.yours : t.profile.about}</h1>
          <p className="muted">{t.profile.intro}</p>
        </div>
      </header>
      <section className="card">
        <form onSubmit={submit} aria-label={t.profile.form} className="profile-form">
          <fieldset className="grid">
            <legend>{t.profile.body}</legend>
            <label>
              {t.profile.birthYear}
              <input
                type="number"
                min={L.birthYear.min}
                max={maxBirthYear()}
                required
                value={form.birth_year}
                onChange={(e) => set("birth_year", e.target.value)}
              />
            </label>
            <label>
              {t.profile.sex}
              <select
                required
                value={form.sex}
                onChange={(e) => set("sex", e.target.value as FormState["sex"])}
              >
                <option value="" disabled>
                  {t.profile.choose}
                </option>
                <option value="male">{t.profile.male}</option>
                <option value="female">{t.profile.female}</option>
              </select>
            </label>
            <label>
              {t.profile.height}
              <input
                type="number"
                min={L.heightCm.min}
                max={L.heightCm.max}
                required
                value={form.height_cm}
                onChange={(e) => set("height_cm", e.target.value)}
              />
            </label>
            <label>
              {t.profile.weight}
              <input
                type="number"
                min={L.weightKg.min}
                max={L.weightKg.max}
                step={0.1}
                required
                value={form.weight_kg}
                onChange={(e) => set("weight_kg", e.target.value)}
              />
            </label>
          </fieldset>
          <fieldset className="grid">
            <legend>{t.profile.training}</legend>
            <label>
              {t.profile.experience}
              <select
                value={form.experience}
                onChange={(e) => set("experience", e.target.value as FormState["experience"])}
              >
                <option value="beginner">{t.profile.levels.beginner}</option>
                <option value="intermediate">{t.profile.levels.intermediate}</option>
                <option value="advanced">{t.profile.levels.advanced}</option>
                <option value="elite">{t.profile.levels.elite}</option>
              </select>
            </label>
            <label>
              {t.profile.coachStyle}
              <select
                value={form.coach_style}
                onChange={(e) => set("coach_style", e.target.value as FormState["coach_style"])}
              >
                <option value="friendly">{t.profile.styles.friendly}</option>
                <option value="strict">{t.profile.styles.strict}</option>
                <option value="data_driven">{t.profile.styles.data_driven}</option>
              </select>
            </label>
            <label>
              {t.profile.days}
              <input
                type="number"
                min={L.daysPerWeek.min}
                max={L.daysPerWeek.max}
                required
                value={form.available_days_per_week}
                onChange={(e) => set("available_days_per_week", e.target.value)}
              />
            </label>
            <label>
              {t.profile.minutes}
              <input
                type="number"
                min={L.minutesPerSession.min}
                max={L.minutesPerSession.max}
                required
                value={form.minutes_per_session}
                onChange={(e) => set("minutes_per_session", e.target.value)}
              />
            </label>
          </fieldset>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy}>
            {initial ? t.profile.save : t.profile.saveContinue}
          </button>
        </form>
      </section>
      {children}
    </main>
  );
}
