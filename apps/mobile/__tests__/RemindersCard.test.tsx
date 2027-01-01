import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { AccessibilityInfo, Linking } from "react-native";

import App from "../App";
import * as reminders from "../src/lib/reminders";
import { appProps, checkin, consents, fakeApi } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

const { REMINDERS_KEY, forgetReminders } = reminders;
const phone = jest.mocked(Notifications);
const BOTH_ON = JSON.stringify({ checkin: { on: true, minutes: 450 }, evening: { on: true, minutes: 1230 } });
const stored = async () => JSON.parse((await AsyncStorage.getItem(REMINDERS_KEY)) ?? "null");

beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
});
afterEach(async () => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  phone.getPermissionsAsync.mockImplementation(async () => ({ status: "granted" }) as never);
  phone.getLastNotificationResponse.mockImplementation(() => null);
  await forgetReminders();
});

async function open(api = fakeApi()) {
  await render(<App {...appProps(api, true)} />);
  await screen.findByLabelText("Quick actions");
  return api;
}
async function openSettings(api = fakeApi()) {
  await open(api);
  await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
  await screen.findByRole("header", { name: "Reminders" });
  await waitFor(() => expect(screen.getByRole("switch", { name: "Morning check-in" })).toBeEnabled());
}
const tap = (identifier: string) => ({ notification: { request: { identifier } } }) as never;

describe("Settings: reminders", () => {
  it("are off at first, and the phone is asked only when one is switched on", async () => {
    await openSettings();
    const morning = screen.getByRole("switch", { name: "Morning check-in" });
    expect(morning).not.toBeChecked();
    expect(screen.getByRole("switch", { name: "Evening wrap-up" })).not.toBeChecked();
    expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();

    await fireEvent(morning, "valueChange", true);
    expect(phone.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("07:30")).toBeTruthy();
    await waitFor(async () => expect((await stored()).checkin).toEqual({ on: true, minutes: 450 }));
    expect((await stored()).evening.on).toBe(false);
  }, 20_000);

  it("have their own times, in steps of 15 minutes within the morning and the evening", async () => {
    await AsyncStorage.setItem(
      REMINDERS_KEY,
      JSON.stringify({ checkin: { on: true, minutes: 450 }, evening: { on: true, minutes: 1095 } }),
    );
    await openSettings();
    await fireEvent.press(screen.getByRole("button", { name: "Morning check-in: 15 minutes later" }));
    expect(screen.getByText("07:45")).toBeTruthy();
    const earlier = { name: "Evening wrap-up: 15 minutes earlier" };
    await fireEvent.press(screen.getByRole("button", earlier));
    expect(screen.getByText("18:00")).toBeTruthy();
    expect(screen.getByRole("button", earlier)).toBeDisabled();
    await waitFor(async () => expect(await stored()).toMatchObject({ checkin: { minutes: 465 }, evening: { minutes: 1080 } }));
  });

  it("stay off when the phone refuses, with the way to its settings; allowed there, the hint goes", async () => {
    const back = watchForeground();
    const settings = jest.spyOn(Linking, "openSettings").mockResolvedValue(undefined);
    await openSettings();
    phone.requestPermissionsAsync.mockResolvedValueOnce({ status: "denied" } as never);
    await fireEvent(screen.getByRole("switch", { name: "Morning check-in" }), "valueChange", true);

    expect(await screen.findByText(/^Your phone does not let Buddy Coach show notifications/)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Morning check-in" })).not.toBeChecked();
    expect(phone.scheduleNotificationAsync).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Open the phone's settings" }));
    expect(settings).toHaveBeenCalledTimes(1);
    await back();
    await waitFor(() => expect(screen.queryByText(/^Your phone does not let/)).toBeNull());
  });

  it("say so when notifications were forbidden later in the phone's settings", async () => {
    await AsyncStorage.setItem(REMINDERS_KEY, BOTH_ON);
    phone.getPermissionsAsync.mockImplementation(async () => ({ status: "denied" }) as never);
    await openSettings();
    expect(await screen.findByText(/^Your phone does not let/)).toBeTruthy();
  });

  it("cannot be switched on without the native module, and the card says why", async () => {
    jest.spyOn(reminders, "remindersAvailable").mockReturnValue(false);
    await open();
    await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByText(/^Reminders need the newest version of the installed app/)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Morning check-in" })).toBeDisabled();
    expect(screen.queryByText(/^Your phone does not let/)).toBeNull();
  });

  it("go back to off with a message when scheduling fails", async () => {
    await openSettings();
    phone.scheduleNotificationAsync.mockRejectedValueOnce(new Error("system"));
    await fireEvent(screen.getByRole("switch", { name: "Morning check-in" }), "valueChange", true);
    expect(await screen.findByText("The reminder could not be set. Please try again.")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Morning check-in" })).not.toBeChecked();
  });

  it("are not switched on for the next account when the session ends while the phone asks", async () => {
    let answer: (value: never) => void = () => undefined;
    let expire: () => void = () => undefined;
    const api = fakeApi();
    await render(
      <App
        {...appProps(api, true)}
        createApi={(_tokens, onExpired) => {
          expire = onExpired;
          return api;
        }}
      />,
    );
    await fireEvent.press(await screen.findByRole("button", { name: "Settings" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Morning check-in" })).toBeEnabled());
    phone.requestPermissionsAsync.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never);
    await fireEvent(screen.getByRole("switch", { name: "Morning check-in" }), "valueChange", true);
    await act(async () => expire());
    await screen.findByRole("button", { name: "Log in" });
    await act(async () => answer({ status: "granted" } as never));
    expect(phone.scheduleNotificationAsync).not.toHaveBeenCalled();
    expect(await stored()).toBeNull();
  });
});

describe("reminders and the session", () => {
  it("follow a change of language", async () => {
    await AsyncStorage.setItem(REMINDERS_KEY, BOTH_ON);
    await openSettings();
    phone.scheduleNotificationAsync.mockClear();
    await fireEvent.press(screen.getByRole("radio", { name: "Deutsch" }));
    await waitFor(() =>
      expect(phone.scheduleNotificationAsync).toHaveBeenCalledWith(
        expect.objectContaining({ content: expect.objectContaining({ title: "Guten Morgen" }) }),
      ),
    );
    expect(phone.scheduleNotificationAsync).not.toHaveBeenCalledWith(
      expect.objectContaining({ content: expect.objectContaining({ title: "Good morning" }) }),
    );
  });

  it("know of a check-in that Today has loaded", async () => {
    setPhoneDate(new Date(2027, 0, 10, 6, 0));
    await AsyncStorage.setItem(REMINDERS_KEY, BOTH_ON);
    const done = checkin("2027-01-10", { sleep_quality: 4, soreness: 4, mood: 4 });
    await open(fakeApi({ getTodayCheckin: jest.fn(async () => done) }));
    await waitFor(async () => expect((await stored()).checkedIn).toBe("2027-01-10"));
  });

  it.each(["logout", "deletion", "withdrawn consent"])("are off after: %s", async (how) => {
    await AsyncStorage.setItem(REMINDERS_KEY, BOTH_ON);
    await openSettings(fakeApi({ getConsents: jest.fn(async () => consents()) }));
    await waitFor(() => expect(phone.scheduleNotificationAsync).toHaveBeenCalled());
    phone.cancelAllScheduledNotificationsAsync.mockClear();
    if (how === "logout") {
      await fireEvent.press(screen.getByRole("button", { name: "Back" }));
      await fireEvent.press(screen.getByRole("button", { name: "Log out" }));
    } else if (how === "deletion") {
      await fireEvent.changeText(screen.getByLabelText("Password to delete the account"), "a long password");
      await fireEvent.press(screen.getByRole("checkbox", { name: /^I understand that my account/ }));
      await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    } else {
      const health = await screen.findByRole("switch", { name: "Allow processing of my health data" });
      await fireEvent(health, "valueChange", false);
      await fireEvent.press(screen.getByRole("button", { name: "Withdraw consent" }));
      await fireEvent.press(await screen.findByRole("button", { name: "Open Settings" }));
      await screen.findByRole("header", { name: "Privacy" });
      expect(screen.queryByRole("header", { name: "Reminders" })).toBeNull();
    }
    await waitFor(async () => expect(await stored()).toBeNull());
    expect(phone.cancelAllScheduledNotificationsAsync).toHaveBeenCalled();
  });
});

describe("a tapped reminder", () => {
  it("opens Today at the check-in from another tab", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    await open();
    await fireEvent.press(screen.getByRole("tab", { name: "Food" }));
    expect(screen.getByRole("tab", { name: "Food" })).toBeSelected();
    focus.mockClear();
    const listener = phone.addNotificationResponseReceivedListener.mock.calls.at(-1)![0];
    await act(async () => listener(tap("checkin:2027-01-10")));
    expect(screen.getByRole("tab", { name: "Today" })).toBeSelected();
    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), "focus"));
    expect(phone.clearLastNotificationResponse).toHaveBeenCalled();
  });

  it("leaves an open screen open, so nothing typed is lost", async () => {
    await openSettings();
    const listener = phone.addNotificationResponseReceivedListener.mock.calls.at(-1)![0];
    await act(async () => listener(tap("evening:2027-01-10")));
    expect(screen.getByRole("header", { name: "Settings" })).toBeTruthy();
  });

  it("that started the app waits for the login", async () => {
    phone.getLastNotificationResponse.mockImplementation(() => tap("checkin:2027-01-10"));
    await render(<App {...appProps(fakeApi(), false)} />);
    await fireEvent.changeText(await screen.findByLabelText("Email"), "ana@example.com");
    expect(phone.clearLastNotificationResponse).not.toHaveBeenCalled();
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    await screen.findByLabelText("Quick actions");
    expect(phone.clearLastNotificationResponse).toHaveBeenCalledTimes(1);
  });
});
