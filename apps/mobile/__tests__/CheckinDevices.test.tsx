import type { DeviceValues } from "@buddy/api-client";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";

import App from "../App";
import { appProps, checkin, deviceValues, fakeApi } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

const SLEEP = "Hours of sleep (optional)";
const HRV = "Heart rate variability (ms)";
const RESTING = "Resting heart rate (beats per minute)";
const DAY = "2026-11-19";
const FROM_PHONE = deviceValues(DAY, {
  sleep_hours: { value: 7.3, source: "apple_health" },
  hrv_ms: { value: 48, source: "apple_health" },
  resting_hr: { value: 51, source: "polar" },
});
const mine = { sleep_quality: 4, soreness: 4, mood: 4, pain: false };

const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const save = () => fireEvent.press(screen.getByRole("button", { name: "Save check-in" }));
async function answerAll() {
  for (const radio of screen.getAllByRole("radio", { name: / 4 of 5/ })) await fireEvent.press(radio);
}
async function open(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  await screen.findByRole("button", { name: "Save check-in" });
}

/** An API whose device values arrive when the test says so. */
function late() {
  const arrive: ((values: DeviceValues) => void)[] = [];
  const answers = jest.fn(() => new Promise<DeviceValues>((resolve) => void arrive.push(resolve)));
  return { arrive, api: fakeApi({ deviceValues: answers }) };
}

describe("The check-in with values from a device", () => {
  it("fills them in with their source, submits nothing, and sends back what was shown", async () => {
    const api = fakeApi({ deviceValues: jest.fn().mockResolvedValue(FROM_PHONE) });
    await open(api);
    await waitFor(() => expect(field(SLEEP).props.value).toBe("7.3"));
    expect(field(SLEEP).props.accessibilityHint).toBe("From Apple Health");
    expect(screen.getAllByText("From Apple Health")).toHaveLength(2);
    expect(screen.getByText("From Polar")).toBeTruthy();
    expect(screen.getByText(/nothing is saved until you do/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save check-in" })).toBeDisabled(); // no answer yet

    await answerAll();
    await type(SLEEP, "6,5");
    expect(field(SLEEP).props.accessibilityHint).toBeUndefined(); // the athlete's own
    await type(HRV, "");
    expect(api.saveTodayCheckin).not.toHaveBeenCalled();
    expect(api.saveCheckin).not.toHaveBeenCalled();
    await save();
    expect(api.saveCheckin).toHaveBeenCalledWith(DAY, {
      ...mine,
      sleep_hours: 6.5,
      sleep_hours_source: null,
      hrv_ms: null,
      hrv_source: null,
      resting_hr: 51,
      resting_hr_source: "polar",
    });
    expect(api.saveTodayCheckin).not.toHaveBeenCalled();
  });

  it("never overwrites what was typed before they arrived, and offers them", async () => {
    const { api, arrive } = late();
    await open(api);
    await type(SLEEP, "8");
    await act(async () => arrive[0]!(FROM_PHONE));
    expect(field(SLEEP).props.value).toBe("8");
    expect(field(HRV).props.value).toBe("48");
    await fireEvent.press(screen.getByRole("button", { name: "Use 7.3 from Apple Health" }));
    expect(field(SLEEP).props.value).toBe("7.3");
    expect(screen.queryByRole("button", { name: /^Use / })).toBeNull();
  });

  it("fills in a night that came by itself when the app comes back", async () => {
    const comeBack = watchForeground();
    const api = fakeApi({ deviceValues: jest.fn().mockResolvedValueOnce(deviceValues(DAY)).mockResolvedValue(FROM_PHONE) });
    await open(api);
    await waitFor(() => expect(api.deviceValues).toHaveBeenCalledTimes(1));
    expect(field(SLEEP).props.value).toBe("");
    await comeBack();
    await waitFor(() => expect(field(SLEEP).props.value).toBe("7.3"));
  });

  it("takes over what a sync brought, and empties what is gone, but not the athlete's own", async () => {
    const api = fakeApi({ deviceValues: jest.fn().mockResolvedValueOnce(deviceValues(DAY)).mockResolvedValue(FROM_PHONE) });
    await open(api);
    await waitFor(() => expect(api.deviceValues).toHaveBeenCalledTimes(1));
    const showAgain = async () => {
      await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
      await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    };
    await showAgain();
    await waitFor(() => expect(field(SLEEP).props.value).toBe("7.3"));

    await type(HRV, "60");
    api.deviceValues.mockResolvedValue(deviceValues(DAY)); // switched off
    await showAgain();
    await waitFor(() => expect(field(SLEEP).props.value).toBe(""));
    expect(field(HRV).props.value).toBe("60");
    expect(screen.queryByLabelText(RESTING)).toBeNull();
    await answerAll();
    await save();
    expect(api.saveTodayCheckin).toHaveBeenCalledWith({ ...mine, hrv_ms: 60, hrv_source: null });
  });

  it("still names the device for a value taken over before the device's changed", async () => {
    const comeBack = watchForeground();
    const api = fakeApi({ deviceValues: jest.fn().mockResolvedValue(FROM_PHONE) });
    await open(api);
    await waitFor(() => expect(field(HRV).props.value).toBe("48"));
    await answerAll();
    await type(HRV, "60");
    await fireEvent.press(screen.getByRole("button", { name: "Use 48 from Apple Health" }));

    api.deviceValues.mockResolvedValue({ ...FROM_PHONE, hrv_ms: { value: 50, source: "apple_health" } });
    await comeBack();
    expect(await screen.findByRole("button", { name: "Use 50 from Apple Health" })).toBeTruthy();
    await save();
    expect(api.saveCheckin).toHaveBeenCalledWith(
      DAY,
      expect.objectContaining({ hrv_ms: 48, hrv_source: "apple_health" }), // never the athlete's own
    );
  });

  it("works as before when they cannot be loaded", async () => {
    const api = fakeApi({ deviceValues: jest.fn().mockRejectedValue(new Error("down")) });
    await open(api);
    await answerAll();
    expect(screen.queryByLabelText(HRV)).toBeNull();
    await save();
    expect(api.saveTodayCheckin).toHaveBeenCalledWith(mine);
    expect(screen.queryByText("down")).toBeNull();
  });

  it("shows a saved check-in as it is, only offers them, and refuses impossible values", async () => {
    const today = {
      ...checkin(DAY, { ...mine, sleep_hours: 8, resting_hr: 52 }),
      sleep_hours_source: null,
      resting_hr_source: "device" as const,
    };
    const api = fakeApi({
      getTodayCheckin: jest.fn().mockResolvedValue(today),
      deviceValues: jest.fn().mockResolvedValue(FROM_PHONE),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Change today's answers" }));
    expect(await screen.findByRole("button", { name: "Use 7.3 from Apple Health" })).toBeTruthy();
    expect(field(SLEEP).props.value).toBe("8");
    expect(field(HRV).props.value).toBe("");
    expect(screen.getByText("From a device")).toBeTruthy();
    expect(api.deviceValues).toHaveBeenCalledWith(DAY);

    await type(HRV, "301");
    expect(screen.getByText("Enter 1 to 300 ms.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save check-in" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("button", { name: "Use 48 from Apple Health" }));
    await save();
    expect(api.saveCheckin).toHaveBeenCalledWith(
      DAY,
      expect.objectContaining({ hrv_ms: 48, hrv_source: "apple_health", resting_hr: 52, resting_hr_source: "device" }),
    );
  });

  describe("over midnight", () => {
    const evening = new Date(2026, 10, 19, 23, 50);
    const morning = new Date(2026, 10, 20, 7, 30);
    const night = (day: string, value: number) => deviceValues(day, { sleep_hours: { value, source: "apple_health" } });
    const twoNights = () =>
      fakeApi({
        deviceValues: jest
          .fn()
          .mockResolvedValueOnce(night("2026-11-19", 7.2))
          .mockResolvedValue(night("2026-11-20", 6.4)),
      });
    beforeEach(() => setPhoneDate(evening));
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it("shows this morning's night when the app comes back, and takes no value for an answer", async () => {
      const back = watchForeground();
      const api = twoNights();
      await open(api);
      await waitFor(() => expect(field(SLEEP).props.value).toBe("7.2"));
      jest.setSystemTime(morning);
      await back();
      await waitFor(() => expect(field(SLEEP).props.value).toBe("6.4"));
      expect(screen.queryByText(/^These answers are for/)).toBeNull();
      await answerAll();
      await save();
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-20", expect.objectContaining({ sleep_hours: 6.4 }));
    });

    it("asks for the new night at the first answer on a screen left open", async () => {
      const api = twoNights();
      await open(api);
      await waitFor(() => expect(field(SLEEP).props.value).toBe("7.2"));
      jest.setSystemTime(morning);
      await answerAll();
      await waitFor(() => expect(field(SLEEP).props.value).toBe("6.4"));
      await save();
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-20", expect.objectContaining({ sleep_hours: 6.4 }));
    });

    it("saves nothing of the old night when the new one cannot be loaded", async () => {
      const api = twoNights();
      await open(api);
      await waitFor(() => expect(field(SLEEP).props.value).toBe("7.2"));
      api.deviceValues.mockReset().mockRejectedValue(new Error("down"));
      jest.setSystemTime(morning);
      await answerAll();
      await save();
      expect(api.saveTodayCheckin).toHaveBeenCalledWith(mine);
    });

    it("keeps the values of a check-in begun before midnight, for its day, also after a sync", async () => {
      const back = watchForeground();
      const api = twoNights();
      await open(api);
      await waitFor(() => expect(field(SLEEP).props.value).toBe("7.2"));
      await fireEvent.press(screen.getAllByRole("radio", { name: / 4 of 5/ })[0]!);
      jest.setSystemTime(morning);
      await back();
      expect(field(SLEEP).props.value).toBe("7.2");
      expect(api.deviceValues).toHaveBeenCalledTimes(1);
      await answerAll();
      expect(screen.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeTruthy();
      await save();
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ sleep_hours: 7.2 }));
    });

    it("does not put a night that arrives after midnight into the check-in of the day before", async () => {
      const { api, arrive } = late();
      await open(api);
      await fireEvent.press(screen.getAllByRole("radio", { name: / 4 of 5/ })[0]!);
      jest.setSystemTime(new Date(2026, 10, 20, 0, 5));
      await act(async () => arrive[0]!(night("2026-11-20", 6.4)));
      expect(field(SLEEP).props.value).toBe("");
      await answerAll();
      await save();
      expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", mine);
    });
  });
});
