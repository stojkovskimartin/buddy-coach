import {
  RACE_CATEGORIES,
  RACE_REGIONS,
  RACES,
  filterRaces,
  formatDistance,
  monthName,
  raceGoalPrefill,
  type RaceCategory,
  type RaceEvent,
  type RaceRegion,
} from "@buddy/shared";
import { useEffect, useMemo, useState } from "react";

import { failure, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";
import { useUnits } from "../lib/units";
import { GoalForm } from "./DashboardPage";

/**
 * Curated, independent catalogue of worldwide marathons, half marathons, trail ultras and
 * triathlons. Setting a race as a goal prefills GoalForm in create mode with canonical metric km
 * and a future typical-month placeholder date so the athlete always confirms the official date.
 */
export function RacesPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [units] = useUnits();
  const [category, setCategory] = useState<RaceCategory | "all">("all");
  const [region, setRegion] = useState<RaceRegion | "all">("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<RaceEvent | null>(null);
  const [hasPrimary, setHasPrimary] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useMessage();

  useEffect(() => {
    let active = true;
    api.listGoals("active").then(
      (goals) => {
        if (!active) return;
        setHasPrimary(goals.some((g) => g.priority === "primary"));
      },
      (e: unknown) => active && setError(failure(e)),
    );
    return () => {
      active = false;
    };
  }, [api]);

  const races = useMemo(
    () => filterRaces(RACES, { category, region, query }),
    [category, region, query],
  );

  const prefill = useMemo(() => (selected ? raceGoalPrefill(selected) : undefined), [selected]);

  return (
    <main className="stack">
      <header className="page-header">
        <div>
          <h1>{s.races.title}</h1>
          <p className="muted">{s.races.intro}</p>
        </div>
      </header>

      <section className="card" aria-label={s.races.title}>
        <p className="muted">{s.races.disclaimer}</p>
        <div className="grid">
          <label>
            {s.races.searchLabel}
            <input
              type="search"
              placeholder={s.races.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <label>
            {s.races.categoryLabel}
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as RaceCategory | "all")}
            >
              <option value="all">{s.races.all}</option>
              {RACE_CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {s.races.categories[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {s.races.regionLabel}
            <select
              value={region}
              onChange={(e) => setRegion(e.target.value as RaceRegion | "all")}
            >
              <option value="all">{s.races.all}</option>
              {RACE_REGIONS.map((value) => (
                <option key={value} value={value}>
                  {s.races.regions[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {savedNotice && (
        <p role="status" className="notice">
          {savedNotice}
        </p>
      )}

      {selected && prefill && (
        <section className="card" aria-label={selected.name}>
          <p className="muted">{s.races.dateHint}</p>
          <p className="muted">{s.races.taperHint}</p>
          <GoalForm
            key={selected.id}
            prefill={prefill}
            hasPrimary={hasPrimary}
            onCancel={() => setSelected(null)}
            onSaved={(created) => {
              if (created?.priority === "primary") setHasPrimary(true);
              setSavedNotice(s.races.goalSaved(created?.title ?? selected.name));
              setSelected(null);
            }}
          />
        </section>
      )}

      {races.length === 0 ? (
        <p className="muted">{s.races.empty}</p>
      ) : (
        <ul className="stack" style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {races.map((race) => {
            const monthLabel = monthName(race.typicalMonth, locale);
            return (
              <li key={race.id} className="card">
                <div className="card-header">
                  <div>
                    <h2>{race.name}</h2>
                    <p className="muted">
                      {race.city}, {race.country} · {s.races.categories[race.category]} ·{" "}
                      {formatDistance(race.distanceKm, locale, units)}
                      {race.isFlagshipDistance ? ` (${s.races.flagshipDistance})` : ""}
                    </p>
                  </div>
                </div>
                <p>{race.notes[locale]}</p>
                <p className="muted">{s.races.typicalMonth(monthLabel)}</p>
                <div className="actions">
                  <button
                    type="button"
                    onClick={() => {
                      setSavedNotice(null);
                      setSelected(race);
                    }}
                  >
                    {s.races.setAsGoal}
                  </button>
                  <a
                    href={race.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="button secondary"
                  >
                    {s.races.officialSite}
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {races.length > 0 && (
        <p className="muted" aria-live="polite">
          {races.length} / {RACES.length} · {t.shell.nav.races}
        </p>
      )}
    </main>
  );
}
