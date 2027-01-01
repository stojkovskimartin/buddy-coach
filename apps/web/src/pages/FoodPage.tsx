import { newMessageId, type MealDay, type MealEntry, type MealEntryIn, type NutritionTargets, type Photo } from "@buddy/api-client";
import {
  MEAL_LABEL,
  addingOnce,
  commonFoods,
  copyable,
  daysBefore,
  diaryDay,
  foodByBarcode,
  formatDate,
  formatNumber,
  holdsFoods,
  isBarcode,
  mealForHour,
  parseGrams,
  parseWorkoutDay,
  portion,
  portionEntry,
  sameAsBefore,
  searchFoods,
  splitGrams,
  sumValues,
  typedEntry,
  type FoodChoice,
} from "@buddy/shared";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useSearchParams } from "react-router-dom";

import { failure, LocalizedError, useI18n, useMessage, type TextPick } from "../i18n";
import { DateField } from "../lib/DateField";
import { keepFocus, losesFocus } from "../lib/focus";
import { CameraIcon } from "../lib/icons";
import { useSession } from "../lib/session";
import { DayTotals } from "./DayTotals";
import { AllergyReminder } from "./HealthAndFood";
import { MicronutrientsCard } from "./MicronutrientsCard";
import { NumbersPaused } from "./NumbersPaused";
import { EditEntry } from "./EditEntry";
import { PhotoStrip, PhotoUpload } from "./Photos";
import { PhotoRecognition, useRecognitionStatus } from "./Recognition";

type Meal = MealEntry["meal"];
const MEALS = Object.keys(MEAL_LABEL) as Meal[];

/** A food to add; the page puts the day it shows on it. */
type NewEntry = Omit<MealEntryIn, "id" | "day" | "eaten_at">;

/** A recognised food handed to "Add food": searched in Open Food Facts or typed in. */
interface Prefill {
  mode: "search" | "manual";
  name: string;
  /** What to search for (the English name, which finds more products). */
  query: string;
  grams: string;
  /** Changes on every hand-over, so the same food can be handed over twice. */
  id: number;
  /** Which recognised food it is; marked as added once it is logged. */
  row: number;
  /** The day of its photo: the food goes there, also when another day is shown by now. */
  day: string;
}

/** Tells one copy button from another: what it copies and where to ("" = today). */
const copyKey = (foods: readonly MealEntry[], day = "") => `${foods[0]!.id} ${day}`;

/** The food diary of one day, today or earlier: what was eaten against the targets, food from a
 * photo, entries per meal to correct, delete or copy, and adding food from the built-in table, Open Food
 * Facts (search or barcode), the foods used lately, or typed in. */
export function FoodPage() {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  /** The day chosen is in the address, so a reload and Back keep it; "" (also for what is no date)
   * = today in the athlete's time zone. */
  const [params, setParams] = useSearchParams();
  const picked = parseWorkoutDay(params.get("day") ?? "") ?? "";
  const [today, setToday] = useState<string | null>(null); // the athlete's today, from the server
  const knownToday = useRef<string | null>(null); // `today` for `load`
  const [day, setDay] = useState<MealDay | null>(null);
  /** The day before the one shown: its meals are offered for the empty ones. */
  const [before, setBefore] = useState<MealDay | null>(null);
  const [targets, setTargets] = useState<NutritionTargets | "paused" | null>(null);
  const [recent, setRecent] = useState<MealEntry[]>([]);
  const [error, setError] = useMessage();
  /** The page was out of sight: the server's today may be another one than it says. */
  const stale = useRef(false);
  /** The day of the food logged last, for the message that says so. */
  const loggedOn = useRef("");
  /** What was done, said once and where the user is: in the diary, or in "Add food" below it. */
  const [done, setDone] = useMessage();
  const [added, setAdded] = useMessage();
  /** The entries a copied meal has just added, for "Undo". */
  const [undoable, setUndoable] = useState<readonly string[]>([]);
  const lastCopied = useRef(undoable); // `undoable` for an "Undo" that ends later
  const offerUndo = (ids: readonly string[]) => {
    lastCopied.current = ids;
    setUndoable(ids);
  };
  const title = useRef<HTMLHeadingElement>(null);
  const undoButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // On small screens it can be below the fold of the title, which has the focus by now.
    if (undoable.length > 0 && document.activeElement === title.current) {
      undoButton.current?.scrollIntoView?.({ block: "center" });
    }
  }, [undoable]);
  /** The copies under way (`copyKey`), until the diary has loaded again: a second tap on the same
   * one adds nothing twice, and other meals can be copied meanwhile. */
  const copying = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const undoing = useRef<readonly string[] | null>(null); // what is being removed
  const [once] = useState(() => addingOnce(newMessageId));
  const request = useRef(0);
  const status = useRecognitionStatus();
  const [meal, setMeal] = useState<Meal>(() => mealForHour(new Date().getHours()));
  /** The photo whose food is shown and the day it belongs to; `run` changes each time a panel opens;
   * `focus`: it takes the focus. */
  const [recognising, setRecognising] = useState<{ photo: string; day: string; run: number; focus: boolean } | null>(
    null,
  );
  const runs = useRef(0); // a food saved late marks no row of a panel opened later
  /** Counts the changes of the day, so what ends late knows whether its day is still shown. */
  const [visit, setVisit] = useState(0);
  const visits = useRef(0);
  const [photoVersion, setPhotoVersion] = useState(0);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [addedRows, setAddedRows] = useState<readonly number[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const formOpen = useRef<string | null>(null); // `editing` for a save that ends later
  const focusEdit = useRef<string | null>(null); // the entry whose Edit button gets focus back
  const photoStart = useRef<HTMLDivElement>(null);
  const handOver = (mode: Prefill["mode"], photoDay: string) => (row: number, name: string, query: string, grams: string) =>
    setPrefill((p) => ({ mode, name, query, grams, row, day: photoDay, id: (p?.id ?? 0) + 1 }));

  const load = useCallback(async () => {
    const dayBefore = (of: string) => api.getMealDayBefore(of).catch(() => null);
    const expected = picked || knownToday.current;
    // At once when the day is known, and never waited for: the diary shows without it.
    const early = expected ? { of: expected, meals: dayBefore(expected) } : null;
    const id = ++request.current; // only the newest request may update the page
    try {
      // Targets and recent foods are optional here: without them the diary still shows.
      const [d, t, r, now] = await Promise.all([
        api.getMealDay(picked || undefined),
        api.getTodayTargets().catch(() => null),
        api.recentFoods().catch(() => []),
        picked && (!knownToday.current || stale.current) ? api.getMealDay().then((d) => d.day) : knownToday.current,
      ]);
      if (id !== request.current) return;
      stale.current = false;
      setDay(d);
      setTargets(t);
      setRecent(r);
      knownToday.current = picked ? now : d.day;
      setToday(knownToday.current);
      setError(null);
      void (early?.of === d.day ? early.meals : dayBefore(d.day)).then((b) => {
        if (id === request.current) setBefore(b);
      });
      return d;
    } catch (e) {
      if (id === request.current) setError(failure(e));
      return;
    }
  }, [api, picked]);

  // After something was saved: the day shown by then, which may be another than the one saved on.
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
    void load();
  }, [load]);
  const reload = () => latest.current();
  useEffect(() => {
    // A tab left open overnight shows the new day when it is visible again.
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      stale.current = true;
      void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  function show(next: string) {
    setParams(next && next !== today ? { day: next } : {}, { replace: true });
  }

  // Another day, also by the menu's link to this page: what was open belongs to the day left.
  const shownDay = useRef(picked);
  useLayoutEffect(() => {
    if (shownDay.current === picked) return;
    shownDay.current = picked;
    visits.current += 1;
    setVisit(visits.current);
    recognise(null);
    edit(null);
    nothingDone();
    setError(null);
  }); // `picked` alone decides; the functions change every render

  function nothingDone() {
    setDone(null);
    setAdded(null);
    offerUndo([]);
  }

  /** Says how many foods were added; on another day by now, also to which day. */
  function sayAdded(count: number, where: typeof setDone) {
    const day = loggedOn.current;
    const dated: TextPick = ({ t, locale }) => t.food.entriesAddedOn(count, formatDate(day, locale, "medium"));
    const plain: TextPick = ({ t }) => t.food.entriesAdded(count);
    if (visits.current !== visit) return setDone(day ? dated : plain);
    // Read when shown: past midnight, loading the diary again moves the page to the new day.
    // Before any day has loaded none is shown, and the server took its own.
    where((i18n) => (!day || day === (picked || knownToday.current) ? plain : dated)(i18n));
  }

  function edit(entryId: string | null) {
    formOpen.current = entryId;
    setEditing(entryId);
  }

  function recognise(photo: { id: string; day: string } | null, focus = true) {
    runs.current += 1;
    setRecognising(photo === null ? null : { photo: photo.id, day: photo.day, run: runs.current, focus });
    setAddedRows([]);
    setPrefill(null);
  }

  async function uploaded(photo: Photo) {
    setPhotoVersion((v) => v + 1);
    // On another day by now: the photo is kept, but its food must not go to that day.
    if (visits.current === visit) recognise(photo, losesFocus(photoStart.current));
  }

  async function remove(entry: MealEntry, item: Element | null) {
    nothingDone();
    try {
      await api.deleteMeal(entry.id);
      setDone(({ t }) => t.food.entryDeleted(entry.name));
      keepFocus(title.current, item); // the entry goes, and its button with it
      await reload();
    } catch (e) {
      setError(failure(e));
    }
  }

  /** Adds the foods of a meal to the day shown, or to today (the server's), all or none. */
  async function copy(foods: readonly MealEntry[], day: string | undefined, item: Element | null) {
    const key = copyKey(foods, day);
    if (copying.current.has(key)) return;
    copying.current.add(key);
    setBusy(new Set(copying.current));
    nothingDone();
    setError(null);
    // "Same as yesterday" is for the empty meal on screen; "Copy to today" adds to what is there.
    const request = { entries: foods.map((e) => e.id), ...(day ? { day, only_if_empty: true } : {}) };
    // The same button is another wish on another day.
    const target = day ?? knownToday.current;
    async function send() {
      const added = await once({ ...request, target }, (id) => api.copyMeal({ ...request, id }));
      loggedOn.current = added[0]!.day;
      keepFocus(title.current, item); // what was done is said below it, and the offer goes
      sayAdded(added.length, setDone);
      offerUndo(added.map((e) => e.id));
    }
    try {
      await send();
      await reload();
    } catch (e) {
      keepFocus(title.current, item);
      const now = await reload(); // the server may have stored it, or the meal is another one by now
      // Stored although the answer was lost: the same request again adds nothing and names the entries.
      const stored = now !== undefined && now.day === day && holdsFoods(now.entries, foods);
      if (!stored || !(await send().then(() => true, () => false))) setError(failure(e));
    } finally {
      copying.current.delete(key);
      setBusy(new Set(copying.current));
    }
  }

  /** Removes exactly what `copy` added. After a failure it can be tried again. */
  async function undo(button: Element) {
    const ids = undoable;
    if (undoing.current === ids) return;
    undoing.current = ids;
    setError(null);
    try {
      await api.deleteMeals([...ids]);
      // Another meal copied meanwhile has its own message and "Undo": they stay.
      if (lastCopied.current !== ids && lastCopied.current.length > 0) return await reload();
      nothingDone();
      setDone(({ t }) => t.food.undone(ids.length));
      keepFocus(title.current, button);
      await reload();
    } catch (e) {
      await reload();
      setError(failure(e));
    } finally {
      if (undoing.current === ids) undoing.current = null;
    }
  }

  function closeEdit(entry: MealEntry) {
    if (formOpen.current !== entry.id) return; // saved late: another entry's form is open by now
    if (losesFocus(document.querySelector("form.edit-entry"))) focusEdit.current = entry.id;
    edit(null);
  }

  const { current, oldest, isToday, canAdd } = diaryDay(picked, today);
  /** The day asked for once it is loaded, never another day's food under its date. */
  const shown = day !== null && day.day === current ? day : null;
  const canRecognise = canAdd && status?.enabled === true;
  /** The app hides food numbers: food is logged without them in view (ADR-0021). */
  const quiet = day?.numbers_paused === true || targets === "paused";

  /** Logs a food on the day shown, also today: the server's day may be the next one by now, on a page
   * left open over midnight. After a failure the diary is loaded again, because the server
   * may have stored the food before the connection was lost; the caller shows the error, or the
   * page does when the athlete has gone to another day. */
  async function log(entry: NewEntry, photoDay?: string) {
    nothingDone();
    try {
      // Out of sight and not loaded since: the server says which day it is. A food of a photo goes to
      // the photo's day.
      const day = photoDay || (!picked && stale.current ? (await api.getMealDay()).day : current);
      const request = day ? { ...entry, day } : entry;
      const logged = await once(request, (id) => api.logMeal({ ...request, id }));
      loggedOn.current = day;
      return logged;
    } catch (e) {
      const reloaded = reload();
      if (visits.current !== visit) void reloaded.then(() => setError(failure(e)));
      throw e;
    }
  }

  return (
    <main className="stack">
      <section className="card" aria-labelledby="food-title">
        <h1 id="food-title" ref={title} tabIndex={-1}>
          {t.food.title}
        </h1>
        <div className="day-nav">
          <button
            type="button"
            className="secondary"
            aria-label={t.food.previousDay}
            disabled={!current || current === oldest}
            onClick={() => show(daysBefore(current, 1))}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <DateField
            label={<span className="visually-hidden">{t.food.day}</span>}
            value={current}
            min={oldest ?? undefined}
            max={today ?? undefined}
            onChange={(e) => show(e.target.value)}
          />
          <button
            type="button"
            className="secondary"
            aria-label={t.food.nextDay}
            disabled={isToday || !current}
            onClick={() => show(daysBefore(current, -1))}
          >
            <span aria-hidden="true">›</span>
          </button>
          {!isToday && (
            <button type="button" className="ghost" onClick={() => show("")}>
              {t.food.today}
            </button>
          )}
        </div>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <AllergyReminder />
        {shown && (
          <>
            {quiet ? (
              <NumbersPaused />
            ) : (
              <>
                <DayTotals eaten={shown.totals} targets={targets} />
                {!isToday && targets && <p className="muted small">{t.food.todaysTargets}</p>}
              </>
            )}
            {isToday && canRecognise && (
              <div className="photo-start" ref={photoStart}>
                <PhotoUpload
                  kind="meal"
                  label={t.recognition.start}
                  className=""
                  icon={<CameraIcon />}
                  onUploaded={uploaded}
                />
                <p className="muted small">{t.recognition.startHint}</p>
              </div>
            )}
            {recognising && canRecognise && (
              <PhotoRecognition
                key={recognising.run}
                photoId={recognising.photo}
                takeFocus={recognising.focus}
                recipient={status.provider_label}
                meal={meal}
                onMeal={setMeal}
                addedRows={addedRows}
                quiet={quiet}
                onAdd={async (row, entry) => {
                  await log(entry, recognising.day);
                  setAddedRows((rows) => (runs.current === recognising.run ? [...rows, row] : rows));
                }}
                onAdded={async (count, unseen) => {
                  if (count > 0) sayAdded(count, setDone);
                  await reload();
                  if (unseen) setError(unseen);
                }}
                onFind={handOver("search", recognising.day)}
                onType={handOver("manual", recognising.day)}
                onClose={() => {
                  recognise(null);
                  title.current?.focus(); // the panel and its buttons are gone
                }}
              />
            )}
          </>
        )}
        {/* One place for both, there all the time, so that screen readers announce it. */}
        <p role="status" className={!shown ? "muted" : done ? "notice" : "visually-hidden"}>
          {shown ? done : !error && t.loading}
        </p>
        {shown && done && undoable.length > 0 && (
          <button
            type="button"
            className="secondary undo"
            ref={undoButton}
            aria-label={t.food.undoAdded(undoable.length)}
            onClick={(event) => void undo(event.currentTarget)}
          >
            {t.food.undo}
          </button>
        )}
        {shown && (
          <>
            {MEALS.map((slot) => {
              const entries = shown.entries.filter((e) => e.meal === slot);
              if (entries.length === 0) {
                const same = canAdd && before?.day === daysBefore(shown.day, 1) ? sameAsBefore(shown.entries, before.entries, slot) : [];
                if (same.length === 0) return null;
                const label = isToday ? t.food.sameAsYesterday : t.food.sameAsDayBefore;
                return (
                  <div key={slot} className="same-meal">
                    <h2>{s.mealLabel[slot]}</h2>
                    <p className="muted small" id={`same-${slot}`}>
                      {same.map((e) => `${e.name} ${formatNumber(e.grams, locale)} ${t.units.g}`).join(" · ")}
                      {!quiet && ` – ${formatNumber(Math.round(sumValues(same).kcal), locale)} ${t.units.kcal}`}
                    </p>
                    <button
                      type="button"
                      className="secondary"
                      aria-label={t.food.addSame(label, same.length, s.mealLabel[slot])}
                      aria-describedby={`same-${slot}`}
                      aria-busy={busy.has(copyKey(same, shown.day))}
                      disabled={busy.has(copyKey(same, shown.day))}
                      onClick={(event) => void copy(same, shown.day, event.currentTarget.parentElement)}
                    >
                      {label}
                    </button>
                  </div>
                );
              }
              // Of an earlier day, however long ago; a day still to come has none.
              const forToday = today !== null && shown.day < today ? copyable(entries, slot) : [];
              return (
                <div key={slot}>
                  <div className="meal-head">
                    <h2>{s.mealLabel[slot]}</h2>
                    {forToday.length > 0 && (
                      <button
                        type="button"
                        className="link"
                        aria-label={t.food.copyMealToday(s.mealLabel[slot])}
                        aria-busy={busy.has(copyKey(forToday))}
                        disabled={busy.has(copyKey(forToday))}
                        onClick={(event) => void copy(forToday, undefined, event.currentTarget)}
                      >
                        {t.food.copyToday}
                      </button>
                    )}
                  </div>
                  <ul className="entries">
                    {entries.map((e) =>
                      editing === e.id ? (
                        <li key={e.id}>
                          <EditEntry
                            entry={e}
                            quiet={quiet}
                            onSaved={async () => {
                              await reload();
                              closeEdit(e);
                              setDone(({ t }) => t.food.entrySaved);
                            }}
                            onCancel={() => closeEdit(e)}
                          />
                        </li>
                      ) : (
                        <li key={e.id}>
                          <span>
                            {e.name}{" "}
                            <span className="muted small entry-values">
                              {formatNumber(e.grams, locale)} {t.units.g}
                              {!quiet && ` · ${formatNumber(Math.round(e.kcal), locale)} ${t.units.kcal}`}
                            </span>
                          </span>
                          <span className="entry-actions">
                            <button
                              type="button"
                              className="link"
                              aria-label={t.food.editEntry(e.name)}
                              ref={(button) => {
                                if (button && focusEdit.current === e.id) {
                                  focusEdit.current = null;
                                  button.focus();
                                }
                              }}
                              onClick={() => {
                                nothingDone();
                                edit(e.id);
                              }}
                            >
                              {t.food.edit}
                            </button>
                            <button
                              type="button"
                              className="link"
                              aria-label={t.food.deleteEntry(e.name)}
                              onClick={(event) => void remove(e, event.currentTarget.closest("li"))}
                            >
                              {t.delete}
                            </button>
                          </span>
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              );
            })}
            {shown.entries.length === 0 && <p className="muted">{t.food.nothing}</p>}
            {!canAdd && <p className="muted">{today && picked > today ? t.food.notYet : t.food.outOfRange}</p>}
            <h2>{t.food.mealPhotos}</h2>
            <PhotoStrip
              kind="meal"
              title={t.food.mealPhotos}
              range={{ from: shown.day, to: shown.day }}
              canAdd={isToday}
              version={photoVersion}
              action={
                canRecognise
                  ? (photo, n) => (
                      <button
                        type="button"
                        className="link"
                        aria-label={t.recognition.recogniseEntry(n)}
                        onClick={() => {
                          // Its panel is open already: keep it as it is.
                          if (photo.id !== recognising?.photo) recognise({ id: photo.id, day: shown.day });
                        }}
                      >
                        {t.recognition.recognise}
                      </button>
                    )
                  : undefined
              }
            />
            <p className="muted small">{t.food.photosNote}</p>
          </>
        )}
      </section>
      {canAdd && (
        <AddFood
          key={picked}
          day={current}
          quiet={quiet}
          title={isToday ? t.food.add : t.food.addOn(formatDate(picked, locale, "medium"))}
          meal={meal}
          onMeal={setMeal}
          recent={recent}
          log={log}
          added={added}
          onAdded={() => {
            sayAdded(1, setAdded);
            return reload();
          }}
          prefill={prefill}
          // Of the panel it was handed over from, not of one opened later.
          onPrefillAdded={(row) =>
            setAddedRows((rows) => (runs.current === recognising?.run ? [...rows, row] : rows))
          }
        />
      )}
      {!quiet && <MicronutrientsCard />}
    </main>
  );
}

function AddFood({
  title,
  day,
  quiet,
  meal,
  onMeal,
  recent,
  log,
  added,
  onAdded,
  prefill,
  onPrefillAdded,
}: {
  title: string;
  /** The day shown ("" while unknown). */
  day: string;
  /** Without food numbers in view, so the form to type them in is not there either. */
  quiet: boolean;
  meal: Meal;
  onMeal: (meal: Meal) => void;
  /** Foods used lately, to add again as they were. */
  recent: readonly MealEntry[];
  log: (entry: NewEntry, photoDay?: string) => Promise<unknown>;
  /** What was just added here: shown at the top of this card, where the focus goes too. */
  added: string | null;
  onAdded: () => Promise<unknown>;
  prefill: Prefill | null;
  /** The food logged after a hand-over is that recognised food (its `row`), unless the user
   * cancelled, scanned a barcode, searched for or typed in something else in between. */
  onPrefillAdded: (row: number) => void;
}) {
  const { t, s, locale } = useI18n();
  // Open Food Facts not reached or not answering: always our own text, never the browser's.
  const lookup = async <T,>(action: () => Promise<T>) => {
    try {
      return await action();
    } catch {
      throw new LocalizedError(({ t }) => t.food.searchUnavailable);
    }
  };
  const [query, setQuery] = useState("");
  const [barcode, setBarcode] = useState("");
  const [results, setResults] = useState<FoodChoice[] | null>(null);
  const [food, setFood] = useState<FoodChoice | null>(null);
  const [grams, setGrams] = useState("100");
  /** The typed-in form is open, empty or with a recognised food's name and grams. */
  const [manual, setManual] = useState<{ name: string; grams: string } | "empty" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useMessage();

  async function run(action: () => Promise<unknown>) {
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
  const heading = useRef<HTMLHeadingElement>(null);
  const gramsInput = useRef<HTMLInputElement>(null);
  const barcodeForm = useRef<HTMLFormElement>(null);
  const typeInstead = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // "Choose" is gone, or the barcode is found; the grams come next.
    if (food) keepFocus(gramsInput.current, barcodeForm.current);
  }, [food]);

  const searches = useRef(0); // only the newest search may change the list
  const [searching, setSearching] = useState(false);
  const stopSearch = () => {
    searches.current += 1;
    setSearching(false);
  };

  async function find(text: string) {
    const id = ++searches.current;
    tasks.current += 1;
    setFood(null);
    setError(null);
    setSearching(true);
    const common = commonFoods(text, locale);
    // At once: Open Food Facts can be slow or down, and one of these can be picked meanwhile.
    setResults(common.length > 0 ? common : null);
    try {
      const products = await lookup(() => searchFoods(text, fetch));
      if (id === searches.current) setResults([...common, ...products]);
    } catch (e) {
      if (id === searches.current) setError(failure(e));
    } finally {
      if (id === searches.current) setSearching(false);
    }
  }

  /** The photo's day while its food is handed over and not logged yet. */
  const photoDay = () => (waiting.current !== null ? prefill?.day : undefined);

  const search = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) return;
    if (query.trim() !== prefill?.query) waiting.current = null; // another food than the one handed over
    const { text, grams: typed } = splitGrams(query); // "100 g rice"
    if (typed) setGrams(typed);
    void find(text);
  };

  // A recognised food: search for its name, or open the typed-in form with name and grams.
  const handled = useRef<number | null>(null);
  const waiting = useRef<number | null>(null); // the recognised food handed over and not logged yet
  /** Counts what the user began here (a hand-over, a search, a barcode, a form opened or closed): a
   * save that ends after the next one began must not close or mark that. */
  const tasks = useRef(0);
  /** Call when a save starts; the function it returns ends it: marks the recognised food the save
   * began with, and runs `close` if nothing else was begun meanwhile. */
  const saving = () => {
    const task = tasks.current;
    const row = waiting.current;
    return async (close: () => void, typedName?: string) => {
      // Typed in after a search: only under the name handed over is it that food.
      const other = prefill?.mode === "search" && typedName !== undefined && typedName !== prefill.name;
      if (row !== null && !other) onPrefillAdded(row);
      if (task === tasks.current) {
        waiting.current = null;
        close();
      }
      await onAdded();
    };
  };
  useEffect(() => {
    waiting.current = prefill?.row ?? null;
    if (!prefill) handled.current = null; // another photo: its hand-overs count from 1 again
    if (!prefill || handled.current === prefill.id) return;
    handled.current = prefill.id;
    tasks.current += 1;
    if (parseGrams(prefill.grams) !== null) setGrams(prefill.grams);
    if (prefill.mode === "manual") {
      setManual({ name: prefill.name, grams: prefill.grams });
    } else {
      setManual(null);
      setQuery(prefill.query);
      void find(prefill.query);
    }
    section.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }, [prefill]); // only a new hand-over counts (`find` changes every render)

  const scan = (event: FormEvent) => {
    event.preventDefault();
    const code = barcode.trim();
    if (!isBarcode(code)) return setError(({ t }) => t.food.barcodeError);
    waiting.current = null;
    tasks.current += 1;
    stopSearch();
    void run(async () => {
      const found = await lookup(() => foodByBarcode(code, fetch));
      if (!found) throw new LocalizedError(({ t, s }) => (quiet ? s.nothingFound : t.food.noBarcode));
      setResults(null);
      setFood(found);
    });
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const form = event.currentTarget;
    const g = parseGrams(grams);
    if (!food || g === null) return setError(({ t }) => t.food.gramsError);
    void run(async () => {
      const end = saving();
      await log({ meal, ...portionEntry(food, g) }, photoDay());
      await end(() => {
        setFood(null);
        setResults(null);
        setQuery((typed) => (typed === query ? "" : typed));
        setBarcode((typed) => (typed === barcode ? "" : typed));
        keepFocus(heading.current, form);
      });
    });
  };

  const addAgain = (entry: MealEntry) =>
    void run(async () => {
      const { name, grams, kcal, protein_g, carbs_g, fat_g, source, barcode } = entry;
      await log({ meal, name, grams, kcal, protein_g, carbs_g, fat_g, source, barcode });
      keepFocus(heading.current);
      await onAdded();
    });

  const g = parseGrams(grams);
  const otherDay = photoDay() !== undefined && photoDay() !== day ? photoDay()! : null;
  const note = otherDay && (
    <p>
      <strong>{t.food.addOn(formatDate(otherDay, locale, "medium"))}</strong>
    </p>
  );
  const preview = food && g !== null ? portion(food.per100g, g) : null;

  return (
    <section className="card" aria-labelledby="add-food-title" ref={section}>
      <h2 id="add-food-title" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      <p role="status" className={added ? "notice" : "visually-hidden"}>
        {added}
      </p>
      <label>
        {t.food.meal}
        <select value={meal} onChange={(e) => onMeal(e.target.value as Meal)}>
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
      {manual && !quiet ? (
        <ManualFood
          key={prefill?.id ?? 0}
          initial={manual === "empty" ? undefined : manual}
          meal={meal}
          note={note}
          log={async (entry) => {
            const end = saving();
            await log(entry, photoDay());
            return (form) =>
              end(() => {
                setManual(null);
                keepFocus(heading.current, form);
              }, entry.name);
          }}
          onCancel={() => {
            tasks.current += 1;
            waiting.current = null;
            flushSync(() => setManual(null));
            typeInstead.current?.focus();
          }}
        />
      ) : (
        <>
          {recent.length > 0 && (
            <div className="recent" role="group" aria-labelledby="recent-title">
              <h3 id="recent-title">{t.food.recent}</h3>
              <ul>
                {recent.map((f) => (
                  <li key={f.id}>
                    <button
                      type="button"
                      className="chip"
                      disabled={busy}
                      aria-label={t.food.addRecent(f.name, formatNumber(f.grams, locale), s.mealLabel[meal])}
                      onClick={() => addAgain(f)}
                    >
                      + {f.name} · {formatNumber(f.grams, locale)} {t.units.g}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <form className="inline" onSubmit={search} aria-label={t.food.searchForm}>
            <label>
              {t.food.search}
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t.food.placeholder}
              />
            </label>
            <button type="submit" disabled={busy || searching || !query.trim()}>
              {t.food.searchButton}
            </button>
          </form>
          <form ref={barcodeForm} className="inline" onSubmit={scan} aria-label={t.food.barcodeForm}>
            <label>
              {t.food.barcode}
              <input inputMode="numeric" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </label>
            <button type="submit" disabled={busy || !barcode.trim()}>
              {t.food.find}
            </button>
          </form>
          {searching && <p className="muted">{t.loading}</p>}
          {results && (
            <ul className="entries" aria-label={t.food.results}>
              {results.length === 0 && <li className="muted">{quiet ? s.nothingFound : t.food.noMatch}</li>}
              {results.map((f) => (
                <li key={f.barcode ?? f.name}>
                  <span>
                    {f.name}{" "}
                    <span className="muted">
                      {[
                        f.barcode === null ? t.food.common : f.brand,
                        !quiet ? `${Math.round(f.per100g.kcal)} ${t.food.per100g}` : null,
                      ]
                        .filter(Boolean)
                        .map((part) => `· ${part}`)
                        .join(" ")}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="link"
                    aria-label={t.food.chooseEntry(f.name)}
                    onClick={() => {
                      stopSearch();
                      tasks.current += 1;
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
                <input ref={gramsInput} inputMode="decimal" value={grams} onChange={(e) => setGrams(e.target.value)} />
              </label>
              {preview && !quiet && (
                <p className="muted">
                  {t.food.preview(Math.round(preview.kcal), preview.protein_g, preview.carbs_g, preview.fat_g)}
                </p>
              )}
              {note}
              <button type="submit" disabled={busy || !preview}>
                {t.food.addTo(s.mealLabel[meal])}
              </button>
            </form>
          )}
          {!quiet && (
            <button
              ref={typeInstead}
              type="button"
              className="link"
              onClick={() => {
                tasks.current += 1;
                setManual(waiting.current !== null && prefill ? { name: prefill.name, grams: prefill.grams } : "empty");
              }}
            >
              {t.food.typeInstead}
            </button>
          )}
          <p className="muted small">
            {t.food.tableSource} {s.offAttribution}
          </p>
        </>
      )}
    </section>
  );
}

function ManualFood({
  initial,
  meal,
  note,
  log,
  onCancel,
}: {
  /** A recognised food's name and grams. */
  initial?: { name: string; grams: string } | undefined;
  meal: Meal;
  /** To which day it goes, when that is not the one shown. */
  note: ReactNode;
  /** Adds the food; the function it answers closes `form`. */
  log: (entry: NewEntry) => Promise<(form: Element) => Promise<void>>;
  onCancel: () => void;
}) {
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

  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus({ preventScroll: true }), []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const form = event.currentTarget;
    const entry = typedEntry(fields);
    if (!entry) return setError(({ t }) => t.food.manualError);
    setBusy(true);
    setError(null);
    try {
      const close = await log({ meal, ...entry });
      await close(form);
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
        ref={key === "name" ? first : undefined}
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
      {note}
      <button type="submit" disabled={busy}>
        {t.food.addTo(s.mealLabel[meal])}
      </button>
      <button type="button" className="link" onClick={onCancel}>
        {t.food.back}
      </button>
    </form>
  );
}
