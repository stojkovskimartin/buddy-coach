import { ApiError, NetworkError, type Recognition } from "@buddy/api-client";
import { lowerFirst, matchFood, rounded, sumValues, valuedFood, type Per100g } from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { announce, useAnnounced, useMoveFocus } from "../lib/a11y";
import { findConsent, recipientLabel, useConsents } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { font, radius, space, themed, useColors } from "../theme";
import type { NewEntry } from "./AddFood";
import { ConsentCard } from "./ConsentCard";
import { MealChoice, type Meal } from "./MealChoice";
import { Button, ErrorBanner, Field } from "./ui";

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
  | { step: "failed"; message: string };

/**
 * Recognises the food on one meal photo, like the web: asks for the `food_photos_ai` consent
 * first (naming who receives the photo), waits with a Cancel button, then lists the dish's foods
 * as editable estimates with the average values of the built-in food table (never the model's,
 * ADR-0022). Only what the user adds goes into the diary, one food or all at once; a food the table
 * does not know leads to the food search or the typed-in form. Neither the photo nor food names are
 * ever written to a log.
 */
export function PhotoRecognition({
  photoId,
  takeFocus,
  recipient,
  meal,
  onMeal,
  addedRows,
  quiet,
  onAdd,
  onAdded,
  onFind,
  onType,
  onClose,
}: {
  photoId: string;
  /** Food is added without its numbers in view (ADR-0021), so none can be typed in either. */
  quiet: boolean;
  /** Moves the screen reader to the panel when it opens. */
  takeFocus: boolean;
  /** The status's `provider_label`. */
  recipient: string | null;
  meal: Meal;
  onMeal: (meal: Meal) => void;
  /** The foods (by place in the list) already logged. */
  addedRows: readonly number[];
  /** Logs one food of the list and marks it as added. */
  onAdd: (row: number, entry: NewEntry) => Promise<void>;
  /** After foods were logged, or tried; `unseen` is an error that came after the panel closed. */
  onAdded: (count: number, unseen: string | null) => Promise<void>;
  onFind: (row: number, name: string, query: string, grams: string) => void;
  onType: (row: number, name: string, query: string, grams: string) => void;
  onClose: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, num, locale } = useI18n();
  const r = t.recognition;
  const { consents, error: consentsError, set } = useConsents();
  const [phase, setPhase] = useState<Phase>({ step: "starting" });
  const [allowing, setAllowing] = useState(false);
  const [allowError, setAllowError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  useAnnounced(addError);
  const title = useRef<ComponentRef<typeof Text>>(null);
  const addedTexts = useRef(new Map<number, ComponentRef<typeof Text>>());
  const focusLater = useMoveFocus();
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
      const message =
        code === "provider_error"
          ? r.failed
          : code === "recognition_busy"
            ? r.busy
            : code === "recognition_unavailable"
              ? r.unavailable
              : e instanceof NetworkError
                ? r.offline
                : errorMessage(e);
      setPhase({ step: "failed", message });
    }
  }, [api, photoId, r, locale]);

  // Leaving (or picking another photo) stops waiting for the answer, and a consent still being
  // saved then sends nothing. Declared before the effect that starts, so it is open by then.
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

  // The panel opens away from the button that opened it.
  useEffect(() => {
    if (takeFocus) focusLater(() => title.current);
  }, []);

  // The model names the dish in English: elsewhere only a dish the table can translate is shown.
  const dishName = (dish: string) => matchFood(dish)?.name[locale] ?? (locale === "en" ? dish : r.title);

  // Android reads the live regions; iOS needs each new step announced.
  const spoken =
    phase.step === "running"
      ? r.running
      : phase.step === "consent"
        ? r.consentTitle
        : phase.step === "done"
          ? dishName(phase.result.dish)
          : null;
  useEffect(() => {
    if (spoken !== null) announce(spoken);
  }, [phase.step, spoken]);

  async function allow() {
    setAllowing(true);
    setAllowError(null);
    try {
      await set("food_photos_ai", true);
    } catch (e) {
      setAllowError(errorMessage(e));
      return;
    } finally {
      setAllowing(false);
    }
    if (closed.current) return; // closed while the consent was saved
    await run();
  }

  const logging = useRef(false); // a second tap before the busy state shows adds nothing twice
  async function add(rows: readonly { index: number; row: Row }[]) {
    if (logging.current) return;
    logging.current = true;
    setAdding(true);
    setAddError(null);
    let count = 0;
    let error: string | null = null;
    try {
      for (const { index, row } of rows) {
        if (closed.current) break; // "Close" stops with the food being saved
        const item = valuedFood(row);
        if (!item) continue;
        // Under the name of the food whose values these are, not another name typed for it.
        const name = item.food.name[locale];
        await onAdd(index, { meal, name, grams: item.grams, ...item.values, source: "food_table" });
        edit(index, { name });
        count += 1;
      }
    } catch (e) {
      error = errorMessage(e);
      setAddError(error); // those before it are marked as added; the rest can be tried again
    } finally {
      logging.current = false;
      setAdding(false);
      const only = rows.length === 1 ? rows[0]!.index : null; // the button pressed is gone
      focusLater(() => (only !== null ? addedTexts.current.get(only) : undefined) ?? title.current);
    }
    await onAdded(count, closed.current ? error : null);
  }

  const text = (v: Per100g) =>
    t.food.preview(num(Math.round(v.kcal)), num(rounded(v.protein_g)), num(rounded(v.carbs_g)), num(rounded(v.fat_g)));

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
    phase.step === "done"
      ? phase.rows.map((row, index) => ({ row, index })).filter((x) => !addedRows.includes(x.index))
      : [];
  const ready = open.filter((x) => valuedFood(x.row) !== null);
  const sum = sumValues(ready.map((x) => valuedFood(x.row)!.values));

  const waiting = phase.step === "starting" || phase.step === "running";
  const label = recipient === null ? r.recipientUnknown : recipientLabel(recipient, t);

  return (
    <View style={styles.panel} accessibilityState={{ busy: waiting }}>
      <Text ref={title} accessibilityRole="header" style={styles.title}>
        {phase.step === "done" ? dishName(phase.result.dish) : r.title}
      </Text>
      {phase.step === "consent" && (
        <ConsentCard
          title={r.consentTitle}
          text={r.consentText(label)}
          allow={r.allow}
          allowing={r.allowing}
          notNow={r.notNow}
          stillOff={r.stillOff}
          busy={allowing}
          error={allowError}
          onAllow={() => void allow()}
        />
      )}
      {waiting && (
        <View style={styles.wait} accessible accessibilityLiveRegion="polite" accessibilityLabel={`${r.running} ${r.slow}`}>
          <ActivityIndicator color={colors.primary} />
          <View style={styles.waitText}>
            <Text style={styles.body}>{r.running}</Text>
            <Text style={styles.muted}>{r.slow}</Text>
          </View>
        </View>
      )}
      {phase.step === "failed" && (
        <>
          <ErrorBanner message={phase.message} />
          <Button variant="secondary" label={t.tryAgain} onPress={() => void run()} />
        </>
      )}
      {phase.step === "done" && (
        <>
          {phase.result.provider === "dev" && <Text style={styles.muted}>{r.devNote}</Text>}
          <Text style={styles.muted}>{r.intro}</Text>
          {phase.rows.map((row, index) => {
            const name = row.name.trim();
            if (addedRows.includes(index)) {
              return (
                <View key={index} style={styles.row}>
                  <Text
                    ref={(added) => {
                      if (added) addedTexts.current.set(index, added);
                      else addedTexts.current.delete(index);
                    }}
                    style={styles.body}
                  >
                    {name} · {row.grams} {t.units.g} <Text style={styles.added}>✓ {r.added}</Text>
                  </Text>
                </View>
              );
            }
            const item = valuedFood(row);
            const known = matchFood(row.name);
            const assumed = known?.name[locale] ?? name;
            const query = (locale !== "en" && known?.name.en) || name; // English finds more products
            const spokenName = name || r.nameOf(index + 1);
            return (
              <View key={index} style={styles.row}>
                <Field
                  label={r.name}
                  accessibilityLabel={r.nameOf(index + 1)}
                  maxLength={60}
                  value={row.name}
                  onChangeText={(value) => edit(index, { name: value })}
                />
                <Field
                  label={r.grams}
                  accessibilityLabel={r.gramsOf(index + 1)}
                  keyboardType="decimal-pad"
                  maxLength={8}
                  value={row.grams}
                  onChangeText={(grams) => edit(index, { grams })}
                />
                <Text accessibilityLiveRegion="polite" style={styles.muted}>
                  {item
                    ? assumed.toLowerCase() === name.toLowerCase()
                      ? !quiet && r.estimate(text(item.values))
                      : quiet
                        ? assumed
                        : r.estimateAs(assumed, text(item.values))
                    : known
                      ? t.food.gramsError
                      : !quiet && r.noValues}
                </Text>
                {known && (
                  <Button
                    label={r.addItem}
                    accessibilityLabel={r.addItemTo(assumed, s.mealLabel[meal])}
                    disabled={adding || !item}
                    onPress={() => void add([{ index, row }])}
                  />
                )}
                <Button
                  variant="secondary"
                  label={r.find}
                  accessibilityLabel={r.findEntry(spokenName)}
                  disabled={adding || !name}
                  onPress={() => onFind(index, name, query, row.grams)}
                />
                {!quiet && (
                  <Button
                    variant="secondary"
                    label={r.type}
                    accessibilityLabel={r.typeEntry(spokenName)}
                    disabled={adding}
                    onPress={() => onType(index, name, query, row.grams)}
                  />
                )}
              </View>
            );
          })}
          <ErrorBanner message={addError} />
          {open.length > 0 && (
            <View style={styles.row}>
              <MealChoice value={meal} onChange={onMeal} />
              <Button
                label={r.addAll(ready.length, s.mealLabel[meal])}
                busy={adding}
                disabled={ready.length === 0}
                onPress={() => void add(ready)}
              />
              {ready.length > 0 && !quiet && (
                <Text style={styles.muted}>{`${r.total}: ${lowerFirst(r.estimate(text(sum)))}`}</Text>
              )}
              {open.length > ready.length && <Text style={styles.muted}>{r.skipped(open.length - ready.length)}</Text>}
            </View>
          )}
          <Text style={styles.muted}>{t.food.tableSource}</Text>
        </>
      )}
      <Button variant="secondary" label={waiting ? t.cancel : t.close} onPress={cancel} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  panel: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  title: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  wait: { flexDirection: "row", alignItems: "center", gap: space.md },
  waitText: { flexShrink: 1 },
  added: { color: colors.primary, fontWeight: "600" },
  row: { gap: space.sm, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border },
}));
