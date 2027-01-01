import type { Profile, ProfileIn } from "@buddy/api-client";
import {
  DAILY_MOVEMENTS,
  PROFILE_LIMITS as L,
  editableNumber,
  maxBirthYear,
  parseOptionalNumber,
  touchedFields,
  unsureFields,
} from "@buddy/shared";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { failure, useI18n, useMessage, type Locale, type TextPick } from "../i18n";
import type { Messages } from "../i18n/messages";
import { useSession } from "../lib/session";
import { FoodHabitsForm, HealthCheckForm } from "./HealthAndFood";

/** Form state keeps text, so body data starts empty instead of with made-up numbers. */
interface FormState {
  birth_year: string;
  sex: "" | ProfileIn["sex"];
  height_cm: string;
  weight_kg: string;
  daily_movement: "" | NonNullable<ProfileIn["daily_movement"]>;
  experience: ProfileIn["experience"];
  coach_style: NonNullable<ProfileIn["coach_style"]>;
  available_days_per_week: string;
  minutes_per_session: string;
}

function toForm(profile: ProfileIn | null | undefined, locale: Locale): FormState {
  return {
    birth_year: profile ? String(profile.birth_year) : "",
    sex: profile?.sex ?? "",
    height_cm: profile ? editableNumber(profile.height_cm, locale) : "",
    weight_kg: profile ? editableNumber(profile.weight_kg, locale) : "",
    daily_movement: profile?.daily_movement ?? "",
    experience: profile?.experience ?? "beginner",
    coach_style: profile?.coach_style ?? "friendly",
    available_days_per_week: profile ? String(profile.available_days_per_week) : "3",
    minutes_per_session: profile ? String(profile.minutes_per_session) : "45",
  };
}

type NumberField = "birth_year" | "height_cm" | "weight_kg" | "available_days_per_week" | "minutes_per_session";

/** The number fields as numbers, or what is wrong with the first that is none or out of range. A
 * decimal point or comma is read; whole numbers have neither. */
function readNumbers(form: FormState): Record<NumberField, number> | TextPick {
  const rules: [NumberField, (p: Messages["profile"]) => string, { min: number; max: number }, "whole" | "decimal"][] = [
    ["birth_year", (p) => p.birthYear, { min: L.birthYear.min, max: maxBirthYear() }, "whole"],
    ["height_cm", (p) => p.height, L.heightCm, "decimal"],
    ["weight_kg", (p) => p.weight, L.weightKg, "decimal"],
    ["available_days_per_week", (p) => p.days, L.daysPerWeek, "whole"],
    ["minutes_per_session", (p) => p.minutes, L.minutesPerSession, "whole"],
  ];
  const numbers = {} as Record<NumberField, number>;
  for (const [field, label, range, kind] of rules) {
    const value = parseOptionalNumber(form[field], range);
    if (value == null || (kind === "whole" && !Number.isInteger(value))) {
      if (field === "birth_year") return ({ t }) => t.profile.adultsOnly(range.min, range.max);
      return ({ t }) => t.numberRange(label(t.profile), String(range.min), String(range.max));
    }
    numbers[field] = value;
  }
  return numbers;
}

/** The profile's fields as the form has them. */
function toFields(form: FormState, numbers: Record<NumberField, number>): Omit<ProfileIn, "timezone" | "locale"> {
  return {
    ...numbers,
    sex: form.sex as ProfileIn["sex"],
    daily_movement: form.daily_movement || null,
    experience: form.experience,
    coach_style: form.coach_style,
  };
}

/** The profile of an athlete who has one. */
export function OnboardingPage({ initial, children }: { initial: Profile; children?: ReactNode }) {
  const { t, s } = useI18n();
  const navigate = useNavigate();
  const { state } = useLocation(); // from the links under the targets and the plan: straight to the question
  const at = state as { movement?: boolean; health?: boolean } | null;
  const healthTitle = useRef<HTMLHeadingElement>(null);
  const atHealth = at?.health === true;
  useEffect(() => {
    if (!atHealth) return;
    healthTitle.current?.scrollIntoView?.();
    healthTitle.current?.focus({ preventScroll: true });
  }, [atHealth]);
  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{t.profile.yours}</h1>
          <p className="muted">{t.profile.intro}</p>
        </div>
      </header>
      <section className="card">
        <ProfileForm
          initial={initial}
          atMovement={at?.movement === true}
          onSaved={() => navigate("/")}
        />
      </section>
      <section className="card" aria-labelledby="health-title">
        <h2 id="health-title" ref={healthTitle} tabIndex={-1}>
          {s.health.title}
        </h2>
        <p className="muted">{s.health.text}</p>
        <HealthCheckForm profile={initial} />
      </section>
      <section className="card" aria-labelledby="food-title">
        <h2 id="food-title">{s.health.foodTitle}</h2>
        <p className="muted">{s.health.foodText}</p>
        <FoodHabitsForm profile={initial} />
      </section>
      {children}
    </main>
  );
}

/** Body data and availability: everything the engines need for the first targets. In the guided
 * start (`guided`) the first save opens the setup, and daily movement has a step of its own. */
export function ProfileForm({
  initial,
  guided,
  atMovement = false,
  onSaved,
}: {
  initial: ProfileIn | null;
  guided?: boolean;
  /** Opens at the question about daily movement. */
  atMovement?: boolean;
  onSaved: () => void;
}) {
  const { t, s, locale } = useI18n();
  const { api } = useSession();
  const [form, setForm] = useState<FormState>(() => toForm(initial, locale));
  /** What the form showed at first or saved last: the rest was touched, or sent by a failed save. */
  const [shown, setShown] = useState<Partial<FormState>>(form);
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const numbers = readNumbers(form);
    if (typeof numbers === "function") return setError(numbers);
    setError(null);
    setBusy(true);
    const fields = toFields(form, numbers);
    const touched = touchedFields(fields, shown, form);
    try {
      // Without a profile there is nothing to change yet (null): it is created, and opens the start.
      if (Object.keys(touched).length > 0 && !(await api.updateProfile(touched)))
        await api.saveProfile({
          ...fields,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Zurich",
          locale, // the coach answers in it
          setup_open: guided === true,
        });
      setShown(form);
      onSaved();
    } catch (e) {
      setShown(unsureFields(shown, touched));
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} aria-label={t.profile.form} className="profile-form">
      <fieldset className="grid">
        <legend>{t.profile.body}</legend>
        <label>
          {t.profile.birthYear}
          <input
            inputMode="numeric"
            maxLength={6}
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
            inputMode="decimal"
            maxLength={6}
            required
            value={form.height_cm}
            onChange={(e) => set("height_cm", e.target.value)}
          />
        </label>
        <label>
          {t.profile.weight}
          <input
            inputMode="decimal"
            maxLength={6}
            required
            value={form.weight_kg}
            onChange={(e) => set("weight_kg", e.target.value)}
          />
        </label>
        {!guided && (
          <div className="span">
            <label>
              {s.start.dailyMovement}
              <select
                aria-describedby="movement-example movement-hint"
                autoFocus={atMovement}
                value={form.daily_movement}
                onChange={(e) => set("daily_movement", e.target.value as FormState["daily_movement"])}
              >
                <option value="">{s.start.notAnswered}</option>
                {DAILY_MOVEMENTS.map((choice) => (
                  <option key={choice} value={choice}>
                    {s.dailyMovement[choice].label}
                  </option>
                ))}
              </select>
            </label>
            <p id="movement-example" className="muted small movement-help">
              {form.daily_movement && s.dailyMovement[form.daily_movement].example}
            </p>
            <p id="movement-hint" className="muted small">
              {s.start.movementText}
            </p>
          </div>
        )}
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
            inputMode="numeric"
            maxLength={6}
            required
            value={form.available_days_per_week}
            onChange={(e) => set("available_days_per_week", e.target.value)}
          />
        </label>
        <label>
          {t.profile.minutes}
          <input
            inputMode="numeric"
            maxLength={6}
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
        {guided ? t.profile.saveContinue : t.profile.save}
      </button>
    </form>
  );
}
