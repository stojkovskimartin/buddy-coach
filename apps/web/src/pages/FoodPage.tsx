import type { MealDay, MealEntry, NutritionTargets } from "@buddy/api-client";
import {
  MACROS,
  MEAL_LABEL,
  foodByBarcode,
  formatNumber,
  isBarcode,
  mealForHour,
  parseAmount,
  parseGrams,
  portion,
  searchFoods,
  type Food,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import { failure, LocalizedError, useI18n, useMessage } from "../i18n";
import { useSession } from "../lib/session";
import { PhotoStrip } from "./Photos";
import { PhotoRecognition, useRecognitionStatus } from "./Recognition";

type Meal = MealEntry["meal"];
const MEALS = Object.keys(MEAL_LABEL) as Meal[];

/** A recognised food handed to "Add food": searched in Open Food Facts or typed in. */
interface Prefill {
  mode: "search" | "manual";
  name: string;
  grams: string;
  /** Changes on every hand-over, so the same food can be handed over twice. */
  id: number;
  /** Which recognised food it is; marked as added once it is logged. */
  row: number;
}

/** The food diary of one day: totals against today's targets, entries per meal, and adding food
 * from Open Food Facts (search or barcode) or typed in. */
export function FoodPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const [picked, setPicked] = useState(""); // "" = today in the athlete's time zone
  const [day, setDay] = useState<MealDay | null>(null);
  const [targets, setTargets] = useState<NutritionTargets | null>(null);
  const [error, setError] = useMessage();
  const request = useRef(0);
  const status = useRecognitionStatus();
  const [recognising, setRecognising] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [addedRows, setAddedRows] = useState<readonly number[]>([]);
  const handOver = (mode: Prefill["mode"]) => (row: number, name: string, grams: string) =>
    setPrefill((p) => ({ mode, name, grams, row, id: (p?.id ?? 0) + 1 }));

  const load = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the page
    try {
      // Targets are optional here: without them the diary still shows.
      const [d, t] = await Promise.all([
        api.getMealDay(picked || undefined),
        api.getTodayTargets().catch(() => null),
      ]);
      if (id !== request.current) return;
      setDay(d);
      setTargets(t);
      setError(null);
    } catch (e) {
      if (id === request.current) setError(failure(e));
    }
  }, [api, picked]);

  useEffect(() => {
    void load();
  }, [load]);

  async function remove(entry: MealEntry) {
    try {
      await api.deleteMeal(entry.id);
      await load();
    } catch (e) {
      setError(failure(e));
    }
  }

  const isToday = !picked || picked === targets?.day;
  const canRecognise = isToday && status?.enabled === true;

  return (
    <main className="stack">
      <section className="card" aria-labelledby="food-title">
        <h1 id="food-title">{t.food.title}</h1>
        <label className="inline-label">
          {t.food.day}
          <input
            type="date"
            value={picked || day?.day || ""}
            max={targets?.day}
            onChange={(e) => setPicked(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {!day ? (
          !error && <p className="muted">{t.loading}</p>
        ) : (
          <>
            <Totals day={day} targets={isToday ? targets : null} />
            {MEALS.map((meal) => {
              const entries = day.entries.filter((e) => e.meal === meal);
              if (entries.length === 0) return null;
              return (
                <div key={meal}>
                  <h2>{s.mealLabel[meal]}</h2>
                  <ul className="entries">
                    {entries.map((e) => (
                      <li key={e.id}>
                        <span>
                          {e.name}{" "}
                          <span className="muted">
                            · {formatNumber(e.grams, locale)} {t.units.g} · {formatNumber(Math.round(e.kcal), locale)}{" "}
                            {t.units.kcal}
                          </span>
                        </span>
                        <button
                          type="button"
                          className="link"
                          aria-label={t.food.deleteEntry(e.name)}
                          onClick={() => void remove(e)}
                        >
                          {t.delete}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
            {day.entries.length === 0 && <p className="muted">{t.food.nothing}</p>}
            <h2>{t.food.mealPhotos}</h2>
            <PhotoStrip
              kind="meal"
              title={t.food.mealPhotos}
              range={{ from: day.day, to: day.day }}
              canAdd={isToday}
              action={
                canRecognise
                  ? (photo, n) => (
                      <button
                        type="button"
                        className="link"
                        aria-label={t.recognition.recogniseEntry(n)}
                        onClick={() => {
                          if (photo.id === recognising) return; // its panel is open already
                          setRecognising(photo.id);
                          setAddedRows([]);
                          setPrefill(null);
                        }}
                      >
                        {t.recognition.recognise}
                      </button>
                    )
                  : undefined
              }
            />
            {recognising && canRecognise && (
              <PhotoRecognition
                key={recognising}
                photoId={recognising}
                recipient={status.provider_label}
                addedRows={addedRows}
                onFind={handOver("search")}
                onType={handOver("manual")}
                onClose={() => setRecognising(null)}
              />
            )}
            <p className="muted small">{t.food.photosNote}</p>
          </>
        )}
      </section>
      {isToday && (
        <AddFood
          onAdded={load}
          prefill={prefill}
          onPrefillAdded={(row) => setAddedRows((rows) => [...rows, row])}
        />
      )}
    </main>
  );
}

function Totals({ day, targets }: { day: MealDay; targets: NutritionTargets | null }) {
  const { t, s, locale } = useI18n();
  const rows = [
    { key: "kcal" as const, label: t.food.calories, unit: t.units.kcal },
    ...MACROS.map((m) => ({ key: m.key, label: s.macroLabels[m.key], unit: t.units.g })),
  ];
  return (
    <dl className="totals">
      {rows.map((r) => {
        const eaten = day.totals[r.key];
        const target = targets?.[r.key];
        return (
          <div key={r.key}>
            <dt>{r.label}</dt>
            <dd>
              {formatNumber(Math.round(eaten), locale)}
              {target ? ` / ${formatNumber(target, locale)}` : ""} {r.unit}
              {target ? (
                <progress
                  max={target}
                  value={Math.min(eaten, target)}
                  aria-label={t.food.eatenOfTarget(r.label)}
                />
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function AddFood({
  onAdded,
  prefill,
  onPrefillAdded,
}: {
  onAdded: () => Promise<void>;
  prefill: Prefill | null;
  /** The food logged after a hand-over is that recognised food (its `row`), unless the user
   * cancelled, scanned a barcode or searched for something else in between. */
  onPrefillAdded: (row: number) => void;
}) {
  const { api } = useSession();
  const { t, s } = useI18n();
  // Open Food Facts not reached or not answering: always our own text, never the browser's.
  const lookup = async <T,>(action: () => Promise<T>) => {
    try {
      return await action();
    } catch {
      throw new LocalizedError(({ t }) => t.food.searchUnavailable);
    }
  };
  const [meal, setMeal] = useState<Meal>(() => mealForHour(new Date().getHours()));
  const [query, setQuery] = useState("");
  const [barcode, setBarcode] = useState("");
  const [results, setResults] = useState<Food[] | null>(null);
  const [food, setFood] = useState<Food | null>(null);
  const [grams, setGrams] = useState("100");
  const [manual, setManual] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  const section = useRef<HTMLElement>(null);

  const find = (text: string) =>
    run(async () => {
      setFood(null);
      setResults(await lookup(() => searchFoods(text, fetch)));
    });

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    if (query.trim() !== prefill?.name) waiting.current = null; // another food than the one handed over
    void find(query);
  };

  // A recognised food: search for its name, or open the typed-in form with name and grams.
  const handled = useRef<number | null>(null);
  const waiting = useRef<number | null>(null); // the recognised food handed over and not logged yet
  const logged = async () => {
    if (waiting.current !== null) onPrefillAdded(waiting.current);
    waiting.current = null;
    await onAdded();
  };
  useEffect(() => {
    waiting.current = prefill?.row ?? null;
    if (!prefill) handled.current = null; // another photo: its hand-overs count from 1 again
    if (!prefill || handled.current === prefill.id) return;
    handled.current = prefill.id;
    if (parseGrams(prefill.grams) !== null) setGrams(prefill.grams);
    if (prefill.mode === "manual") {
      setManual(true);
    } else {
      setManual(false);
      setQuery(prefill.name);
      void find(prefill.name);
    }
    section.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [prefill]); // only a new hand-over counts (`find` changes every render)

  const scan = (event: FormEvent) => {
    event.preventDefault();
    const code = barcode.trim();
    if (!isBarcode(code)) return setError(({ t }) => t.food.barcodeError);
    waiting.current = null;
    void run(async () => {
      const found = await lookup(() => foodByBarcode(code, fetch));
      if (!found) throw new LocalizedError(({ t }) => t.food.noBarcode);
      setResults(null);
      setFood(found);
    });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const g = parseGrams(grams);
    if (!food || g === null) return setError(({ t }) => t.food.gramsError);
    void run(async () => {
      await api.logMeal({
        meal,
        name: food.name,
        grams: g,
        ...portion(food.per100g, g),
        source: "open_food_facts",
        barcode: food.barcode,
      });
      setFood(null);
      setResults(null);
      setQuery("");
      setBarcode("");
      await logged();
    });
  };

  const g = parseGrams(grams);
  const preview = food && g !== null ? portion(food.per100g, g) : null;

  return (
    <section className="card" aria-labelledby="add-food-title" ref={section}>
      <h2 id="add-food-title">{t.food.add}</h2>
      <label>
        {t.food.meal}
        <select value={meal} onChange={(e) => setMeal(e.target.value as Meal)}>
          {MEALS.map((m) => (
            <option key={m} value={m}>
              {s.mealLabel[m]}
            </option>
          ))}
        </select>
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {manual ? (
        <ManualFood
          key={prefill?.mode === "manual" ? prefill.id : 0}
          initial={prefill?.mode === "manual" ? prefill : undefined}
          meal={meal}
          onDone={async () => {
            setManual(false);
            await logged();
          }}
          onCancel={() => {
            waiting.current = null;
            setManual(false);
          }}
        />
      ) : (
        <>
          <form className="inline" onSubmit={search} aria-label={t.food.searchForm}>
            <label>
              {t.food.search}
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.food.placeholder}
              />
            </label>
            <button type="submit" disabled={busy || !query.trim()}>
              {t.food.searchButton}
            </button>
          </form>
          <form className="inline" onSubmit={scan} aria-label={t.food.barcodeForm}>
            <label>
              {t.food.barcode}
              <input inputMode="numeric" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </label>
            <button type="submit" disabled={busy || !barcode.trim()}>
              {t.food.find}
            </button>
          </form>
          {results && (
            <ul className="entries" aria-label={t.food.results}>
              {results.length === 0 && <li className="muted">{t.food.noMatch}</li>}
              {results.map((f) => (
                <li key={f.barcode}>
                  <span>
                    {f.name}{" "}
                    <span className="muted">
                      {f.brand ? `· ${f.brand} ` : ""}· {Math.round(f.per100g.kcal)} {t.food.per100g}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="link"
                    aria-label={t.food.chooseEntry(f.name)}
                    onClick={() => {
                      setFood(f);
                      setResults(null);
                    }}
                  >
                    {t.food.choose}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {food && (
            <form onSubmit={add} aria-label={t.food.portion}>
              <p>
                <strong>{food.name}</strong>
                {food.brand && <span className="muted"> · {food.brand}</span>}
              </p>
              <label>
                {t.food.gramsEaten}
                <input inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} />
              </label>
              {preview && (
                <p className="muted">
                  {t.food.preview(Math.round(preview.kcal), preview.protein_g, preview.carbs_g, preview.fat_g)}
                </p>
              )}
              <button type="submit" disabled={busy || !preview}>
                {t.food.addTo(s.mealLabel[meal])}
              </button>
            </form>
          )}
          <button type="button" className="link" onClick={() => setManual(true)}>
            {t.food.typeInstead}
          </button>
          <p className="muted small">{s.offAttribution}</p>
        </>
      )}
    </section>
  );
}

function ManualFood({
  initial,
  meal,
  onDone,
  onCancel,
}: {
  /** A recognised food's name and grams. */
  initial?: { name: string; grams: string } | undefined;
  meal: Meal;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const { api } = useSession();
  const { t, s } = useI18n();
  const [fields, setFields] = useState({
    name: initial?.name ?? "",
    grams: initial?.grams ?? "",
    kcal: "",
    protein_g: "",
    carbs_g: "",
    fat_g: "",
  });
  const [error, setError] = useMessage();
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const grams = parseGrams(fields.grams);
    const values = {
      kcal: parseAmount(fields.kcal),
      protein_g: parseAmount(fields.protein_g || "0"),
      carbs_g: parseAmount(fields.carbs_g || "0"),
      fat_g: parseAmount(fields.fat_g || "0"),
    };
    if (!fields.name.trim() || grams === null || Object.values(values).some((v) => v === null)) {
      return setError(({ t }) => t.food.manualError);
    }
    setBusy(true);
    setError(null);
    try {
      await api.logMeal({
        meal,
        name: fields.name.trim(),
        grams,
        ...(values as Record<keyof typeof values, number>),
      });
      await onDone();
    } catch (e) {
      setError(failure(e));
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof fields, label: string) => (
    <label>
      {label}
      <input
        inputMode={key === "name" ? "text" : "decimal"}
        maxLength={key === "name" ? 120 : 8}
        value={fields[key]}
        onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <form onSubmit={submit} aria-label={t.food.manualForm}>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {field("name", t.food.foodName)}
      {field("grams", t.food.gramsEaten)}
      <p className="muted small">{t.food.forPortion}</p>
      {field("kcal", t.food.kcalField)}
      {field("protein_g", t.food.proteinField)}
      {field("carbs_g", t.food.carbsField)}
      {field("fat_g", t.food.fatField)}
      <button type="submit" disabled={busy}>
        {t.food.addTo(s.mealLabel[meal])}
      </button>
      <button type="button" className="link" onClick={onCancel}>
        {t.food.back}
      </button>
    </form>
  );
}
