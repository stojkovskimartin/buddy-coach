import type { MealDay, MealEntry, NutritionTargets } from "@buddy/api-client";
import {
  MACROS,
  MEAL_LABEL,
  daysBefore,
  foodByBarcode,
  formatDate,
  formatNumber,
  mealForHour,
  parseAmount,
  parseGrams,
  portion,
  searchFoods,
  type Food,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";

import { BarcodeScanner } from "../components/BarcodeScanner";
import { PhotoRecognition } from "../components/PhotoRecognition";
import { PhotoStrip } from "../components/PhotoStrip";
import type { MealAction } from "../components/TodayCards";
import { Button, Card, ErrorBanner, Field } from "../components/ui";
import { LocalizedError, useI18n } from "../i18n";
import { useRecognitionStatus } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, colors, font, radius, space } from "../theme";

type Meal = MealEntry["meal"];
const MEALS = Object.keys(MEAL_LABEL) as Meal[];

/** A recognised food handed to "Add food": searched in Open Food Facts or typed in. */
interface Prefill {
  mode: "search" | "manual";
  name: string;
  grams: string;
  /** Changes on every hand-over, so the same food can be handed over twice. */
  id: number;
}

/** The food diary of one day: totals against today's targets, entries per meal, and adding food
 * from Open Food Facts (search or barcode scan) or typed in; where the server has it on, the food
 * on today's meal photos can be recognised and handed to "Add food". Loads when first shown. A new
 * `start` (a quick action on Today) goes to today and opens the camera, the search or the scanner. */
export function FoodScreen({
  active = true,
  start = null,
}: {
  active?: boolean;
  start?: { action: MealAction } | null;
}) {
  const { api } = useSession();
  const { t, s, num, locale } = useI18n();
  const [picked, setPicked] = useState<string | null>(null); // null = today on the server
  const [day, setDay] = useState<MealDay | null>(null);
  const [targets, setTargets] = useState<NutritionTargets | null>(null);
  const [today, setToday] = useState<string | null>(null); // the athlete's today, from the server
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const shown = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const status = useRecognitionStatus();
  const [recognising, setRecognising] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const handOver = (mode: Prefill["mode"]) => (name: string, grams: string) => {
    setPrefill((p) => ({ mode, name, grams, id: (p?.id ?? 0) + 1 }));
    scroll.current?.scrollToEnd({ animated: true }); // "Add food" is the last card
  };
  const [pending, setPending] = useState<MealAction | null>(null);
  const started = useCallback(() => setPending(null), []);

  useEffect(() => {
    if (!start) return;
    setPicked(null);
    setPending(start.action);
  }, [start]);

  const load = useCallback(async () => {
    const id = ++request.current; // only the newest request may update the screen
    setLoading(true);
    try {
      // Targets are optional here: without them the diary still shows.
      const [d, t] = await Promise.all([
        api.getMealDay(picked ?? undefined),
        api.getTodayTargets().catch(() => null),
      ]);
      if (id !== request.current) return;
      setDay(d);
      setTargets(t);
      if (picked === null) setToday(d.day);
      setError(null);
    } catch (e) {
      if (id !== request.current) return;
      setError(errorMessage(e));
      setPending(null); // a quick action must not fire later, on a day the athlete did not ask for
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [api, picked]);

  useEffect(() => {
    if (!active && !shown.current) return;
    shown.current = true;
    void load();
  }, [active, load]);

  const isToday = picked === null || picked === today;
  const canRecognise = isToday && status?.enabled === true;
  // Page from the day asked for, not the one shown, so quick taps are not lost while loading.
  const page = (step: number) => {
    // Coming back to today never sends a photo again, nor repeats an earlier hand-over.
    setRecognising(null);
    setPrefill(null);
    setPicked((current) => {
      const next = daysBefore(current ?? today ?? day!.day, -step);
      return today !== null && next >= today ? null : next;
    });
  };

  function remove(entry: MealEntry) {
    Alert.alert(t.food.confirmDelete(entry.name), undefined, [
      { text: t.cancel, style: "cancel" },
      {
        text: t.delete,
        style: "destructive",
        onPress: () =>
          void api.deleteMeal(entry.id).then(load, (e: unknown) => setError(errorMessage(e))),
      },
    ]);
  }

  return (
    <ScrollView
      ref={scroll}
      contentContainerStyle={styles.screen}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void load()} />}
    >
      <Text accessibilityRole="header" style={styles.title}>
        {t.food.title}
      </Text>
      <ErrorBanner message={error} />
      {day && (
        <View style={styles.dayRow}>
          <Button variant="secondary" label={t.food.previous} onPress={() => page(-1)} />
          <Text style={styles.dayText}>{isToday ? t.food.today : formatDate(day.day, locale, "medium")}</Text>
          <Button variant="secondary" label={t.food.next} disabled={isToday} onPress={() => page(1)} />
        </View>
      )}
      {day && (
        <Card>
          <Totals day={day} targets={isToday ? targets : null} />
          {MEALS.map((meal) => {
            const entries = day.entries.filter((e) => e.meal === meal);
            if (entries.length === 0) return null;
            return (
              <View key={meal} style={styles.meal}>
                <Text accessibilityRole="header" style={styles.heading}>
                  {s.mealLabel[meal]}
                </Text>
                {entries.map((e) => (
                  <View key={e.id} style={styles.entry}>
                    <Text style={styles.body}>
                      {e.name}{" "}
                      <Text style={styles.muted}>
                        · {num(e.grams)} {t.units.g} · {num(Math.round(e.kcal))} {t.units.kcal}
                      </Text>
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t.food.deleteEntry(e.name)}
                      onPress={() => remove(e)}
                      style={styles.linkButton}
                    >
                      <Text style={styles.link}>{t.delete}</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            );
          })}
          {day.entries.length === 0 && <Text style={styles.muted}>{t.food.nothing}</Text>}
        </Card>
      )}
      {day && (
        <Card>
          <Text accessibilityRole="header" style={styles.heading}>
            {t.food.mealPhotos}
          </Text>
          <PhotoStrip
            kind="meal"
            title={t.food.mealPhotos}
            one={t.food.oneMealPhoto}
            range={{ from: day.day, to: day.day }}
            canAdd={isToday}
            action={
              canRecognise
                ? (photo, n) => (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t.recognition.recogniseEntry(n)}
                      onPress={() => setRecognising(photo.id)}
                      style={styles.linkButton}
                    >
                      <Text style={styles.link}>{t.recognition.recognise}</Text>
                    </Pressable>
                  )
                : undefined
            }
            takePhoto={pending === "photo"}
            onTakePhoto={started}
          />
          {recognising && canRecognise && (
            <PhotoRecognition
              key={recognising}
              photoId={recognising}
              recipient={status.provider_label}
              onFind={handOver("search")}
              onType={handOver("manual")}
              onClose={() => setRecognising(null)}
            />
          )}
          <Text style={styles.muted}>{t.food.photosNote}</Text>
        </Card>
      )}
      {day && isToday && (
        <AddFood
          onAdded={load}
          prefill={prefill}
          start={pending === "photo" ? null : pending}
          onStarted={started}
        />
      )}
    </ScrollView>
  );
}

function Totals({ day, targets }: { day: MealDay; targets: NutritionTargets | null }) {
  const { locale, t, s } = useI18n();
  const amount = (n: number) => formatNumber(n, locale);
  const rows = [
    { key: "kcal" as const, label: t.food.calories, unit: t.units.kcal },
    ...MACROS.map(({ key }) => ({ key, label: s.macroLabels[key], unit: t.units.g })),
  ];
  return (
    <View style={styles.totals}>
      {rows.map((r) => {
        const eaten = Math.round(day.totals[r.key]);
        const target = targets?.[r.key];
        const text = target ? t.food.ofTarget(amount(eaten), amount(target), r.unit) : `${amount(eaten)} ${r.unit}`;
        return (
          <View key={r.key} accessible accessibilityLabel={`${r.label}: ${text}`} style={styles.total}>
            <View style={styles.totalRow}>
              <Text style={styles.body}>{r.label}</Text>
              <Text style={styles.body}>{text}</Text>
            </View>
            {target ? (
              <View style={styles.bar}>
                <View style={[styles.fill, { width: `${Math.min(100, (eaten / target) * 100)}%` }]} />
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

function AddFood({
  onAdded,
  prefill,
  start,
  onStarted,
}: {
  onAdded: () => Promise<void>;
  prefill: Prefill | null;
  start: "search" | "scan" | null;
  onStarted: () => void;
}) {
  const { api } = useSession();
  const { t, s, num } = useI18n();
  const [meal, setMeal] = useState<Meal>(() => mealForHour(new Date().getHours()));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Food[] | null>(null);
  const [food, setFood] = useState<Food | null>(null);
  const [grams, setGrams] = useState("100");
  const [manual, setManual] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchFocus, setSearchFocus] = useState(0);

  useEffect(() => {
    if (!start) return;
    onStarted();
    setManual(false);
    if (start === "scan") setScanning(true);
    else setSearchFocus((n) => n + 1); // a new field with the keyboard open
  }, [start, onStarted]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const find = (text: string) =>
    run(async () => {
      setFood(null);
      setResults(await searchFoods(text, fetch));
    });

  const search = () => {
    if (!query.trim()) return;
    void find(query);
  };

  // A recognised food: search for its name, or open the typed-in form with name and grams.
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!prefill || handled.current === prefill.id) return;
    handled.current = prefill.id;
    // Grams that are no amount leave the field empty, not with the previous food's grams.
    setGrams(parseGrams(prefill.grams) !== null ? prefill.grams : "");
    if (prefill.mode === "manual") {
      setManual(true);
    } else {
      setManual(false);
      setQuery(prefill.name);
      void find(prefill.name);
    }
  }, [prefill]); // only a new hand-over counts (`find` changes every render)

  const scanned = (code: string) => {
    setScanning(false);
    void run(async () => {
      // iPhones report a UPC-A code as EAN-13 with a leading 0.
      const found =
        (await foodByBarcode(code, fetch)) ??
        (code.length === 13 && code.startsWith("0") ? await foodByBarcode(code.slice(1), fetch) : null);
      if (!found) throw new LocalizedError(t.food.noBarcode);
      setResults(null);
      setFood(found);
    });
  };

  const add = () => {
    const g = parseGrams(grams);
    if (!food || g === null) return setError(t.food.gramsError);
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
      await onAdded();
    });
  };

  const g = parseGrams(grams);
  const preview = food && g !== null ? portion(food.per100g, g) : null;

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.heading}>
        {t.food.add}
      </Text>
      <View accessibilityRole="radiogroup" accessibilityLabel={t.food.meal} style={styles.meals}>
        {MEALS.map((m) => (
          <Pressable
            key={m}
            accessibilityRole="radio"
            accessibilityState={{ checked: m === meal }}
            onPress={() => setMeal(m)}
            style={[styles.chip, m === meal && styles.chipOn]}
          >
            <Text style={[styles.chipText, m === meal && styles.chipTextOn]}>{s.mealLabel[m]}</Text>
          </Pressable>
        ))}
      </View>
      <ErrorBanner message={error} />
      {manual ? (
        <ManualFood
          key={prefill?.mode === "manual" ? prefill.id : 0}
          initial={prefill?.mode === "manual" ? prefill : undefined}
          meal={meal}
          onDone={async () => {
            setManual(false);
            await onAdded();
          }}
          onCancel={() => setManual(false)}
        />
      ) : (
        <>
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
          <Button label={t.food.searchButton} busy={busy} disabled={!query.trim()} onPress={search} />
          <Button variant="secondary" label={t.food.scan} disabled={busy} onPress={() => setScanning(true)} />
          {results && results.length === 0 && (
            <Text style={styles.muted}>{t.food.noMatch}</Text>
          )}
          {results?.map((f) => (
            <View key={f.barcode} style={styles.entry}>
              <Text style={styles.body}>
                {f.name}{" "}
                <Text style={styles.muted}>
                  {f.brand ? `· ${f.brand} ` : ""}· {Math.round(f.per100g.kcal)} {t.food.per100g}
                </Text>
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.food.chooseEntry(f.name)}
                onPress={() => {
                  setFood(f);
                  setResults(null);
                }}
                style={styles.linkButton}
              >
                <Text style={styles.link}>{t.food.choose}</Text>
              </Pressable>
            </View>
          ))}
          {food && (
            <View style={styles.portion}>
              <Text style={styles.body}>
                <Text style={styles.strong}>{food.name}</Text>
                {food.brand ? <Text style={styles.muted}> · {food.brand}</Text> : null}
              </Text>
              <Field label={t.food.gramsEaten} keyboardType="decimal-pad" value={grams} onChangeText={setGrams} />
              {preview && (
                <Text style={styles.muted}>
                  {t.food.preview(
                    Math.round(preview.kcal),
                    num(preview.protein_g),
                    num(preview.carbs_g),
                    num(preview.fat_g),
                  )}
                </Text>
              )}
              <Button
                label={t.food.addTo(s.mealLabel[meal])}
                busy={busy}
                disabled={!preview}
                onPress={add}
              />
            </View>
          )}
          <Button variant="secondary" label={t.food.typeInstead} onPress={() => setManual(true)} />
          <Text style={styles.muted}>{s.offAttribution}</Text>
          <BarcodeScanner visible={scanning} onScanned={scanned} onClose={() => setScanning(false)} />
        </>
      )}
    </Card>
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
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const grams = parseGrams(fields.grams);
    const values = {
      kcal: parseAmount(fields.kcal),
      protein_g: parseAmount(fields.protein_g || "0"),
      carbs_g: parseAmount(fields.carbs_g || "0"),
      fat_g: parseAmount(fields.fat_g || "0"),
    };
    if (!fields.name.trim() || grams === null || Object.values(values).some((v) => v === null)) {
      return setError(t.food.manualError);
    }
    setBusy(true);
    setError(null);
    try {
      await api.logMeal({ meal, name: fields.name.trim(), grams, ...(values as Record<keyof typeof values, number>) });
      await onDone();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof fields, label: string) => (
    <Field
      label={label}
      keyboardType={key === "name" ? "default" : "decimal-pad"}
      maxLength={key === "name" ? 120 : 8}
      value={fields[key]}
      onChangeText={(text) => setFields({ ...fields, [key]: text })}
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
      <Button label={t.food.addTo(s.mealLabel[meal])} busy={busy} onPress={() => void submit()} />
      <Button variant="secondary" label={t.food.back} onPress={onCancel} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  body: { fontSize: font.body, color: colors.text, flexShrink: 1 },
  strong: { fontWeight: "700" },
  muted: { fontSize: font.small, color: colors.muted },
  dayRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  dayText: { fontSize: font.body, fontWeight: "600", color: colors.text },
  totals: { gap: space.sm },
  total: { gap: space.xs },
  totalRow: { flexDirection: "row", justifyContent: "space-between" },
  bar: { height: 6, borderRadius: radius.pill, backgroundColor: colors.border, overflow: "hidden" },
  fill: { height: 6, backgroundColor: colors.primary },
  meal: { gap: space.xs },
  entry: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  linkButton: { minHeight: TOUCH_TARGET, justifyContent: "center" },
  link: { color: colors.primary, fontWeight: "600", fontSize: font.body },
  meals: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  chip: {
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.md,
    justifyContent: "center",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  chipOn: { backgroundColor: colors.primary },
  chipText: { color: colors.primary, fontSize: font.body },
  chipTextOn: { color: colors.primaryText, fontWeight: "600" },
  portion: { gap: space.md },
});
