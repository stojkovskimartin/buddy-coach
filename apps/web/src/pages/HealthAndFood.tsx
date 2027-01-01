import type { Profile, ProfileUpdate } from "@buddy/api-client";
import {
  ALLERGENS,
  BODY_AREAS,
  DIET_TYPES,
  HEALTH_POINTS,
  MEALS_PER_DAY,
  clearable,
  foodAnswered,
  healthAnswered,
  healthAnswers,
  healthForm,
  toggled,
  togglePoint,
  type Allergen,
  type FoodHabits,
} from "@buddy/shared";
import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";

interface Props {
  profile: Profile | null;
  /** In the guided start: the buttons beside "Save and continue". Without them the form is a card of
   * the profile, which says what was saved and can take the answers back. */
  guided?: ReactNode;
  /** The answers are stored, or there was nothing to change; null: the profile is gone. */
  onSaved?: (profile: Profile | null) => void;
}

/** Saves what one of the two forms answers; the server has the profile's other fields. */
function useSave(onSaved: Props["onSaved"]) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();
  const [done, setDone] = useMessage();

  async function save(changes: ProfileUpdate, removed = false): Promise<Profile | null> {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const saved = await api.updateProfile(changes);
      if (saved) setDone(({ s }) => (removed ? s.health.removed : s.health.saved));
      onSaved?.(saved);
      return saved;
    } catch (e) {
      setError(failure(e));
      return null;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, done, setDone, save };
}

/** Points that matter before training: a safe start until a doctor has cleared them (ADR-0035). */
export function HealthCheckForm({ profile, guided, onSaved }: Props) {
  const { t, s } = useI18n();
  const h = s.health;
  const id = useId();
  const [form, setForm] = useState(() => healthForm(profile));
  const [stored, setStored] = useState(() => healthAnswered(profile));
  const { busy, error, setError, done, setDone, save } = useSave(onSaved);

  function change(next: typeof form) {
    setDone(null);
    setForm(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (form.points === null) return setError(({ s }) => s.health.choose);
    if (await save(healthAnswers(form))) setStored(true);
  }

  async function remove() {
    const empty = healthForm(null);
    if (!(await save(healthAnswers(empty), true))) return;
    setForm(empty);
    setStored(false);
  }

  return (
    <form onSubmit={(e) => void submit(e)} aria-label={h.title}>
      <fieldset className="day-choices">
        <legend>{h.question}</legend>
        {HEALTH_POINTS.map((point) => (
          <label key={point}>
            <input
              type="checkbox"
              checked={form.points?.includes(point) ?? false}
              onChange={() => change(togglePoint(form, point))}
            />
            <span>
              <strong>{h.points[point].label}</strong>
              <span className="muted small">{h.points[point].example}</span>
            </span>
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={form.points?.length === 0}
            onChange={() => change({ points: form.points?.length === 0 ? null : [], areas: [], cleared: false })}
          />
          <strong>{h.none}</strong>
        </label>
      </fieldset>

      {form.points?.includes("injury") && (
        <fieldset className="choice-chips">
          <legend>{h.areaQuestion}</legend>
          {BODY_AREAS.map((area) => (
            <label key={area} className={form.areas.includes(area) ? "selected" : undefined}>
              <input
                type="checkbox"
                checked={form.areas.includes(area)}
                onChange={() => change({ ...form, areas: toggled(form.areas, area) ?? [] })}
              />
              {h.areas[area]}
            </label>
          ))}
        </fieldset>
      )}

      <div role="status">
        {(form.points?.length ?? 0) > 0 && !form.cleared && <p className="caution">{h.seeDoctor}</p>}
        {form.points?.includes("chest_pain") && <p className="caution">{h.chestPain}</p>}
      </div>
      {clearable(form.points).length > 0 && (
        <div>
          <label className="checkbox">
            <input
              type="checkbox"
              aria-describedby={`${id}-cleared`}
              checked={form.cleared}
              onChange={(e) => change({ ...form, cleared: e.target.checked })}
            />
            {h.cleared}
          </label>
          <p id={`${id}-cleared`} className="muted small">
            {h.clearedHint}
          </p>
        </div>
      )}

      <p className="muted small">{h.coach}</p>
      <p className="muted small">{h.source}</p>
      {guided && <p className="muted small">{h.later}</p>}
      <Ending
        busy={busy}
        error={error}
        done={done}
        label={guided ? t.profile.saveContinue : h.save}
        guided={guided}
        onRemove={stored ? () => void remove() : undefined}
      />
    </form>
  );
}

/** Diet, allergies and meals per day, each on its own and all optional (ADR-0035). */
export function FoodHabitsForm({ profile, guided, onSaved }: Props) {
  const { t, s } = useI18n();
  const h = s.health;
  const id = useId();
  const [form, setForm] = useState<Required<FoodHabits>>(() => habits(profile));
  const [stored, setStored] = useState(() => foodAnswered(profile));
  const { busy, error, setError, done, setDone, save } = useSave(onSaved);

  function change(next: Partial<FoodHabits>) {
    setDone(null);
    setForm((now) => ({ ...now, ...next }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!foodAnswered(form)) return setError(({ s }) => s.health.chooseFood);
    if (await save(form)) setStored(true);
  }

  async function remove() {
    const empty = habits(null);
    if (!(await save(empty, true))) return;
    setForm(empty);
    setStored(false);
  }

  return (
    <form onSubmit={(e) => void submit(e)} aria-label={h.foodTitle}>
      <fieldset className="day-choices">
        <legend>{h.dietQuestion}</legend>
        {DIET_TYPES.map((diet) => (
          <label key={diet}>
            <input
              type="radio"
              name={`${id}-diet`}
              checked={form.diet_type === diet}
              onChange={() => change({ diet_type: diet })}
            />
            <span>
              <strong>{h.diets[diet].label}</strong>
              {h.diets[diet].example && <span className="muted small">{h.diets[diet].example}</span>}
            </span>
          </label>
        ))}
      </fieldset>
      <div role="status">{form.diet_type === "vegan" && <p className="caution">{h.veganNote}</p>}</div>

      <fieldset className="choice-chips" aria-describedby={`${id}-allergies`}>
        <legend>{h.allergyQuestion}</legend>
        {ALLERGENS.map((allergen) => (
          <label key={allergen} className={form.allergies?.includes(allergen) ? "selected" : undefined}>
            <input
              type="checkbox"
              checked={form.allergies?.includes(allergen) ?? false}
              onChange={() => change({ allergies: toggled(form.allergies, allergen) })}
            />
            {h.allergens[allergen]}
          </label>
        ))}
        <label className={form.allergies?.length === 0 ? "selected" : undefined}>
          <input
            type="checkbox"
            checked={form.allergies?.length === 0}
            onChange={() => change({ allergies: form.allergies?.length === 0 ? null : [] })}
          />
          {h.noAllergies}
        </label>
      </fieldset>
      <p id={`${id}-allergies`} className="caution">
        {h.allergyNote}
      </p>

      <label>
        {h.mealsQuestion}
        <select
          value={form.meals_per_day ?? ""}
          onChange={(e) => change({ meals_per_day: e.target.value ? Number(e.target.value) : null })}
        >
          <option value="">{s.start.notAnswered}</option>
          {MEALS_PER_DAY.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small">{h.foodCoach}</p>
      <Ending
        busy={busy}
        error={error}
        done={done}
        label={guided ? t.profile.saveContinue : h.saveFood}
        guided={guided}
        onRemove={stored ? () => void remove() : undefined}
      />
    </form>
  );
}

const habits = (profile: FoodHabits | null): Required<FoodHabits> => ({
  diet_type: profile?.diet_type ?? null,
  allergies: profile?.allergies ?? null,
  meals_per_day: profile?.meals_per_day ?? null,
});

/** What went wrong or was done, and the buttons. */
function Ending({
  busy,
  error,
  done,
  label,
  guided,
  onRemove,
}: {
  busy: boolean;
  error: string | null;
  done: string | null;
  label: string;
  guided: ReactNode;
  onRemove: (() => void) | undefined;
}) {
  const { s } = useI18n();
  return (
    <>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {!guided && (
        <p role="status" className={done ? "notice" : "visually-hidden"}>
          {done}
        </p>
      )}
      <div className="actions">
        <button type="submit" disabled={busy}>
          {label}
        </button>
        {guided ??
          (onRemove && (
            <button type="button" className="secondary" disabled={busy} onClick={onRemove}>
              {s.health.remove}
            </button>
          ))}
      </div>
    </>
  );
}

/** Where foods are added: the athlete's allergies, which nothing here is checked for. Nothing
 * without allergies or while they are not known. */
export function AllergyReminder() {
  const { api } = useSession();
  const { s } = useI18n();
  const [allergies, setAllergies] = useState<readonly Allergen[]>([]);
  useEffect(() => {
    let active = true;
    api.getProfile().then(
      (profile) => active && setAllergies(profile?.allergies ?? []),
      () => undefined, // the page shows its own errors
    );
    return () => {
      active = false;
    };
  }, [api]);
  return allergies.length > 0 ? <p className="caution">{s.health.allergyReminder(allergies)}</p> : null;
}
