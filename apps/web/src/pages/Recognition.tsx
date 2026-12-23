import {
  ApiError,
  type MealEntry,
  type MealEntryIn,
  type Recognition,
  type RecognitionStatus,
} from "@buddy/api-client";
import { MEAL_LABEL, matchFood, parseGrams, portion, type Per100g, type TableFood } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";

import { failure, useI18n, useMessage, type TextPick } from "../i18n";
import { keepFocus } from "../lib/focus";
import { useSession } from "../lib/session";
import { ConsentCard, findConsent, recipientLabel, useConsents } from "./Consent";

/** Whether this server recognises food on meal photos; null until known (or when it failed:
 * the button then stays hidden). */
export function useRecognitionStatus(): RecognitionStatus | null {
  const { api } = useSession();
  const [status, setStatus] = useState<RecognitionStatus | null>(null);
  useEffect(() => {
    let active = true;
    api.recognitionStatus().then(
      (s) => active && setStatus(s),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [api]);
  return status;
}

type Meal = MealEntry["meal"];
const MEALS = Object.keys(MEAL_LABEL) as Meal[];

/** A recognised food as the user edits it. */
interface Row {
  name: string;
  grams: string;
}

type Phase =
  | { step: "starting" }
  | { step: "consent" }
  | { step: "running" }
  | { step: "done"; result: Recognition; rows: Row[] }
  | { step: "failed"; message: TextPick };

/**
 * Recognises the food on one meal photo: asks for the consent first (naming who receives the
 * photo), waits with a Cancel button, then lists the foods as editable estimates with the average
 * values of the built-in food table (never the model's, ADR-0022). Only what the user adds is
 * logged, one food or all at once; a food the table does not know leads to the food search or the
 * typed-in form.
 */
export function PhotoRecognition({
  photoId,
  takeFocus,
  recipient,
  meal,
  onMeal,
  addedRows,
  onAdd,
  onAdded,
  onFind,
  onType,
  onClose,
}: {
  photoId: string;
  /** Scrolls to the panel and moves the focus there when it opens. */
  takeFocus: boolean;
  /** The status's `provider_label`. */
  recipient: string | null;
  /** The foods (by place in the list) already logged. */
  addedRows: readonly number[];
  meal: Meal;
  onMeal: (meal: Meal) => void;
  /** Logs one food of the list and marks it as added. */
  onAdd: (row: number, entry: Omit<MealEntryIn, "day" | "eaten_at">) => Promise<void>;
  /** After foods were logged, or tried; `unseen` is an error that came after the panel closed. */
  onAdded: (count: number, unseen: TextPick | null) => Promise<void>;
  onFind: (row: number, name: string, query: string, grams: string) => void;
  onType: (row: number, name: string, query: string, grams: string) => void;
  onClose: () => void;
}) {
  const { api } = useSession();
  const { t, s, locale } = useI18n();
  const r = t.recognition;
  const { consents, error: consentsError, set } = useConsents();
  const [phase, setPhase] = useState<Phase>({ step: "starting" });
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useMessage();
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const controller = useRef<AbortController | null>(null);
  /** Set once the user closed the panel (or left): no photo is sent after that. */
  const closed = useRef(false);

  const run = useCallback(async () => {
    if (closed.current) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setPhase({ step: "running" });
    try {
      const result = await api.recognisePhoto(photoId, current.signal);
      if (current.signal.aborted) return;
      setPhase({
        step: "done",
        result,
        rows: result.items.map((i) => ({
          name: matchFood(i.name)?.name[locale] ?? i.name,
          grams: String(i.grams),
        })),
      });
    } catch (e) {
      if (current.signal.aborted) return;
      // Only this purpose is asked here; a missing health-data consent has its own screen.
      if (e instanceof ApiError && e.code === "consent_required" && e.purpose === "food_photos_ai") {
        return setPhase({ step: "consent" });
      }
      const code = e instanceof ApiError ? e.code : "";
      const message: TextPick =
        code === "provider_error"
          ? ({ t }) => t.recognition.failed
          : code === "recognition_busy"
            ? ({ t }) => t.recognition.busy
            : code === "recognition_unavailable"
              ? ({ t }) => t.recognition.unavailable
              : failure(e);
      setPhase({ step: "failed", message });
    }
  }, [api, photoId, locale]);

  // Leaving (or picking another photo) stops waiting for the answer, and a consent still being
  // saved then sends nothing. Declared before the effect that starts, so it is open by then
  // (also after StrictMode's extra unmount and mount).
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      controller.current?.abort();
    };
  }, []);

  const known = consents !== null || consentsError !== null;
  const allowed = findConsent(consents, "food_photos_ai")?.current === true;
  useEffect(() => {
    if (phase.step !== "starting" || !known) return;
    // Unknown consent (loading failed): ask the server, which refuses without consent.
    if (consents && !allowed) setPhase({ step: "consent" });
    else void run();
  }, [phase.step, known, consents, allowed, run]);

  // The panel opens at the top of the page, maybe out of sight of the button that opened it.
  useEffect(() => {
    if (!takeFocus) return; // someone is typing elsewhere: the page stays where it is, too
    panel.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    panel.current?.focus({ preventScroll: true });
  }, []);

  /** A row's food in the table with the values for its grams, or null when it cannot be added
   * like this. */
  function valued(row: Row): { food: TableFood; grams: number; values: Per100g } | null {
    const food = matchFood(row.name);
    const grams = parseGrams(row.grams);
    return food && grams !== null ? { food, grams, values: portion(food.per100g, grams) } : null;
  }

  async function add(rows: readonly { index: number; row: Row }[]) {
    setAdding(true);
    setAddError(null);
    let count = 0;
    let error: TextPick | null = null;
    try {
      for (const { index, row } of rows) {
        if (closed.current) break; // "Close" stops with the food being saved
        const item = valued(row);
        if (!item) continue;
        // Under the name of the food whose values these are, not another name typed for it.
        const name = item.food.name[locale];
        await onAdd(index, { meal, name, grams: item.grams, ...item.values, source: "food_table" });
        edit(index, { name });
        count += 1;
      }
    } catch (e) {
      error = failure(e);
      setAddError(error); // those before it are marked as added; the rest can be tried again
    } finally {
      setAdding(false);
      const place = rows.length === 1 ? list.current?.children[rows[0]!.index] : panel.current;
      keepFocus(place as HTMLElement | undefined); // the button pressed is gone
    }
    await onAdded(count, closed.current ? error : null);
  }

  const text = (v: Per100g) => t.food.preview(Math.round(v.kcal), v.protein_g, v.carbs_g, v.fat_g);

  function cancel() {
    closed.current = true;
    controller.current?.abort();
    onClose();
  }

  function edit(index: number, change: Partial<Row>) {
    setPhase((p) =>
      p.step === "done" ? { ...p, rows: p.rows.map((row, i) => (i === index ? { ...row, ...change } : row)) } : p,
    );
  }

  const open =
    phase.step === "done" ? phase.rows.map((row, index) => ({ row, index })).filter((x) => !addedRows.includes(x.index)) : [];
  const ready = open.filter((x) => valued(x.row) !== null);
  const sum = ready.reduce(
    (total, x) => {
      const { values: v } = valued(x.row)!;
      const add = (key: keyof Per100g) => Math.round((total[key] + v[key]) * 10) / 10;
      return { kcal: add("kcal"), protein_g: add("protein_g"), carbs_g: add("carbs_g"), fat_g: add("fat_g") };
    },
    { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
  );
  // The model names the dish in English: elsewhere only a dish the table can translate is shown.
  const dishName = (dish: string) => matchFood(dish)?.name[locale] ?? (locale === "en" ? dish : r.title);

  const label = recipient === null ? t.privacy.photoRecipientUnknown : recipientLabel(recipient, t);

  return (
    <section
      className="drawer recognition"
      aria-labelledby="recognition-title"
      aria-busy={phase.step === "running"}
      ref={panel}
      tabIndex={-1}
    >
      <h2 id="recognition-title">{phase.step === "done" ? dishName(phase.result.dish) : r.title}</h2>
      {phase.step === "consent" && (
        <ConsentCard
          id="photo-consent-title"
          title={r.consentTitle}
          text={r.consentText(label)}
          stillOff={r.stillOff}
          onAllow={async () => {
            await set("food_photos_ai", true);
            if (closed.current) return; // closed while the consent was saved
            keepFocus(panel.current); // "Allow" is gone
            await run();
          }}
        />
      )}
      {(phase.step === "starting" || phase.step === "running") && (
        <div className="recognition-wait" role="status">
          <span className="spinner" aria-hidden="true" />
          <p>
            {r.running}
            <br />
            <span className="muted small">{r.slow}</span>
          </p>
        </div>
      )}
      {phase.step === "failed" && (
        <>
          <p role="alert" className="error">
            {phase.message({ t, s, locale })}
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              panel.current?.focus({ preventScroll: true }); // the button is gone while it runs
              void run();
            }}
          >
            {t.tryAgain}
          </button>
        </>
      )}
      {phase.step === "done" && (
        <>
          {phase.result.provider === "dev" && <p className="muted small">{r.devNote}</p>}
          <p className="muted small">{r.intro}</p>
          <ul className="recognised" ref={list}>
            {phase.rows.map((row, index) => {
              const name = row.name.trim();
              if (addedRows.includes(index)) {
                return (
                  <li key={index} className="added" tabIndex={-1}>
                    <span>
                      {name} <span className="muted">· {row.grams} {t.units.g}</span>
                    </span>
                    <span className="badge connected">✓ {r.added}</span>
                  </li>
                );
              }
              const item = valued(row);
              const known = matchFood(row.name);
              const assumed = known?.name[locale] ?? name;
              const query = (locale !== "en" && known?.name.en) || name; // English finds more products
              return (
                <li key={index} tabIndex={-1}>
                  <label>
                    {r.name}
                    <input maxLength={60} value={row.name} onChange={(e) => edit(index, { name: e.target.value })} />
                  </label>
                  <label>
                    {r.grams}
                    <input inputMode="decimal" maxLength={8} value={row.grams} onChange={(e) => edit(index, { grams: e.target.value })} />
                  </label>
                  <p className="muted small estimate" aria-live="polite">
                    {item
                      ? assumed.toLowerCase() === name.toLowerCase()
                        ? r.estimate(text(item.values))
                        : r.estimateAs(assumed, text(item.values))
                      : known ? t.food.gramsError : r.noValues}
                  </p>
                  <div className="actions">
                    {known && (
                      <button
                        type="button"
                        className="small-button"
                        disabled={adding || !item}
                        aria-label={r.addItemTo(assumed, s.mealLabel[meal])}
                        onClick={() => void add([{ index, row }])}
                      >
                        {r.addItem}
                      </button>
                    )}
                    <button
                      type="button"
                      className="secondary small-button"
                      disabled={adding || !name}
                      aria-label={r.findEntry(row.name)}
                      onClick={() => onFind(index, name, query, row.grams)}
                    >
                      {r.find}
                    </button>
                    <button
                      type="button"
                      className="link"
                      disabled={adding}
                      aria-label={r.typeEntry(row.name)}
                      onClick={() => onType(index, name, query, row.grams)}
                    >
                      {r.type}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {addError && (
            <p role="alert" className="error">
              {addError}
            </p>
          )}
          {open.length > 0 && (
            <div className="add-all">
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
              <button type="button" disabled={adding || ready.length === 0} onClick={() => void add(ready)}>
                {r.addAll(ready.length, s.mealLabel[meal])}
              </button>
              {ready.length > 0 && (
                <p className="muted small">{`${r.total}: ${r.estimate(text(sum)).toLowerCase()}`}</p>
              )}
              {open.length > ready.length && (
                <p className="muted small">{r.skipped(open.length - ready.length)}</p>
              )}
            </div>
          )}
          <p className="muted small">{t.food.tableSource}</p>
        </>
      )}
      <button type="button" className="link" onClick={cancel}>
        {phase.step === "running" || phase.step === "starting" ? t.cancel : t.close}
      </button>
    </section>
  );
}
