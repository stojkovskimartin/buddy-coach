import type { MealEntry, MealEntryIn } from "@buddy/api-client";
import {
  commonFoods,
  foodByBarcode,
  formatDate,
  parseGrams,
  portion,
  portionEntry,
  rounded,
  searchFoods,
  splitGrams,
  typedEntry,
  type FoodChoice,
  type TypedFood,
} from "@buddy/shared";
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";

import { LocalizedError, useI18n } from "../i18n";
import { isTyping, useAnnounced, useMoveFocus } from "../lib/a11y";
import { errorMessage } from "../lib/session";
import { TOUCH_TARGET, font, radius, space, themed } from "../theme";
import { BarcodeScanner } from "./BarcodeScanner";
import { MealChoice, type Meal } from "./MealChoice";
import { Button, Card, ErrorBanner, Field, InfoBanner } from "./ui";

/** A food to add; the screen puts the day it shows on it. */
export type NewEntry = Omit<MealEntryIn, "id" | "day" | "eaten_at">;

/** A recognised food handed to "Add food": searched in Open Food Facts or typed in. */
export interface Prefill {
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

/** Adds food to the day shown, like the web: a food used lately with one tap, one from the built-in
 * table or Open Food Facts (search or barcode scan), or one typed in. */
export function AddFood({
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
  start,
  onStarted,
}: {
  title: string;
  /** The day shown. */
  day: string;
  /** Without food numbers in view, so the form to type them in is not there either (ADR-0021). */
  quiet: boolean;
  meal: Meal;
  onMeal: (meal: Meal) => void;
  /** Foods used lately, to add again as they were. */
  recent: readonly MealEntry[];
  log: (entry: NewEntry, photoDay?: string) => Promise<unknown>;
  /** What was just added here: shown at the top of this card. */
  added: string | null;
  onAdded: () => Promise<unknown>;
  prefill: Prefill | null;
  /** The food logged after a hand-over is that recognised food (its `row`), unless the user
   * cancelled, scanned a barcode, searched for or typed in something else in between. */
  onPrefillAdded: (row: number) => void;
  /** A quick action on Today: the search with the keyboard open, or the scanner. */
  start: "search" | "scan" | null;
  onStarted: () => void;
}) {
  const styles = useStyles();
  const { t, s, num, locale } = useI18n();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoodChoice[] | null>(null);
  /** The food picked; `focus` opens the keyboard for its grams. */
  const [picked, setPicked] = useState<{ food: FoodChoice; focus: boolean } | null>(null);
  const [grams, setGrams] = useState("100");
  /** The typed-in form is open, empty or with a recognised food's name and grams. */
  const [manual, setManual] = useState<{ name: string; grams: string } | "empty" | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchFocus, setSearchFocus] = useState(0);
  const heading = useRef<ComponentRef<typeof Text>>(null);
  const typeInstead = useRef<ComponentRef<typeof Pressable>>(null);
  const focusLater = useMoveFocus();
  useAnnounced(error);

  useEffect(() => {
    if (!start) return;
    onStarted();
    tasks.current += 1;
    setManual(null);
    if (start === "scan") setScanning(true);
    else setSearchFocus((n) => n + 1); // a new field with the keyboard open
  }, [start, onStarted]);

  const running = useRef(false); // a second tap before the busy state shows adds nothing twice
  async function run(action: () => Promise<unknown>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  /** Open Food Facts not reached or not answering: always our own text. */
  async function lookup<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch {
      throw new LocalizedError(t.food.searchUnavailable);
    }
  }

  const searches = useRef(0); // only the newest search may change the list
  const [searching, setSearching] = useState(false);
  const stopSearch = () => {
    searches.current += 1;
    setSearching(false);
  };

  async function find(text: string) {
    const id = ++searches.current;
    tasks.current += 1;
    setPicked(null);
    setError(null);
    setSearching(true);
    const common = commonFoods(text, locale);
    // At once: Open Food Facts can be slow or down, and one of these can be picked meanwhile.
    setResults(common.length > 0 ? common : null);
    try {
      const products = await lookup(() => searchFoods(text, fetch));
      if (id === searches.current) setResults([...common, ...products]);
    } catch (e) {
      if (id === searches.current) setError(errorMessage(e));
    } finally {
      if (id === searches.current) setSearching(false);
    }
  }

  /** The photo's day while its food is handed over and not logged yet. */
  const photoDay = () => (waiting.current !== null ? prefill?.day : undefined);

  const search = () => {
    if (!query.trim()) return;
    Keyboard.dismiss(); // it would cover the results
    if (query.trim() !== prefill?.query) waiting.current = null; // another food than the one handed over
    const { text, grams: typed } = splitGrams(query); // "100 g rice"
    if (typed) setGrams(typed);
    void find(text);
  };

  // A recognised food: search for its name, or open the typed-in form with name and grams.
  const handled = useRef<number | null>(null);
  const waiting = useRef<number | null>(null); // the recognised food handed over and not logged yet
  /** Counts what the user began here (a hand-over, a search, a scan, a form opened or closed): a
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
        focusLater(() => heading.current);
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
    // Grams that are no amount leave the field empty, not with the previous food's grams.
    setGrams(parseGrams(prefill.grams) !== null ? prefill.grams : "");
    if (prefill.mode === "manual") {
      setManual({ name: prefill.name, grams: prefill.grams });
    } else {
      setManual(null);
      setQuery(prefill.query);
      void find(prefill.query);
      focusLater(() => heading.current);
    }
  }, [prefill]); // only a new hand-over counts (`find` changes every render)

  const scanned = (code: string) => {
    setScanning(false);
    tasks.current += 1;
    waiting.current = null;
    stopSearch();
    void run(async () => {
      // iPhones report a UPC-A code as EAN-13 with a leading 0.
      const found = await lookup(
        async () =>
          (await foodByBarcode(code, fetch)) ??
          (code.length === 13 && code.startsWith("0") ? await foodByBarcode(code.slice(1), fetch) : null),
      );
      if (!found) throw new LocalizedError(quiet ? s.nothingFound : t.food.noBarcode);
      setResults(null);
      setPicked({ food: found, focus: !isTyping() });
    });
  };

  const g = parseGrams(grams);
  const add = () => {
    if (!picked || g === null) return setError(t.food.gramsError);
    void run(async () => {
      const end = saving();
      await log({ meal, ...portionEntry(picked.food, g) }, photoDay());
      await end(() => {
        setPicked(null);
        setResults(null);
        setQuery((typed) => (typed === query ? "" : typed));
      });
    });
  };

  const addAgain = (entry: MealEntry) =>
    void run(async () => {
      const { name, grams, kcal, protein_g, carbs_g, fat_g, source, barcode } = entry;
      await log({ meal, name, grams, kcal, protein_g, carbs_g, fat_g, source, barcode });
      focusLater(() => heading.current);
      await onAdded();
    });

  const otherDay = photoDay() !== undefined && photoDay() !== day ? photoDay()! : null;
  const note = otherDay && (
    <Text style={styles.strong}>{t.food.addOn(formatDate(otherDay, locale, "medium"))}</Text>
  );
  const preview = picked && g !== null ? portion(picked.food.per100g, g) : null;

  return (
    <Card>
      <Text ref={heading} accessibilityRole="header" style={styles.heading}>
        {title}
      </Text>
      <InfoBanner message={added} />
      <MealChoice value={meal} onChange={onMeal} />
      <ErrorBanner message={error} />
      {manual && !quiet ? (
        <ManualFood
          key={prefill?.id ?? 0}
          initial={manual === "empty" ? undefined : manual}
          meal={meal}
          note={note}
          log={async (entry) => {
            const end = saving();
            await log(entry, photoDay());
            return () => end(() => setManual(null), entry.name);
          }}
          onCancel={() => {
            tasks.current += 1;
            waiting.current = null;
            setManual(null);
            focusLater(() => typeInstead.current);
          }}
        />
      ) : (
        <>
          {recent.length > 0 && (
            <View style={styles.recent}>
              <Text accessibilityRole="header" style={styles.label}>
                {t.food.recent}
              </Text>
              <View style={styles.chips}>
                {recent.map((f) => (
                  <Pressable
                    key={f.id}
                    accessibilityRole="button"
                    accessibilityLabel={t.food.addRecent(f.name, num(f.grams), s.mealLabel[meal])}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => addAgain(f)}
                    style={[styles.chip, busy && styles.inactive]}
                  >
                    <Text style={styles.chipText}>
                      + {f.name} · {num(f.grams)} {t.units.g}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}
          <Field
            key={searchFocus}
            autoFocus={searchFocus > 0}
            label={t.food.search}
            placeholder={t.food.placeholder}
            value={query}
            returnKeyType="search"
            onChangeText={setQuery}
            onSubmitEditing={search}
          />
          <Button label={t.food.searchButton} disabled={busy || searching || !query.trim()} onPress={search} />
          <Button variant="secondary" label={t.food.scan} disabled={busy} onPress={() => setScanning(true)} />
          {searching && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {t.loading}
            </Text>
          )}
          {results?.length === 0 && (
            <Text accessibilityLiveRegion="polite" style={styles.muted}>
              {quiet ? s.nothingFound : t.food.noMatch}
            </Text>
          )}
          {results?.map((f) => (
            <View key={f.barcode ?? f.name} style={styles.entry}>
              <Text style={styles.body}>
                {f.name}{" "}
                <Text style={styles.muted}>
                  {f.barcode === null ? `· ${t.food.common} ` : f.brand ? `· ${f.brand} ` : ""}
                  {!quiet && `· ${Math.round(f.per100g.kcal)} ${t.food.per100g}`}
                </Text>
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.food.chooseEntry(f.name)}
                onPress={() => {
                  stopSearch();
                  tasks.current += 1;
                  setPicked({ food: f, focus: true });
                  setResults(null);
                }}
                style={styles.linkButton}
              >
                <Text style={styles.link}>{t.food.choose}</Text>
              </Pressable>
            </View>
          ))}
          {picked && (
            <View style={styles.portion}>
              <Text style={styles.body}>
                <Text style={styles.strong}>{picked.food.name}</Text>
                {picked.food.brand ? <Text style={styles.muted}> · {picked.food.brand}</Text> : null}
              </Text>
              <Field
                key={picked.food.barcode ?? picked.food.name}
                autoFocus={picked.focus}
                label={t.food.gramsEaten}
                keyboardType="decimal-pad"
                maxLength={8}
                value={grams}
                onChangeText={setGrams}
              />
              {preview && !quiet && (
                <Text style={styles.muted}>
                  {t.food.preview(
                    num(Math.round(preview.kcal)),
                    num(rounded(preview.protein_g)),
                    num(rounded(preview.carbs_g)),
                    num(rounded(preview.fat_g)),
                  )}
                </Text>
              )}
              {note}
              <Button label={t.food.addTo(s.mealLabel[meal])} busy={busy} disabled={!preview} onPress={add} />
            </View>
          )}
          {!quiet && (
            <Pressable
              ref={typeInstead}
              accessibilityRole="button"
              onPress={() => {
                tasks.current += 1;
                setManual(waiting.current !== null && prefill ? { name: prefill.name, grams: prefill.grams } : "empty");
              }}
              style={styles.linkButton}
            >
              <Text style={styles.link}>{t.food.typeInstead}</Text>
            </Pressable>
          )}
          <Text style={styles.muted}>
            {t.food.tableSource} {s.offAttribution}
          </Text>
          <BarcodeScanner visible={scanning} onScanned={scanned} onClose={() => setScanning(false)} />
        </>
      )}
    </Card>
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
  /** Adds the food; the function it answers closes the form. */
  log: (entry: NewEntry) => Promise<() => Promise<void>>;
  onCancel: () => void;
}) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const [fields, setFields] = useState<TypedFood>({
    name: initial?.name ?? "",
    grams: initial?.grams ?? "",
    kcal: "",
    protein_g: "",
    carbs_g: "",
    fat_g: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  useAnnounced(error);

  async function submit() {
    if (saving.current) return;
    const entry = typedEntry(fields);
    if (!entry) return setError(t.food.manualError);
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      const close = await log({ meal, ...entry });
      await close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const field = (key: keyof TypedFood, label: string) => (
    <Field
      label={label}
      autoFocus={key === "name"}
      keyboardType={key === "name" ? "default" : "decimal-pad"}
      maxLength={key === "name" ? 120 : 8}
      value={fields[key]}
      onChangeText={(text) => setFields((all) => ({ ...all, [key]: text }))}
    />
  );

  return (
    <View style={styles.portion}>
      <ErrorBanner message={error} />
      {field("name", t.food.foodName)}
      {field("grams", t.food.gramsEaten)}
      <Text style={styles.muted}>{t.food.forPortion}</Text>
      {field("kcal", t.food.kcalField)}
      {field("protein_g", t.food.proteinField)}
      {field("carbs_g", t.food.carbsField)}
      {field("fat_g", t.food.fatField)}
      {note}
      <Button label={t.food.addTo(s.mealLabel[meal])} busy={busy} onPress={() => void submit()} />
      <Button variant="secondary" label={t.food.back} onPress={onCancel} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text, flexShrink: 1 },
  strong: { fontSize: font.body, color: colors.text, fontWeight: "700" },
  label: { color: colors.text, fontSize: font.small, fontWeight: "600" },
  muted: { fontSize: font.small, color: colors.muted },
  recent: { gap: space.xs },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: TOUCH_TARGET,
    maxWidth: "100%", // a long product name wraps
    justifyContent: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  chipText: { color: colors.primary, fontSize: font.body },
  inactive: { opacity: 0.5 },
  entry: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  linkButton: { minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET, justifyContent: "center" },
  link: { color: colors.primary, fontWeight: "600", fontSize: font.body },
  portion: { gap: space.md },
}));
