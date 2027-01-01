import { newMessageId, type MealDay, type MealEntry, type NutritionTargets, type Photo } from "@buddy/api-client";
import {
  addingOnce,
  athleteDay,
  copyable,
  dayMark,
  daysBefore,
  diaryDay,
  formatDate,
  holdsFoods,
  mealForHour,
  sameAsBefore,
  sumValues,
} from "@buddy/shared";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AddFood, type NewEntry, type Prefill } from "../components/AddFood";
import { CalendarModal } from "../components/CalendarModal";
import { DayTotals } from "../components/DayTotals";
import { AllergyReminder } from "../components/HealthAndFood";
import { MicronutrientsCard } from "../components/MicronutrientsCard";
import { NumbersPaused } from "../components/NumbersPaused";
import { EditEntry } from "../components/EditEntry";
import { MEALS, type Meal } from "../components/MealChoice";
import { PhotoRecognition } from "../components/PhotoRecognition";
import { PhotoButtons, PhotoStrip } from "../components/PhotoStrip";
import type { MealAction } from "../components/TodayCards";
import { Button, Card, ErrorBanner, InfoBanner } from "../components/ui";
import { useI18n } from "../i18n";
import { announce, isTyping, useAnnounced, useMoveFocus } from "../lib/a11y";
import { useBackButton, useForeground } from "../lib/phone";
import { useRecognitionStatus } from "../lib/recognition";
import { errorMessage, useSession } from "../lib/session";
import { TOUCH_TARGET, font, space, themed } from "../theme";

/** What was done: a text, or how many foods were added and to which day. */
type Said = string | { count: number; day: string };

/** Tells one copy button from another: what it copies and where to ("" = today). */
const copyKey = (foods: readonly MealEntry[], day = "") => `${foods[0]!.id} ${day}`;

/** The food diary of one day, today or up to a year back, like the web: what was eaten against the
 * targets, food from a photo, entries per meal to correct, delete or copy, and adding food. Loads when
 * first shown. A new `start` (a quick action on Today) goes to today and opens the camera, the
 * search or the scanner. */
export function FoodScreen({
  active = true,
  start = null,
  onHelp = () => undefined,
  numbersRun = 0,
}: {
  active?: boolean;
  start?: { action: MealAction } | null;
  /** Open the coach, where the numbers to call are. */
  onHelp?: () => void;
  /** Changes when the coach says that the app hides food numbers: what was loaded before goes. */
  numbersRun?: number;
}) {
  const styles = useStyles();
  const { api } = useSession();
  const { t, s, num, locale } = useI18n();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState(""); // "" = today in the athlete's time zone
  const [today, setToday] = useState<string | null>(null); // the athlete's today, from the server
  const knownToday = useRef<string | null>(null); // `today` for `load`
  const [day, setDay] = useState<MealDay | null>(null);
  /** The day before the one shown: its meals are offered for the empty ones. */
  const [before, setBefore] = useState<MealDay | null>(null);
  const [targets, setTargets] = useState<NutritionTargets | "paused" | null>(null);
  const [recent, setRecent] = useState<MealEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** What was done, said once and where the user is: in the diary, or in "Add food" below it. */
  const [done, setDone] = useState<Said | null>(null);
  const [added, setAdded] = useState<Said | null>(null);
  /** The entries a copied meal has just added, for "Undo". */
  const [undoable, setUndoable] = useState<readonly string[]>([]);
  const lastCopied = useRef(undoable); // `undoable` for an "Undo" that ends later
  const offerUndo = (ids: readonly string[]) => {
    lastCopied.current = ids;
    setUndoable(ids);
  };
  /** The copies under way (`copyKey`), until the diary has loaded again: a second tap on the same
   * one adds nothing twice, and other meals can be copied meanwhile. */
  const copying = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const undoing = useRef<readonly string[] | null>(null); // what is being removed
  const [once] = useState(() => addingOnce(newMessageId));
  const [refreshing, setRefreshing] = useState(false); // pulled down by hand
  const request = useRef(0);
  const shownOnce = useRef(false);
  const status = useRecognitionStatus();
  const [meal, setMeal] = useState<Meal>(() => mealForHour(new Date().getHours()));
  const mealChosen = useRef(false); // by the user, since the app came back
  const chooseMeal = (next: Meal) => {
    mealChosen.current = true;
    setMeal(next);
  };
  /** The photo whose food is shown and the day it belongs to; `run` changes each time a panel
   * opens; `focus`: go there. */
  const [recognising, setRecognising] = useState<{
    photo: string;
    day: string;
    run: number;
    focus: boolean;
  } | null>(null);
  const runs = useRef(0); // a food saved late marks no row of a panel opened later
  /** Counts the changes of the day, so what ends late knows whether its day is still shown. */
  const [visit, setVisit] = useState(0);
  const visits = useRef(0);
  const [photoVersion, setPhotoVersion] = useState(0);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [addedRows, setAddedRows] = useState<readonly number[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const formOpen = useRef<string | null>(null); // `editing` for a save that ends later
  const [pending, setPending] = useState<MealAction | null>(null);
  const started = useCallback(() => setPending(null), []);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const scroll = useRef<ScrollViewInstance>(null);
  const title = useRef<ComponentRef<typeof Text>>(null);
  const dateButton = useRef<ComponentRef<typeof Pressable>>(null);
  const editButtons = useRef(new Map<string, ComponentRef<typeof Pressable>>());
  const focusLater = useMoveFocus();
  /** Where "Add food" is, and whether it stays in view when the diary above it grows by the food. */
  const addFoodY = useRef(0);
  const keepAddFood = useRef(false);
  const goToDone = useRef(false); // scroll to what was done once it has its place
  const goToPanel = useRef(false); // scroll to the recognition panel once it has its place

  /** The app was away: the server's today may be another one than the screen says. */
  const stale = useRef(false);
  const [loaded] = useState(dayMark);
  /** The app was away overnight: what is on the screen is not today's until it has loaded again. */
  const [outdated, setOutdated] = useState(false);
  /** The day of the food logged last, for the message that says so. */
  const loggedOn = useRef("");

  const load = useCallback(async () => {
    const dayBefore = (of: string) => api.getMealDayBefore(of).catch(() => null);
    const expected = picked || knownToday.current;
    // At once when the day is known, and never waited for: the diary shows without it.
    const early = expected ? { of: expected, meals: dayBefore(expected) } : null;
    const id = ++request.current; // only the newest request may update the screen
    try {
      // Targets and recent foods are optional here: without them the diary still shows.
      const [d, t, r, now] = await Promise.all([
        api.getMealDay(picked || undefined),
        api.getTodayTargets().catch(() => null),
        api.recentFoods().catch(() => []),
        picked && (stale.current || loaded.past()) ? api.getMealDay().then((other) => other.day) : null,
      ]);
      if (id !== request.current) return;
      stale.current = false;
      loaded.set();
      setOutdated(false);
      setDay(d);
      setTargets(t);
      setRecent(r);
      knownToday.current = !picked ? d.day : (now ?? knownToday.current);
      setToday(knownToday.current);
      setError(null);
      void (early?.of === d.day ? early.meals : dayBefore(d.day)).then((b) => {
        if (id === request.current) setBefore(b);
      });
      return d;
    } catch (e) {
      if (id !== request.current) return;
      setError(errorMessage(e));
      setPending(null); // a quick action must not fire later, on a day the athlete did not ask for
      return;
    }
  }, [api, picked, loaded]);

  // After something was saved: the day shown by then, which may be another than the one saved on.
  const latest = useRef(load);
  useEffect(() => {
    latest.current = load;
    if (!active && !shownOnce.current) return;
    shownOnce.current = true;
    void load();
  }, [active, load]);
  const reload = () => latest.current();
  useEffect(() => {
    if (numbersRun === 0) return;
    request.current += 1; // an answer still on its way is older
    setDay(null);
    setBefore(null);
    setTargets(null);
    setToday(null);
    setRecent([]);
    if (active) void latest.current(); // else when the tab is shown again
  }, [numbersRun]); // `active` alone reloads above
  useForeground(() => {
    if (!shownOnce.current) return;
    stale.current = true;
    mealChosen.current = false;
    setOutdated(loaded.past());
    void reload();
  });

  const { current, oldest, isToday, canAdd } = diaryDay(picked, today);
  const canPickDay = current !== "" && today !== null && !outdated;
  const showCalendar = calendarOpen && active && canPickDay;
  useEffect(() => {
    if (!active || !canPickDay) setCalendarOpen(false);
  }, [active, canPickDay]);
  const closeCalendar = () => {
    setCalendarOpen(false);
    focusLater(() => dateButton.current);
  };
  /** The day asked for once it is loaded, never another day's food under its date. */
  const shown = day !== null && day.day === current && (picked || !outdated) ? day : null;
  const canRecognise = canAdd && status?.enabled === true;
  /** The app hides food numbers: food is logged without them in view (ADR-0021). */
  const quiet = day?.numbers_paused === true || targets === "paused";

  /** Another day ("" = today): what was open belongs to the day left. */
  function show(next: string) {
    // Past midnight, until the new day has loaded, `today` is the day before: a day like others.
    const past = loaded.past();
    const to = next === today && !past ? "" : next;
    if (to === picked) return;
    if (to && past) setToday(null);
    visits.current += 1;
    setVisit(visits.current);
    setPicked(to);
    recognise(null);
    edit(null);
    nothingDone();
    setError(null);
    announce(to ? formatDate(to, locale, "medium") : t.food.today);
  }

  useEffect(() => {
    if (!start) return;
    show("");
    setPending(start.action);
  }, [start]); // only a new quick action counts (`show` changes every render)

  // Today became another day while it was shown: what was open belongs to the day before.
  const todayBefore = useRef(today);
  useEffect(() => {
    const before = todayBefore.current;
    todayBefore.current = today;
    if (before === null || before === today || picked) return;
    if (recognising && recognising.day !== today) {
      // The panel goes; a food handed over from it stays in its form, with the photo's day.
      runs.current += 1;
      setRecognising(null);
    }
    edit(null);
    if (!mealChosen.current) setMeal(mealForHour(new Date().getHours()));
  }, [today]); // only a new day counts

  function nothingDone() {
    setDone(null);
    setAdded(null);
    offerUndo([]);
    keepAddFood.current = false;
  }

  /** The day is named when the screen shows another one: the user has moved on, or loading the
   * diary again past midnight has. */
  function said(what: Said | null): string | null {
    if (what === null || typeof what === "string") return what;
    return what.day === current
      ? t.food.entriesAdded(what.count)
      : t.food.entriesAddedOn(what.count, formatDate(what.day, locale, "medium"));
  }
  const doneText = said(done);
  const addedText = said(added);
  useAnnounced(doneText);
  useAnnounced(addedText);
  useAnnounced(error);

  function edit(entryId: string | null) {
    formOpen.current = entryId;
    setEditing(entryId);
  }

  function recognise(photo: { id: string; day: string } | null, focus = true) {
    runs.current += 1;
    goToPanel.current = photo !== null && focus;
    setRecognising(photo === null ? null : { photo: photo.id, day: photo.day, run: runs.current, focus });
    setAddedRows([]);
    setPrefill(null);
  }

  function uploaded(photo: Photo) {
    setPhotoVersion((v) => v + 1);
    // On another day by now: the photo is kept, but its food must not go to that day.
    if (visits.current === visit) recognise(photo, !isTyping());
  }

  /** An error of something that ended when its place on the screen was gone. */
  function unseen(message: string) {
    void reload().then(() => setError(message));
  }

  const scrollTo = (y: number) => scroll.current?.scrollTo({ y, animated: true });

  const handOver = (mode: Prefill["mode"], photoDay: string) => (row: number, name: string, query: string, grams: string) => {
    Keyboard.dismiss();
    setPrefill((p) => ({ mode, name, query, grams, row, day: photoDay, id: (p?.id ?? 0) + 1 }));
    scrollTo(addFoodY.current);
  };

  function remove(entry: MealEntry) {
    Alert.alert(t.food.confirmDelete(entry.name), undefined, [
      { text: t.cancel, style: "cancel" },
      { text: t.delete, style: "destructive", onPress: () => void removeNow(entry) },
    ]);
  }

  async function removeNow(entry: MealEntry) {
    nothingDone();
    try {
      await api.deleteMeal(entry.id);
      setDone(t.food.entryDeleted(entry.name));
      focusLater(() => title.current); // the entry goes, and its button with it
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  /** Adds the foods of a meal to the day shown, or to today (the server's), all or none. */
  async function copy(foods: readonly MealEntry[], day?: string) {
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
      goToDone.current = !isTyping();
      setDone({ count: added.length, day: added[0]!.day });
      offerUndo(added.map((e) => e.id));
      focusLater(() => title.current); // the offer goes, and its button with it
    }
    try {
      await send();
      await reload();
    } catch (e) {
      const now = await reload(); // the server may have stored it, or the meal is another one by now
      // Stored although the answer was lost: the same request again adds nothing and names the entries.
      const stored = now !== undefined && now.day === day && holdsFoods(now.entries, foods);
      if (!stored || !(await send().then(() => true, () => false))) showAtTop(e);
    } finally {
      copying.current.delete(key);
      setBusy(new Set(copying.current));
    }
  }

  /** Removes exactly what `copy` added. After a failure it can be tried again. */
  async function undo() {
    const ids = undoable;
    if (undoing.current === ids) return;
    undoing.current = ids;
    setError(null);
    try {
      await api.deleteMeals([...ids]);
      // Another meal copied meanwhile has its own message and "Undo": they stay.
      if (lastCopied.current !== ids && lastCopied.current.length > 0) return await reload();
      nothingDone();
      setDone(t.food.undone(ids.length));
      focusLater(() => title.current);
      await reload();
    } catch (e) {
      await failedAtTop(e);
    } finally {
      if (undoing.current === ids) undoing.current = null;
    }
  }

  async function failedAtTop(e: unknown) {
    await reload();
    showAtTop(e);
  }

  function showAtTop(e: unknown) {
    setError(errorMessage(e));
    if (!isTyping()) scrollTo(0);
  }

  function closeEdit(entry: MealEntry) {
    if (formOpen.current !== entry.id) return; // saved late: another entry's form is open by now
    edit(null);
    focusLater(() => editButtons.current.get(entry.id));
  }

  function closePanel() {
    recognise(null);
    focusLater(() => title.current); // the panel and its buttons are gone
  }

  useBackButton(recognising?.run ?? false, active, closePanel);
  useBackButton(editing ?? false, active, () => {
    const entry = shown?.entries.find((e) => e.id === editing);
    if (entry) closeEdit(entry);
    else edit(null);
  });

  /** Logs a food on the day shown, also today: the server's day may be the next one by now, on a
   * screen left open over midnight. When the app was away and the diary has not loaded since, the
   * server is asked which day it is (no answer, nothing added). A food of a photo goes to the
   * photo's day. After a failure the diary is loaded again, because the server
   * may have stored the food before the connection was lost; the caller shows the error, or the
   * screen does when the athlete has gone to another day. */
  async function log(entry: NewEntry, photoDay?: string) {
    nothingDone();
    try {
      const day = photoDay ?? (!picked && stale.current ? (await api.getMealDay()).day : current);
      const request = { ...entry, day };
      const logged = await once(request, (id) => api.logMeal({ ...request, id }));
      loggedOn.current = day;
      return logged;
    } catch (e) {
      const reloaded = reload();
      if (visits.current !== visit) void reloaded.then(() => setError(errorMessage(e)));
      throw e;
    }
  }

  return (
    // iPhones move the field typed in above the keyboard themselves; Android needs the room.
    <KeyboardAvoidingView
      enabled={Platform.OS === "android"}
      behavior="padding"
      keyboardVerticalOffset={insets.top}
      style={styles.fill}
    >
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.screen}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => (keepAddFood.current = false)}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load().finally(() => setRefreshing(false));
            }}
          />
        }
      >
        <Text ref={title} accessibilityRole="header" style={styles.title}>
          {t.food.title}
        </Text>
        <View style={styles.dayRow}>
          <Button
            variant="secondary"
            label="‹"
            accessibilityLabel={t.food.previous}
            disabled={!current || current === oldest}
            onPress={() => show(daysBefore(!picked && loaded.past() ? athleteDay() : current, 1))}
          />
          <View style={styles.day}>
            {current !== "" &&
              (canPickDay ? (
                <Pressable
                  ref={dateButton}
                  accessibilityRole="button"
                  accessibilityHint={t.food.pickDayHint}
                  onPress={() => setCalendarOpen(true)}
                  style={styles.dayButton}
                >
                  <Text accessibilityLiveRegion="polite" style={styles.dayText}>
                    {isToday ? `${t.food.today} · ` : ""}
                    {formatDate(current, locale, "medium")}
                  </Text>
                </Pressable>
              ) : (
                <Text accessibilityLiveRegion="polite" style={styles.dayText}>
                  {isToday ? (outdated ? t.food.today : `${t.food.today} · `) : ""}
                  {isToday && outdated ? "" : formatDate(current, locale, "medium")}
                </Text>
              ))}
            {!isToday && (
              <Pressable accessibilityRole="button" onPress={() => show("")} style={styles.linkButton}>
                <Text style={styles.link}>{t.food.today}</Text>
              </Pressable>
            )}
          </View>
          <Button
            variant="secondary"
            label="›"
            accessibilityLabel={t.food.next}
            disabled={isToday || today === null}
            onPress={() => show(daysBefore(current, -1))}
          />
        </View>
        <ErrorBanner message={error} />
        {error && !shown && <Button variant="secondary" label={t.tryAgain} onPress={() => void load()} />}
        {!error && !shown && (
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            {t.loading}
          </Text>
        )}
        {shown && (
          <Card>
            <AllergyReminder active={active} />
            {quiet ? (
              <NumbersPaused onHelp={onHelp} />
            ) : (
              <>
                <DayTotals eaten={shown.totals} targets={targets} />
                {!isToday && targets && <Text style={styles.muted}>{t.food.todaysTargets}</Text>}
              </>
            )}
            {isToday && canRecognise && (
              <View style={styles.photoStart}>
                <Text accessibilityRole="header" style={styles.label}>
                  {t.recognition.start}
                </Text>
                <Text style={styles.muted}>{t.recognition.startHint}</Text>
                <PhotoButtons kind="meal" purpose={t.recognition.start} onUploaded={uploaded} onUnseen={unseen} />
              </View>
            )}
          </Card>
        )}
        {(shown || outdated) && recognising && canRecognise && (
          <View
            onLayout={(e) => {
              if (goToPanel.current) scrollTo(e.nativeEvent.layout.y);
              goToPanel.current = false;
            }}
          >
            <PhotoRecognition
              key={recognising.run}
              photoId={recognising.photo}
              takeFocus={recognising.focus}
              recipient={status.provider_label}
              meal={meal}
              onMeal={chooseMeal}
              addedRows={addedRows}
              quiet={quiet}
              onAdd={async (row, entry) => {
                await log(entry, recognising.day);
                setAddedRows((rows) => (runs.current === recognising.run ? [...rows, row] : rows));
              }}
              onAdded={async (count, unseen) => {
                if (count > 0) setDone({ count, day: loggedOn.current });
                await reload();
                if (unseen) setError(unseen);
              }}
              onFind={handOver("search", recognising.day)}
              onType={handOver("manual", recognising.day)}
              onClose={closePanel}
            />
          </View>
        )}
        {doneText && (
          <View
            style={styles.done}
            onLayout={(e) => {
              if (goToDone.current) scrollTo(e.nativeEvent.layout.y);
              goToDone.current = false;
            }}
          >
            <InfoBanner message={doneText} />
            {shown && undoable.length > 0 && (
              <Button
                variant="secondary"
                label={t.food.undo}
                accessibilityLabel={t.food.undoAdded(undoable.length)}
                onPress={() => void undo()}
              />
            )}
          </View>
        )}
        {shown && (
          <Card>
            {MEALS.map((slot) => {
              const entries = shown.entries.filter((e) => e.meal === slot);
              if (entries.length === 0) {
                const same = canAdd && before?.day === daysBefore(shown.day, 1) ? sameAsBefore(shown.entries, before.entries, slot) : [];
                if (same.length === 0) return null;
                const label = isToday ? t.food.sameAsYesterday : t.food.sameAsDayBefore;
                return (
                  <View key={slot} style={styles.sameMeal}>
                    <Text accessibilityRole="header" style={styles.heading}>
                      {s.mealLabel[slot]}
                    </Text>
                    <Text style={styles.muted}>
                      {same.map((e) => `${e.name} ${num(e.grams)} ${t.units.g}`).join(" · ")}
                      {!quiet && ` – ${num(Math.round(sumValues(same).kcal))} ${t.units.kcal}`}
                    </Text>
                    <Button
                      variant="secondary"
                      label={label}
                      accessibilityLabel={t.food.addSame(label, same.length, s.mealLabel[slot])}
                      busy={busy.has(copyKey(same, shown.day))}
                      onPress={() => void copy(same, shown.day)}
                    />
                  </View>
                );
              }
              const forToday = !isToday ? copyable(entries, slot) : [];
              return (
                <View key={slot} style={styles.meal}>
                  <View style={styles.mealHead}>
                    <Text accessibilityRole="header" style={styles.heading}>
                      {s.mealLabel[slot]}
                    </Text>
                    {forToday.length > 0 && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t.food.copyMealToday(s.mealLabel[slot])}
                        accessibilityState={{ busy: busy.has(copyKey(forToday)), disabled: busy.has(copyKey(forToday)) }}
                        disabled={busy.has(copyKey(forToday))}
                        onPress={() => void copy(forToday)}
                        style={[styles.linkButton, busy.has(copyKey(forToday)) && styles.busy]}
                      >
                        <Text style={styles.link}>{t.food.copyToday}</Text>
                      </Pressable>
                    )}
                  </View>
                  {entries.map((e) =>
                    editing === e.id ? (
                      <EditEntry
                        key={e.id}
                        entry={e}
                        quiet={quiet}
                        onSaved={async () => {
                          await reload();
                          closeEdit(e);
                          setDone(t.food.entrySaved);
                        }}
                        onCancel={() => closeEdit(e)}
                      />
                    ) : (
                      <View key={e.id} style={styles.entry}>
                        <Text style={styles.entryText}>
                          {e.name}{" "}
                          <Text style={styles.muted}>
                            · {num(e.grams)} {t.units.g}
                            {!quiet && ` · ${num(Math.round(e.kcal))} ${t.units.kcal}`}
                          </Text>
                        </Text>
                        <View style={styles.entryActions}>
                          <Pressable
                            ref={(button) => {
                              if (button) editButtons.current.set(e.id, button);
                              else editButtons.current.delete(e.id);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel={t.food.editEntry(e.name)}
                            onPress={() => {
                              nothingDone();
                              edit(e.id);
                            }}
                            style={styles.linkButton}
                          >
                            <Text style={styles.link}>{t.food.edit}</Text>
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t.food.deleteEntry(e.name)}
                            onPress={() => remove(e)}
                            style={styles.linkButton}
                          >
                            <Text style={styles.link}>{t.delete}</Text>
                          </Pressable>
                        </View>
                      </View>
                    ),
                  )}
                </View>
              );
            })}
            {shown.entries.length === 0 && <Text style={styles.muted}>{t.food.nothing}</Text>}
          </Card>
        )}
        {shown && (
          <Card>
            <Text accessibilityRole="header" style={styles.heading}>
              {t.food.mealPhotos}
            </Text>
            <PhotoStrip
              key={shown.day} // a photo uploaded late never lists its day under another one
              kind="meal"
              title={t.food.mealPhotos}
              one={t.food.oneMealPhoto}
              range={{ from: shown.day, to: shown.day }}
              canAdd={isToday}
              reloadKey={photoVersion}
              action={
                canRecognise
                  ? (photo, n) => (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t.recognition.recogniseEntry(n)}
                        onPress={() => {
                          // Its panel is open already: keep it as it is.
                          if (photo.id !== recognising?.photo) recognise({ id: photo.id, day: shown.day });
                        }}
                        style={styles.linkButton}
                      >
                        <Text style={styles.link}>{t.recognition.recognise}</Text>
                      </Pressable>
                    )
                  : undefined
              }
              takePhoto={pending === "photo"}
              onTakePhoto={started}
              onUnseen={unseen}
            />
            <Text style={styles.muted}>{t.food.photosNote}</Text>
          </Card>
        )}
        {current !== "" && canAdd && (
          <View
            onLayout={(e) => {
              const { y } = e.nativeEvent.layout;
              if (y === addFoodY.current) return;
              addFoodY.current = y;
              if (keepAddFood.current) scrollTo(y);
              keepAddFood.current = false;
            }}
          >
            <AddFood
              key={`${picked}-${numbersRun}`}
              day={current}
              quiet={quiet}
              title={isToday ? t.food.add : t.food.addOn(formatDate(picked, locale, "medium"))}
              meal={meal}
              onMeal={chooseMeal}
              recent={recent}
              log={log}
              added={addedText}
              onAdded={() => {
                if (visits.current !== visit) {
                  setDone({ count: 1, day: loggedOn.current });
                } else {
                  setAdded({ count: 1, day: loggedOn.current });
                  if (!isTyping()) {
                    keepAddFood.current = true; // also once the diary above shows the new entry
                    scrollTo(addFoodY.current);
                  }
                }
                return reload();
              }}
              prefill={prefill}
              // Of the panel it was handed over from, not of one opened later.
              onPrefillAdded={(row) =>
                setAddedRows((rows) => (runs.current === recognising?.run ? [...rows, row] : rows))
              }
              start={pending === "photo" ? null : pending}
              onStarted={started}
            />
          </View>
        )}
        {!quiet && shown !== null && <MicronutrientsCard />}
      </ScrollView>
      {showCalendar && today !== null && oldest !== null && (
        <CalendarModal
          value={current}
          min={oldest}
          max={today}
          onPick={(day) => {
            setCalendarOpen(false);
            show(day);
          }}
          onToday={() => {
            setCalendarOpen(false);
            if (!picked && loaded.past()) void reload();
            else show("");
          }}
          onClose={closeCalendar}
        />
      )}
    </KeyboardAvoidingView>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  fill: { flex: 1 },
  screen: { padding: space.lg, gap: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.heading, fontWeight: "700", color: colors.text },
  heading: { fontSize: font.title, fontWeight: "600", color: colors.text },
  label: { fontSize: font.body, fontWeight: "600", color: colors.text },
  muted: { fontSize: font.small, color: colors.muted },
  dayRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  day: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    columnGap: space.md,
  },
  dayText: { fontSize: font.body, fontWeight: "600", color: colors.text },
  dayButton: {
    flexShrink: 1,
    minHeight: TOUCH_TARGET,
    paddingHorizontal: space.xs,
    justifyContent: "center",
    borderBottomWidth: 1,
    borderBottomColor: colors.primary,
  },
  photoStart: { gap: space.sm },
  done: { gap: space.sm },
  meal: { gap: space.xs },
  busy: { opacity: 0.5 },
  mealHead: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: space.md,
  },
  sameMeal: { gap: space.sm },
  entry: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space.sm },
  // On narrow screens the actions go below the name instead of squeezing it.
  entryText: { flexGrow: 1, flexShrink: 1, flexBasis: 160, fontSize: font.body, color: colors.text },
  entryActions: { flexDirection: "row", gap: space.md, marginLeft: "auto" },
  linkButton: { minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET, justifyContent: "center" },
  link: { color: colors.primary, fontWeight: "600", fontSize: font.body },
}));
