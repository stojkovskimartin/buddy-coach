import AsyncStorage from "@react-native-async-storage/async-storage";
import { localToday } from "@buddy/shared";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { MESSAGES } from "../src/i18n/messages";
import {
  REMINDERS_KEY,
  checkedInOn,
  forgetReminders,
  readReminders,
  refreshReminders,
  remindersAllowed,
  setReminder,
} from "../src/lib/reminders";
import { setPhoneDate } from "../test/foreground";

const phone = jest.mocked(Notifications);
const os = Platform.OS;
const ON = { on: true, minutes: 7 * 60 + 30 };

/** What the phone has scheduled since the last time it was cleared. */
function scheduled() {
  const cleared = phone.cancelAllScheduledNotificationsAsync.mock.invocationCallOrder.at(-1) ?? 0;
  return phone.scheduleNotificationAsync.mock.calls
    .filter((_, i) => phone.scheduleNotificationAsync.mock.invocationCallOrder[i]! > cleared)
    .map(([request]) => request);
}
const ids = () => scheduled().map((request) => request.identifier);

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  setPhoneDate(new Date(2027, 0, 10, 6, 0));
});

afterEach(() => {
  Platform.OS = os;
  jest.useRealTimers();
});

describe("what is scheduled", () => {
  it("is nothing at first, and opening the app does not even touch the phone", async () => {
    expect(await readReminders()).toEqual({
      checkin: { on: false, minutes: 450 },
      evening: { on: false, minutes: 1230 },
    });
    await refreshReminders();
    expect(phone.cancelAllScheduledNotificationsAsync).not.toHaveBeenCalled();
    expect(phone.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
  });

  it("is the next 7 days at the chosen time, and only what is switched on", async () => {
    await setReminder("checkin", ON);
    expect(ids()).toEqual([10, 11, 12, 13, 14, 15, 16].map((day) => `checkin:2027-01-${day}`));
    await setReminder("evening", { on: true, minutes: 20 * 60 });
    expect(ids()).toHaveLength(14);
    await setReminder("checkin", { ...ON, on: false });
    expect(ids().every((id) => id!.startsWith("evening:"))).toBe(true);
    await setReminder("evening", { on: false, minutes: 20 * 60 });
    expect(ids()).toEqual([]);
  });

  it("leaves out a time that is over today", async () => {
    setPhoneDate(new Date(2027, 0, 10, 7, 30));
    await setReminder("checkin", ON);
    expect(ids()[0]).toBe("checkin:2027-01-11");
  });

  it("moves on with each opening of the app and takes back what is still shown", async () => {
    await setReminder("checkin", ON);
    setPhoneDate(new Date(2027, 0, 14, 9, 0));
    phone.dismissAllNotificationsAsync.mockClear();
    await refreshReminders();
    expect(ids()[0]).toBe("checkin:2027-01-15");
    expect(ids().at(-1)).toBe("checkin:2027-01-20");
    expect(phone.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);
  });

  it("keeps the time on the clock over the change to summer time", async () => {
    Platform.OS = "android";
    setPhoneDate(new Date(2027, 2, 26, 6, 0)); // Europe: 28 March
    await setReminder("checkin", ON);
    const times = scheduled().map(({ trigger }) => (trigger as { date: Date }).date);
    expect(times).toHaveLength(7);
    expect(times.map((at) => [at.getHours(), at.getMinutes()])).toEqual(times.map(() => [7, 30]));
  });

  it("gives an iPhone the clock's time without a zone, and Android the moment in its channel", async () => {
    Platform.OS = "ios";
    await setReminder("checkin", ON);
    expect(scheduled()[0]!.trigger).toEqual({
      type: "calendar", year: 2027, month: 1, day: 10, hour: 7, minute: 30, repeats: false,
    });
    expect(phone.setNotificationChannelAsync).not.toHaveBeenCalled();

    Platform.OS = "android";
    await refreshReminders();
    expect(scheduled()[0]!.trigger).toEqual({ type: "date", date: new Date(2027, 0, 10, 7, 30), channelId: "reminders" });
    expect(phone.setNotificationChannelAsync).toHaveBeenCalledWith("reminders", { name: "Reminders", importance: 5 });
  });

  it("treats damaged or impossible stored values as off and the usual time", async () => {
    await AsyncStorage.setItem(REMINDERS_KEY, "{broken");
    expect((await readReminders()).checkin.on).toBe(false);
    await AsyncStorage.setItem(REMINDERS_KEY, "null");
    expect((await readReminders()).checkin.on).toBe(false);
    await AsyncStorage.setItem(
      REMINDERS_KEY,
      JSON.stringify({ checkin: { on: "yes", minutes: 450 }, evening: { on: true, minutes: 180 } }),
    );
    expect(await readReminders()).toEqual({
      checkin: { on: false, minutes: 450 },
      evening: { on: true, minutes: 1230 },
    });
  });
});

describe("a check-in already done", () => {
  it("takes back only that day's check-in reminder, also after the app is opened again", async () => {
    await setReminder("checkin", ON);
    await setReminder("evening", { on: true, minutes: 20 * 60 });
    await checkedInOn("2027-01-10");
    expect(ids()).not.toContain("checkin:2027-01-10");
    expect(ids()).toContain("checkin:2027-01-11");
    expect(ids()).toContain("evening:2027-01-10");
    await refreshReminders();
    expect(ids()).not.toContain("checkin:2027-01-10");
  });

  it("counts when the reminder is switched on afterwards; another day's does not", async () => {
    await checkedInOn("2027-01-09");
    await setReminder("checkin", ON);
    expect(ids()).toContain("checkin:2027-01-10");
    await setReminder("checkin", { ...ON, on: false });
    await checkedInOn("2027-01-10");
    expect(ids()).toEqual([]);
    await setReminder("checkin", ON);
    expect(ids()[0]).toBe("checkin:2027-01-11");
  });
});

describe("forgetting", () => {
  it("takes back everything and leaves nothing stored", async () => {
    await setReminder("checkin", ON);
    await checkedInOn(localToday());
    await forgetReminders();
    expect(ids()).toEqual([]);
    expect(await AsyncStorage.getItem(REMINDERS_KEY)).toBeNull();
    await refreshReminders();
    expect(ids()).toEqual([]);
  });

  it("comes after a change still under way, and is not undone by a later refresh", async () => {
    void setReminder("checkin", ON);
    void forgetReminders();
    await refreshReminders();
    expect(ids()).toEqual([]);
    expect((await readReminders()).checkin.on).toBe(false);
  });

  it("forgets the choice even when the phone fails to take the reminders back", async () => {
    await setReminder("checkin", ON);
    phone.cancelAllScheduledNotificationsAsync.mockRejectedValueOnce(new Error("system"));
    await expect(forgetReminders()).rejects.toThrow();
    expect(await AsyncStorage.getItem(REMINDERS_KEY)).toBeNull();
  });
});

describe("when the phone refuses", () => {
  it("keeps the choice from before if scheduling fails", async () => {
    phone.scheduleNotificationAsync.mockRejectedValueOnce(new Error("full"));
    await expect(setReminder("checkin", ON)).rejects.toThrow("full");
    expect((await readReminders()).checkin.on).toBe(false);
  });

  it("still switches one off when it then refuses the other", async () => {
    await setReminder("checkin", ON);
    await setReminder("evening", { on: true, minutes: 20 * 60 });
    phone.scheduleNotificationAsync.mockRejectedValueOnce(new Error("denied"));
    await setReminder("checkin", { ...ON, on: false });
    const { checkin, evening } = await readReminders();
    expect([checkin.on, evening.on]).toEqual([false, true]);
    await refreshReminders();
    expect(ids().every((id) => id!.startsWith("evening:"))).toBe(true);
  });

  it("asks only when told to, for alerts and sound and nothing critical", async () => {
    Platform.OS = "ios";
    phone.getPermissionsAsync.mockResolvedValueOnce({ status: "undetermined" } as never);
    expect(await remindersAllowed()).toBe(false);
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(await remindersAllowed(true)).toBe(true);
    expect(phone.requestPermissionsAsync).toHaveBeenCalledWith({ ios: { allowAlert: true, allowSound: true } });
  });

  it("makes Android's channel before asking, and sees one that was switched off", async () => {
    Platform.OS = "android";
    expect(await remindersAllowed(true)).toBe(true);
    expect(phone.setNotificationChannelAsync.mock.invocationCallOrder[0]!).toBeLessThan(
      phone.requestPermissionsAsync.mock.invocationCallOrder[0]!,
    );
    phone.getNotificationChannelAsync.mockResolvedValueOnce({ importance: 2 } as never);
    expect(await remindersAllowed()).toBe(false);
  });
});

describe("the texts on the lock screen", () => {
  it("say nothing about health, food, sport or goals, in every language", () => {
    const telling =
      /\d|kcal|calor|kalor|калор|weight|gewicht|тежин|sleep|schlaf|сон|readiness|bereitschaft|подготв|train|трен|run|lauf|трч|goal|ziel|цел|food|essen|храна|streak|serie|health|gesund|здрав/i;
    for (const { reminders } of Object.values(MESSAGES)) {
      for (const { title, body } of Object.values(reminders.notification)) {
        expect(`${title} ${body}`).not.toMatch(telling);
      }
    }
    expect(JSON.stringify(MESSAGES.de.reminders)).not.toContain("ß");
  });
});

describe("a build without the native module", () => {
  it("does nothing and fails nowhere", async () => {
    jest.resetModules();
    jest.doMock("expo-notifications", () => {
      throw new Error("Cannot find native module");
    });
    const without = require("../src/lib/reminders") as typeof import("../src/lib/reminders");
    expect(without.remindersAvailable()).toBe(false);
    expect(await without.remindersAllowed(true)).toBe(false);
    await without.setReminder("checkin", ON);
    await without.refreshReminders();
    await without.forgetReminders();
  });
});
