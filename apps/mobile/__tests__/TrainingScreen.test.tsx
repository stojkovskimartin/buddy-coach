import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { ApiError, type Workout } from "@buddy/api-client";
import { localToday } from "@buddy/shared";
import { getLocales } from "expo-localization";
import { AccessibilityInfo, Alert, BackHandler } from "react-native";

import App from "../App";
import { appProps, fakeApi, trainingLoad, workout } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

/** The phone's day `days` from today. */
function phoneDay(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localToday(d);
}
const deviceLocales = getLocales as jest.Mock;

afterEach(async () => {
  jest.restoreAllMocks();
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
  await AsyncStorage.clear();
});

/** Opens the training screen from Today's quick actions. */
async function openTraining(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  const group = await screen.findByLabelText("Quick actions");
  await screen.findByText("No training load this week yet."); // today's training loaded: the server's day is known
  await fireEvent.press(within(group).getByRole("button", { name: "Log a workout" }));
  return screen.findByRole("header", { name: "Training" });
}

describe("Training: open and close", () => {
  it("opens from the quick action and goes back to Today", async () => {
    const api = fakeApi();
    expect(await openTraining(api)).toBeTruthy();
    expect(screen.queryByLabelText("Quick actions")).toBeNull();
    expect(await screen.findByText("No workouts in the last 4 weeks.")).toBeTruthy();
    expect(api.listWorkouts).toHaveBeenCalledWith();
    await fireEvent.press(screen.getByRole("button", { name: "Back to Today" }));
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Training" })).toBeNull();
  });

  it("opens from today's training card", async () => {
    await render(<App {...appProps(fakeApi(), true)} />);
    await screen.findByText(/No workout today yet/);
    const group = screen.getByLabelText("Quick actions");
    const buttons = screen.getAllByRole("button", { name: "Log a workout" });
    const card = buttons.find((b) => !within(group).queryAllByRole("button").includes(b));
    await fireEvent.press(card!);
    expect(await screen.findByRole("header", { name: "Training" })).toBeTruthy();
  });

  it("starts on the phone's day, like the web", async () => {
    await openTraining(fakeApi());
    expect(screen.getByLabelText("Date (YYYY-MM-DD)").props.value).toBe(localToday());
    expect(screen.getByLabelText("Time (HH:MM)").props.value).toMatch(/^\d\d:\d\d$/);
  });
});

describe("Training: log a workout", () => {
  it("sends the activity, start, minutes, distance and feedback", async () => {
    const api = fakeApi();
    await openTraining(api);
    await fireEvent.press(screen.getByRole("radio", { name: "Cycling" }));
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "45,5");
    await fireEvent.changeText(screen.getByLabelText("Date (YYYY-MM-DD)"), "2026-11-19");
    await fireEvent.changeText(screen.getByLabelText("Time (HH:MM)"), "7.30");
    await fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "20,25");
    await fireEvent.changeText(screen.getByLabelText("Average heart rate – optional"), "142");
    await fireEvent.press(screen.getByRole("radio", { name: "Effort 7 of 10" }));
    await fireEvent.press(screen.getByRole("button", { name: "Feeling and pain" }));
    await fireEvent.press(screen.getByRole("radio", { name: /How did it feel\? 4/ }));
    await fireEvent.press(screen.getByRole("switch", { name: /Pain during or after it/ }));
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));

    expect(await screen.findByText("Workout saved.")).toBeTruthy();
    expect(api.logWorkout).toHaveBeenCalledTimes(1);
    const sent = api.logWorkout.mock.calls[0]![0];
    expect(sent).toEqual({
      activity: "cycling",
      started_at: expect.stringMatching(/^2026-11-19T07:30:00[+-]\d\d:\d\d$/),
      duration_min: 45.5,
      distance_km: 20.25,
      avg_hr: 142,
      rpe: 7,
      feeling: 4,
      pain: true,
    });
    expect(screen.getByLabelText("Minutes").props.value).toBe(""); // ready for the next one
    expect(api.listWorkouts).toHaveBeenCalledTimes(4); // the card and the list, then both again
  });

  it("sends only what is required when nothing else is filled in", async () => {
    const api = fakeApi();
    await openTraining(api);
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "30");
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    await screen.findByText("Workout saved.");
    expect(Object.keys(api.logWorkout.mock.calls[0]![0]).sort()).toEqual(["activity", "duration_min", "started_at"]);
  });

  it("offers the distance for every activity", async () => {
    const api = fakeApi();
    await openTraining(api);
    await fireEvent.press(screen.getByRole("radio", { name: "Strength training" }));
    await fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "2");
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "40");
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    await screen.findByText("Workout saved.");
    expect(api.logWorkout.mock.calls[0]![0]).toMatchObject({ activity: "strength", distance_km: 2 });
  });

  it("saves an untouched date on the phone's day when the profile's day is already tomorrow", async () => {
    const tomorrow = phoneDay(1);
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValue(
        trainingLoad([{ day: tomorrow, load: 0, fitness: 0, fatigue: 0, form: 0 }]),
      ),
    });
    await openTraining(api);
    await fireEvent.changeText(screen.getByLabelText("Time (HH:MM)"), "00:00");
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "30");
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    expect(await screen.findByText("Workout saved.")).toBeTruthy();
    expect(screen.queryByText("A workout cannot start in the future.")).toBeNull();
    expect(api.logWorkout.mock.calls[0]![0].started_at.slice(0, 10)).toBe(localToday());
  });

  it("sends a workout once when Save is tapped twice", async () => {
    const api = fakeApi({ logWorkout: jest.fn(() => new Promise(() => undefined)) });
    await openTraining(api);
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "30");
    const save = screen.getByRole("button", { name: "Save workout" });
    await fireEvent.press(save);
    await fireEvent.press(save);
    expect(api.logWorkout).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["minutes missing", {}, "Enter the minutes (1–1440)."],
    ["minutes zero", { Minutes: "0" }, "Enter the minutes (1–1440)."],
    ["minutes above a day", { Minutes: "1441" }, "Enter the minutes (1–1440)."],
    ["no real date", { Minutes: "30", "Date (YYYY-MM-DD)": "2026-02-30" }, "Enter the date as YYYY-MM-DD."],
    ["no real time", { Minutes: "30", "Time (HH:MM)": "25:00" }, "Enter the time as HH:MM."],
    ["tomorrow on the phone", { Minutes: "30", "Date (YYYY-MM-DD)": phoneDay(1) }, "A workout cannot start in the future."],
    ["a start later than now", { Minutes: "30", "Date (YYYY-MM-DD)": "2999-01-01" }, "A workout cannot start in the future."],
    ["distance too far", { Minutes: "30", "Distance (km) – optional": "1001" }, "Enter the distance in km (0–1000)."],
    ["heart rate too high", { Minutes: "30", "Average heart rate – optional": "231" }, "Enter the average heart rate (30–230)."],
  ])("refuses %s", async (_case, fields: Record<string, string>, message) => {
    const api = fakeApi();
    await openTraining(api);
    for (const [label, value] of Object.entries(fields)) {
      await fireEvent.changeText(screen.getByLabelText(label), value);
    }
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(api.logWorkout).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps what was typed", async () => {
    const api = fakeApi({ logWorkout: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    await openTraining(api);
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "30");
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
    expect(screen.getByLabelText("Minutes").props.value).toBe("30");
  });

  it("refreshes today's training card and the food targets after saving", async () => {
    const logged = workout({ id: "new", source: "manual", activity: "rowing", duration_min: 40, load: 120 });
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([])),
      listWorkouts: jest.fn().mockResolvedValue([]),
    });
    await openTraining(api);
    const loads = api.getTrainingLoad.mock.calls.length;
    const targets = api.getTodayTargets.mock.calls.length;
    api.listWorkouts.mockResolvedValue([logged]);
    await fireEvent.changeText(screen.getByLabelText("Minutes"), "40");
    await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
    await screen.findByText("Workout saved.");
    expect(api.getTrainingLoad.mock.calls.length).toBe(loads + 1);
    expect(api.getTodayTargets.mock.calls.length).toBe(targets + 1); // the workout counts in them
    await fireEvent.press(screen.getByRole("button", { name: "Back to Today" }));
    const today = await screen.findByLabelText("Workouts today");
    expect(within(today).getByText("Rowing · 40 min · load 120")).toBeTruthy();
  });
});

describe("Training: recent workouts", () => {
  const synced = workout({ id: "w1", rpe: 6.5, feeling: 3 });

  it("lists each workout with its source and details", async () => {
    await openTraining(fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) }));
    expect(await screen.findByText("Apple Health · 50 min · 10.2 km · load 312")).toBeTruthy();
  });

  it("sends only the changed feedback", async () => {
    const api = fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) });
    await openTraining(api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Feedback for Running on / }));
    const form = screen.getByLabelText(/^Feedback for Running on /);
    // The device's 6.5 shows as 7 but is not sent unless changed.
    expect(within(form).getByRole("radio", { name: "Effort 7 of 10" }).props.accessibilityState.checked).toBe(true);
    await fireEvent.press(within(form).getByRole("radio", { name: /How did it feel\? 4/ }));
    await fireEvent.press(within(form).getByRole("button", { name: "Save feedback" }));
    expect(api.workoutFeedback).toHaveBeenCalledWith("w1", { feeling: 4 });
    expect(await screen.findByRole("button", { name: /^Feedback for Running on / })).toBeTruthy();
  });

  it("sends nothing when the feedback did not change", async () => {
    const api = fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) });
    await openTraining(api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Feedback for Running on / }));
    await fireEvent.press(screen.getByRole("button", { name: "Save feedback" }));
    expect(api.workoutFeedback).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Save feedback" })).toBeNull();
  });

  it("deletes a workout after the confirmation and reloads the list", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    const api = fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) });
    await openTraining(api);
    const calls = api.listWorkouts.mock.calls.length;
    api.listWorkouts.mockResolvedValue([]);
    await fireEvent.press(await screen.findByRole("button", { name: /^Delete Running on / }));
    expect(alert).toHaveBeenCalledWith(
      expect.stringMatching(/^Delete Running on /),
      "Delete this workout? A sync from your watch or phone will not bring it back.",
      expect.any(Array),
    );
    expect(api.deleteWorkout).toHaveBeenCalledWith("w1");
    expect(await screen.findByText("No workouts in the last 4 weeks.")).toBeTruthy();
    expect(api.listWorkouts.mock.calls.length).toBeGreaterThan(calls);
  });

  it("removes a deleted workout even when the reload fails", async () => {
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    const api = fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) });
    await openTraining(api);
    await screen.findByText("Apple Health · 50 min · 10.2 km · load 312");
    api.listWorkouts.mockRejectedValue(new Error("offline"));
    await fireEvent.press(screen.getByRole("button", { name: /^Delete Running on / }));
    expect(api.deleteWorkout).toHaveBeenCalledWith("w1");
    expect((await screen.findAllByText("offline")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Apple Health · 50 min · 10.2 km · load 312")).toBeNull();
  });

  it("keeps the workout when the deletion is cancelled", async () => {
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    const api = fakeApi({ listWorkouts: jest.fn().mockResolvedValue([synced]) });
    await openTraining(api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Delete Running on / }));
    expect(api.deleteWorkout).not.toHaveBeenCalled();
  });

  it("shows why a deletion failed", async () => {
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    const api = fakeApi({
      listWorkouts: jest.fn().mockResolvedValue([synced]),
      deleteWorkout: jest.fn().mockRejectedValue(new Error("Workout not found")),
    });
    await openTraining(api);
    await fireEvent.press(await screen.findByRole("button", { name: /^Delete Running on / }));
    expect(await screen.findByText("Workout not found")).toBeTruthy();
  });
});

describe("Training: Android back button and focus", () => {
  /** The newest back-button listener, as Android would call it. */
  function backListener(spy: jest.SpyInstance) {
    return spy.mock.calls[spy.mock.calls.length - 1]![1] as () => boolean;
  }

  it("closes Training and moves the screen reader back to today's training", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    await openTraining(fakeApi());
    focus.mockClear();
    let handled = false;
    await act(async () => {
      handled = backListener(add)();
    });
    expect(handled).toBe(true);
    expect(screen.queryByRole("header", { name: "Training" })).toBeNull();
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), "focus"));
  });

  it("closes the profile form", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await render(<App {...appProps(fakeApi(), true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.queryByLabelText("Quick actions")).toBeNull();
    await act(async () => {
      backListener(add)();
    });
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
  });

  it("leaves the back button alone while nothing is open", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await render(<App {...appProps(fakeApi(), true)} />);
    await screen.findByLabelText("Quick actions");
    expect(add).not.toHaveBeenCalledWith("hardwareBackPress", expect.any(Function));
  });
});

describe("Training: correct a workout logged by hand", () => {
  const typed = (overrides: Partial<Workout> = {}) =>
    workout({
      id: "m1",
      source: "manual",
      started_at: new Date(2026, 10, 18, 7, 0, 20).toISOString(),
      day: "2026-11-18",
      duration_min: 40,
      distance_km: 8,
      avg_hr: null,
      ...overrides,
    });
  const EDIT = "Edit Running on Wed 18 Nov";

  async function openEdit(api: ReturnType<typeof fakeApi>) {
    await openTraining(api);
    await fireEvent.press(await screen.findByRole("button", { name: EDIT }));
    const form = within(screen.getByLabelText(EDIT));
    return {
      ...form,
      type: (label: string, text: string) => fireEvent.changeText(form.getByLabelText(label), text),
      save: () => fireEvent.press(form.getByRole("button", { name: "Save changes" })),
    };
  }
  const withTyped = (overrides: Parameters<typeof fakeApi>[0] = {}) =>
    fakeApi({ listWorkouts: jest.fn().mockResolvedValue([typed()]), ...overrides });

  it("shows what is stored and sends only what changed, null for a cleared field", async () => {
    const api = withTyped();
    const form = await openEdit(api);
    expect(form.getByRole("radio", { name: "Running", checked: true })).toBeTruthy();
    for (const [label, value] of [
      ["Minutes", "40"],
      ["Date (YYYY-MM-DD)", "2026-11-18"],
      ["Time (HH:MM)", "07:00"],
      ["Distance (km) – optional", "8"],
    ] as const) {
      expect(form.getByLabelText(label).props.value).toBe(value);
    }
    expect(form.queryByRole("radio", { name: "Effort 7 of 10" })).toBeNull(); // feedback stays
    const lists = api.listWorkouts.mock.calls.length;
    const targets = api.getTodayTargets.mock.calls.length;

    await fireEvent.press(form.getByRole("radio", { name: "Cycling" }));
    await form.type("Minutes", "45,5");
    await form.type("Distance (km) – optional", "");
    await form.type("Average heart rate – optional", "142");
    await form.save();
    expect(api.editWorkout).toHaveBeenCalledWith("m1", {
      activity: "cycling",
      duration_min: 45.5,
      distance_km: null,
      avg_hr: 142,
    });
    await waitFor(() => expect(api.listWorkouts.mock.calls.length).toBeGreaterThan(lists));
    expect(api.getTodayTargets.mock.calls.length).toBe(targets + 1); // Today follows
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
  });

  it("sends a moved start with this phone's offset, and less than a minute", async () => {
    const api = withTyped();
    const form = await openEdit(api);
    await form.type("Date (YYYY-MM-DD)", "2026-11-17");
    await form.type("Time (HH:MM)", "18.15");
    await form.type("Minutes", "0,5");
    await form.save();
    const [id, sent] = api.editWorkout.mock.calls[0]!;
    expect(id).toBe("m1");
    expect(Object.keys(sent).sort()).toEqual(["duration_min", "started_at"]);
    expect(sent.duration_min).toBe(0.5);
    expect(Date.parse(sent.started_at!)).toBe(new Date(2026, 10, 17, 18, 15).getTime());
  });

  it.each([
    ["Minutes", "0", "Enter the minutes (more than 0, at most 1440)."],
    ["Minutes", "1441", "Enter the minutes (more than 0, at most 1440)."],
    ["Date (YYYY-MM-DD)", "2026-02-30", "Enter the date as YYYY-MM-DD."],
    ["Time (HH:MM)", "25:00", "Enter the time as HH:MM."],
    ["Date (YYYY-MM-DD)", "2999-01-01", "A workout cannot start in the future."],
    ["Distance (km) – optional", "1001", "Enter the distance in km (0–1000)."],
    ["Average heart rate – optional", "20", "Enter the average heart rate (30–230)."],
  ])("refuses %s = %s before sending", async (label, value, message) => {
    const api = withTyped();
    const form = await openEdit(api);
    await form.type(label, value);
    await form.save();
    expect(form.getByRole("alert")).toHaveTextContent(message);
    expect(api.editWorkout).not.toHaveBeenCalled();
    await form.type(label, "1");
    expect(form.queryByRole("alert")).toBeNull(); // the next check says
  });

  it("closes only the form with Android's back button", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await openEdit(withTyped());
    await act(async () => void (add.mock.calls.at(-1)![1] as () => boolean)());
    expect(screen.queryByRole("button", { name: "Save changes" })).toBeNull();
    expect(screen.getByRole("header", { name: "Training" })).toBeTruthy();
  });

  it.each([
    ["edit", /^Edit /, "Save changes"],
    ["feedback", /^Feedback /, "Save feedback"],
  ])("closes the %s form first, then Training, also after another tab was shown", async (_, open, save) => {
    // As Android does it: the newest listener is asked first, until one handles it.
    const listeners: Parameters<typeof BackHandler.addEventListener>[1][] = [];
    const add = jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, listener) => {
      listeners.push(listener);
      return { remove: () => void listeners.splice(listeners.indexOf(listener), 1) } as never;
    });
    let handled = true;
    const back = () => act(async () => void (handled = [...listeners].reverse().some((listener) => listener({} as never))));
    try {
      await openTraining(withTyped());
      await fireEvent.press(await screen.findByRole("button", { name: open }));
      await fireEvent.press(screen.getByRole("tab", { name: "Food" }));
      await back();
      expect(handled).toBe(false); // nothing of Food's is open: Android leaves the app
      await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
      expect(screen.getByRole("button", { name: save })).toBeTruthy();
      await back();
      expect(handled).toBe(true);
      expect(screen.queryByRole("button", { name: save })).toBeNull();
      expect(screen.getByRole("header", { name: "Training" })).toBeTruthy();
      await back();
      expect(screen.queryByRole("header", { name: "Training" })).toBeNull();
    } finally {
      add.mockRestore();
    }
  });

  it("closes an unchanged edit without a request, back at its button", async () => {
    const api = withTyped();
    const form = await openEdit(api);
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    focus.mockClear();
    await form.save();
    expect(screen.getByRole("button", { name: EDIT })).toBeTruthy();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(api.editWorkout).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and keeps the form", async () => {
    const api = withTyped({
      editWorkout: jest
        .fn()
        .mockRejectedValue(new ApiError(409, "workout_synced", "Only workouts logged by hand can be edited.")),
    });
    const form = await openEdit(api);
    await form.type("Minutes", "41");
    await form.save();
    expect(await form.findByRole("alert")).toHaveTextContent(/logged by hand/);
    expect(form.getByLabelText("Minutes").props.value).toBe("41");
  });

  it("offers no edit of a synced workout (its next sync would undo it)", async () => {
    await openTraining(fakeApi({ listWorkouts: jest.fn().mockResolvedValue([typed({ source: "garmin" })]) }));
    expect(await screen.findByRole("button", { name: "Feedback for Running on Wed 18 Nov" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: EDIT })).toBeNull();
  });
});

describe("Training: the app comes back the next day", () => {
  afterEach(() => jest.useRealTimers());

  it.each([
    ["moves an untouched date to today", null, "2026-11-20"],
    ["keeps a date the athlete typed", "2026-11-15", "2026-11-15"],
  ])("%s", async (_, typedDay, expected) => {
    setPhoneDate(new Date(2026, 10, 19, 21, 0));
    const back = watchForeground();
    const api = fakeApi();
    await openTraining(api);
    const date = () => screen.getByLabelText("Date (YYYY-MM-DD)");
    expect(date().props.value).toBe("2026-11-19");
    if (typedDay) await fireEvent.changeText(date(), typedDay);
    const lists = api.listWorkouts.mock.calls.length;
    jest.setSystemTime(new Date(2026, 10, 20, 7, 30));
    await back();
    expect(date().props.value).toBe(expected);
    if (!typedDay) expect(screen.getByLabelText("Time (HH:MM)").props.value).toBe("07:30");
    expect(api.listWorkouts.mock.calls.length).toBe(lists + 2); // Today's card below and this list
  });

  it.each([
    ["minutes", () => fireEvent.changeText(screen.getByLabelText("Minutes"), "45")],
    ["an activity", () => fireEvent.press(screen.getByRole("radio", { name: "Cycling" }))],
    ["a distance", () => fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "8")],
    ["a heart rate", () => fireEvent.changeText(screen.getByLabelText("Average heart rate – optional"), "142")],
    ["an effort", () => fireEvent.press(screen.getByRole("radio", { name: "Effort 7 of 10" }))],
  ])("keeps the day of a workout begun the evening before: %s", async (_, begin) => {
    setPhoneDate(new Date(2026, 10, 19, 21, 0));
    const back = watchForeground();
    await openTraining(fakeApi());
    await begin();
    jest.setSystemTime(new Date(2026, 10, 20, 7, 30));
    await back();
    expect(screen.getByLabelText("Date (YYYY-MM-DD)").props.value).toBe("2026-11-19");
    expect(screen.getByLabelText("Time (HH:MM)").props.value).toBe("21:00");
  });
});

describe("Training in Macedonian", () => {
  it("uses the web's wording and the shared activity names", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await render(<App {...appProps(fakeApi(), true)} />);
    const group = await screen.findByLabelText("Брзи акции");
    await screen.findByText(/Денес сè уште нема тренинг/);
    await fireEvent.press(within(group).getByRole("button", { name: "Внеси тренинг" }));
    expect(await screen.findByRole("header", { name: "Тренинг" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Трчање" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Зачувај тренинг" }));
    expect(await screen.findByText("Внеси ги минутите (1–1440).")).toBeTruthy();
  });
});
