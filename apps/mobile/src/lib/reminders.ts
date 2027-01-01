/**
 * Reminders that the phone shows by itself (ADR-0036): no push server, no token, nothing is sent.
 * The next days are scheduled one by one, and again each time the app is opened, so that a day whose
 * check-in is done can be left out and reminders end when the app is not used any more.
 */
import { localToday } from "@buddy/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { NotificationResponse, SchedulableNotificationTriggerInput } from "expo-notifications";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";

import { currentLocale, useI18n } from "../i18n";
import { MESSAGES } from "../i18n/messages";
import { useForeground } from "./phone";

/** The times to choose from, in minutes after midnight. Today shows the evening from 18:00. */
export const REMINDER_TIMES = {
  checkin: { first: 4 * 60, last: 11 * 60 + 45, usual: 7 * 60 + 30 },
  evening: { first: 18 * 60, last: 23 * 60, usual: 20 * 60 + 30 },
} as const;
export const STEP_MIN = 15;

export type ReminderKind = keyof typeof REMINDER_TIMES;
export const REMINDER_KINDS = ["checkin", "evening"] as const satisfies readonly ReminderKind[];

export interface Reminder {
  on: boolean;
  /** Minutes after midnight on the phone's clock. */
  minutes: number;
}
export type Reminders = Record<ReminderKind, Reminder>;
/** What the phone keeps: the choices and the day of the last check-in it knows of. */
type Saved = Reminders & { checkedIn: string | null };

export const REMINDERS_KEY = "buddy-reminders";
/** Without opening the app the reminders end after this many days (the texts say so). */
export const DAYS_AHEAD = 7;
const CHANNEL = "reminders";

type Native = typeof import("expo-notifications");
let native: Native | null | undefined;

/** Null in a build without the native module: the app then works without reminders. */
function load(): Native | null {
  if (native === undefined) {
    try {
      native = require("expo-notifications") as Native;
      // Whoever has the app open needs no reminder.
      native.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: false,
          shouldShowList: false,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });
    } catch {
      native = null;
    }
  }
  return native;
}

// Now, while the app's code loads: only then can a missing module be caught. Later, React Native's
// `require` reports it as a fatal error, which ends the app, instead of throwing it to us.
load();

export function remindersAvailable(): boolean {
  return load() !== null;
}

let last: Promise<unknown> = Promise.resolve();

/** One after the other, each from what is stored by then: nothing is scheduled again after a logout. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work);
  last = mine.catch(() => undefined);
  return mine;
}

async function read(): Promise<Saved> {
  const text = await AsyncStorage.getItem(REMINDERS_KEY);
  let stored: Partial<Record<keyof Saved, unknown>> = {};
  try {
    stored = (JSON.parse(text ?? "{}") as typeof stored | null) ?? {};
  } catch {
    // Not readable: everything is off.
  }
  const reminder = (kind: ReminderKind): Reminder => {
    const { first, last: latest, usual } = REMINDER_TIMES[kind];
    const { on, minutes } = (stored[kind] ?? {}) as Partial<Reminder>;
    const valid = Number.isInteger(minutes) && minutes! >= first && minutes! <= latest;
    return { on: on === true, minutes: valid ? minutes! : usual };
  };
  return {
    checkin: reminder("checkin"),
    evening: reminder("evening"),
    checkedIn: typeof stored.checkedIn === "string" ? stored.checkedIn : null,
  };
}

const write = (saved: Saved) => AsyncStorage.setItem(REMINDERS_KEY, JSON.stringify(saved));
const anyOn = (reminders: Reminders) => REMINDER_KINDS.some((kind) => reminders[kind].on);

/** The reminders of the coming days, on the phone's clock (also over a clock change). */
function coming(saved: Saved, now: Date): { kind: ReminderKind; day: string; at: Date }[] {
  return REMINDER_KINDS.filter((kind) => saved[kind].on).flatMap((kind) =>
    Array.from({ length: DAYS_AHEAD }, (_, ahead) => {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, 0, saved[kind].minutes);
      return { kind, day: localToday(at), at };
    }).filter(({ day, at }) => at > now && !(kind === "checkin" && day === saved.checkedIn)),
  );
}

/** An iPhone gets the time on the clock, so it can follow a new time zone. Android knows only the
 * moment: opening the app in the new time zone sets it right. */
function trigger(at: Date): SchedulableNotificationTriggerInput {
  const types = load()!.SchedulableTriggerInputTypes;
  return Platform.OS === "ios"
    ? {
        type: types.CALENDAR,
        year: at.getFullYear(),
        month: at.getMonth() + 1,
        day: at.getDate(),
        hour: at.getHours(),
        minute: at.getMinutes(),
        repeats: false,
      }
    : { type: types.DATE, date: at, channelId: CHANNEL };
}

/** Android's category in the phone's settings; Android 13 asks for the permission only once it exists. */
async function makeChannel(phone: Native): Promise<void> {
  if (Platform.OS !== "android") return;
  await phone.setNotificationChannelAsync(CHANNEL, {
    name: MESSAGES[currentLocale()].reminders.title,
    importance: phone.AndroidImportance.DEFAULT,
  });
}

/** Takes back every reminder, waiting or shown. The app has no other notifications. */
async function clear(phone: Native): Promise<void> {
  await phone.cancelAllScheduledNotificationsAsync();
  await phone.dismissAllNotificationsAsync();
}

async function schedule(saved: Saved): Promise<void> {
  const phone = load();
  if (!phone) return;
  await clear(phone);
  if (!anyOn(saved)) return;
  await makeChannel(phone); // also gives it the name in the app's language
  const texts = MESSAGES[currentLocale()].reminders.notification;
  for (const { kind, day, at } of coming(saved, new Date())) {
    await phone.scheduleNotificationAsync({
      identifier: `${kind}:${day}`,
      content: { ...texts[kind], sound: "default" },
      trigger: trigger(at),
    });
  }
}

export async function readReminders(): Promise<Reminders> {
  const { checkin, evening } = await inTurn(read);
  return { checkin, evening };
}

/** Whether the phone shows notifications of this app; `ask` lets the system ask, if it still does. */
export async function remindersAllowed(ask = false): Promise<boolean> {
  const phone = load();
  if (!phone) return false;
  if (ask) await makeChannel(phone);
  const { status } = ask
    ? await phone.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } })
    : await phone.getPermissionsAsync();
  if (status !== "granted") return false;
  if (Platform.OS !== "android") return true;
  const channel = await phone.getNotificationChannelAsync(CHANNEL); // can be switched off by itself
  return channel?.importance !== phone.AndroidImportance.NONE;
}

/** Saves and schedules one reminder; when the phone refuses, the choice stays as it was. Switching
 * off always holds once the phone has taken the reminders back, also if it then refuses the other. */
export function setReminder(kind: ReminderKind, reminder: Reminder): Promise<void> {
  return inTurn(async () => {
    const before = await read();
    const next = { ...before, [kind]: reminder };
    await write(next);
    try {
      await schedule(next);
    } catch (error) {
      const takenBack = !reminder.on && (await clear(load()!).then(() => true, () => false));
      if (takenBack) return; // the other one is tried again when the app is next opened
      await write(before);
      await schedule(before).catch(() => undefined);
      throw error;
    }
  });
}

/** Schedules the coming days anew: the app was opened, or its language changed. */
export function refreshReminders(): Promise<void> {
  return inTurn(async () => {
    const saved = await read();
    if (anyOn(saved)) await schedule(saved);
  });
}

/** The check-in of this day is done: its reminder has nothing to say any more. */
export function checkedInOn(day: string): Promise<void> {
  return inTurn(async () => {
    const saved = await read();
    if (saved.checkedIn === day) return;
    const next = { ...saved, checkedIn: day };
    await write(next);
    if (saved.checkin.on) await schedule(next);
  });
}

/** The reminders are one person's: off with their session, so the next account starts without any. */
export function forgetReminders(): Promise<void> {
  return inTurn(async () => {
    try {
      const phone = load();
      if (phone) await clear(phone);
    } finally {
      await AsyncStorage.removeItem(REMINDERS_KEY);
    }
  });
}

/** Calls `open` for a tapped reminder, also for the tap that started the app or came before the login. */
function onReminderTapped(open: (kind: ReminderKind) => void): () => void {
  const phone = load();
  if (!phone) return () => undefined;
  const handle = (response: NotificationResponse | null) => {
    if (!response) return;
    phone.clearLastNotificationResponse(); // once only
    const kind = REMINDER_KINDS.find((k) => response.notification.request.identifier.startsWith(`${k}:`));
    if (kind) open(kind);
  };
  const subscription = phone.addNotificationResponseReceivedListener(handle);
  handle(phone.getLastNotificationResponse());
  return () => subscription.remove();
}

/** For the logged-in app: keeps the reminders up to date and opens what a tapped one is about. */
export function useReminders(open: (kind: ReminderKind) => void): void {
  const { locale } = useI18n();
  const latest = useRef(open);
  useEffect(() => {
    latest.current = open;
  });
  useEffect(() => {
    void refreshReminders().catch(() => undefined);
  }, [locale]);
  useForeground(() => void refreshReminders().catch(() => undefined));
  useEffect(() => onReminderTapped((kind) => latest.current(kind)), []);
}
