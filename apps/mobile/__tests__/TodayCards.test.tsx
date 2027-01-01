import { act, fireEvent, render, screen, within, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";

import App from "../App";
import { setPhoneDate, watchForeground } from "../test/foreground";
import { appProps, checkin, fakeApi, profile, trainingLoad, weight, workout } from "../test/fakeApi";

const { pickPhoto } = jest.requireMock("../src/lib/photos");

const TODAY = { day: "2026-11-19", load: 180, fitness: 30, fatigue: 40, form: -10 };

async function quickActions(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  return screen.findByLabelText("Quick actions");
}

describe("Today: quick actions", () => {
  it("offers check-in and weight until they are done today", async () => {
    const group = await quickActions(fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()) }));
    for (const name of ["Check in", "Meal photo", "Search food", "Scan barcode", "Log weight", "Ask your coach", "Log a workout"]) {
      expect(await within(group).findByRole("button", { name })).toBeTruthy();
    }
  });

  it("leaves out check-in and weight once done on the server's today", async () => {
    const api = fakeApi({
      getTodayCheckin: jest.fn().mockResolvedValue(checkin("2026-11-19", { sleep_quality: 4, soreness: 4, mood: 4 })),
      listWeights: jest.fn().mockResolvedValue({ weights: [weight(77.6)], trend: [] }),
      getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([TODAY])),
    });
    const group = await quickActions(api);
    await screen.findByText(/Readiness 81\/100/);
    await screen.findByText("No workout today yet. Workouts synced from your health app show up here.");
    expect(within(group).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(group).queryByRole("button", { name: "Log weight" })).toBeNull();
    expect(within(group).getByRole("button", { name: "Meal photo" })).toBeTruthy();
  });

  it("hides check-in and weight while the server's day is loading", async () => {
    const group = await quickActions(fakeApi({ getTrainingLoad: jest.fn(() => new Promise(() => undefined)) }));
    await screen.findByText(/connect a smart scale/);
    expect(within(group).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(group).queryByRole("button", { name: "Log weight" })).toBeNull();
  });

  it("hides check-in and weight when the server's day could not be loaded", async () => {
    const group = await quickActions(fakeApi({ getTrainingLoad: jest.fn().mockRejectedValue(new Error("offline")) }));
    await screen.findByText("offline");
    expect(within(group).queryByRole("button", { name: "Check in" })).toBeNull();
    expect(within(group).queryByRole("button", { name: "Log weight" })).toBeNull();
  });

  it("puts check-in and weight after the fixed actions", async () => {
    const group = await quickActions(fakeApi());
    await within(group).findByRole("button", { name: "Log weight" });
    expect(within(group).getAllByRole("button").map((b) => b.props.accessibilityLabel)).toEqual([
      "Meal photo",
      "Search food",
      "Scan barcode",
      "Ask your coach",
      "Log a workout",
      "Check in",
      "Log weight",
    ]);
  });

  it("scrolls to the card and moves the screen reader to its heading", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    const group = await quickActions(fakeApi());
    await fireEvent.press(await within(group).findByRole("button", { name: "Log weight" }));
    await fireEvent.press(within(group).getByRole("button", { name: "Check in" }));
    expect(focus).toHaveBeenCalledTimes(2);
    expect(focus.mock.calls.map(([, event]) => event)).toEqual(["focus", "focus"]);
    expect(focus.mock.calls[0]![0]).not.toBe(focus.mock.calls[1]![0]); // the weight, then the check-in heading
    focus.mockRestore();
  });

  it("opens the barcode scanner on the Food tab", async () => {
    const group = await quickActions(fakeApi());
    await fireEvent.press(within(group).getByRole("button", { name: "Scan barcode" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Fake camera" })).toBeTruthy();
  });

  it("opens the food search with the keyboard", async () => {
    const group = await quickActions(fakeApi());
    await fireEvent.press(within(group).getByRole("button", { name: "Search food" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    expect((await screen.findByPlaceholderText("e.g. oat flakes")).props.autoFocus).toBe(true);
  });

  it("takes a meal photo with the camera and uploads it", async () => {
    const api = fakeApi();
    const group = await quickActions(api);
    pickPhoto.mockClear();
    await fireEvent.press(within(group).getByRole("button", { name: "Meal photo" }));
    expect(screen.getByRole("tab", { name: "Food", selected: true })).toBeTruthy();
    await screen.findByText("Meal photos");
    expect(pickPhoto).toHaveBeenCalledTimes(1);
    expect(pickPhoto).toHaveBeenCalledWith("camera");
    expect(api.uploadPhoto).toHaveBeenCalledWith("meal", expect.any(Blob), expect.any(String));
  });
});

describe("Today: today's training", () => {
  it("lists only today's workouts and this week's ramp check", async () => {
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValue({
        ...trainingLoad([TODAY]),
        ramp: { last_week_load: 1000, this_week_load: 1600, max_allowed_load: 1300, verdict: "too_steep" },
      }),
      listWorkouts: jest.fn().mockResolvedValue([
        workout({ id: "a", activity: "cycling", duration_min: 45.4, load: 180.2 }),
        workout({ id: "b", activity: "yoga", duration_min: 30, load: 0 }),
        workout({ id: "c", day: "2026-11-18" }),
      ]),
    });
    await render(<App {...appProps(api, true)} />);
    const list = await screen.findByLabelText("Workouts today");
    expect(within(list).getByText("Cycling · 45 min · load 180")).toBeTruthy();
    expect(within(list).getByText("Yoga · 30 min")).toBeTruthy();
    expect(within(list).queryByText(/Running/)).toBeNull();
    expect(screen.getByText(/rising faster than is safe \(up to 1,300\)/)).toBeTruthy();
    expect(api.getTrainingLoad).toHaveBeenCalledWith(7);
  });

  it("clears today's workouts when a refresh fails, instead of showing an old day", async () => {
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValueOnce(trainingLoad([TODAY])).mockRejectedValue(new Error("offline")),
      listWorkouts: jest.fn().mockResolvedValue([workout()]),
    });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByLabelText("Workouts today")).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
    await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    expect(await screen.findByText("offline")).toBeTruthy();
    expect(screen.queryByLabelText("Workouts today")).toBeNull();
  });

  it("shows an error when the training cannot be loaded", async () => {
    const api = fakeApi({ getTrainingLoad: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText("Server unavailable")).toBeTruthy();
  });
});

describe("Today: the app comes back the next day", () => {
  it("loads every card again, and the check-in starts without the day before's answers", async () => {
    const back = watchForeground();
    const mine = { sleep_quality: 4, soreness: 4, mood: 4 } as const;
    const next = { ...TODAY, day: "2026-11-20" };
    const api = fakeApi({
      getTrainingLoad: jest.fn().mockResolvedValueOnce(trainingLoad([TODAY])).mockResolvedValue(trainingLoad([next])),
      getTodayCheckin: jest.fn().mockResolvedValueOnce(checkin("2026-11-19", mine)).mockResolvedValue(null),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Change today's answers" })); // yesterday's answers, open
    expect(screen.getAllByRole("radio", { checked: true }).length).toBeGreaterThan(3);
    const weights = api.listWeights.mock.calls.length;
    await back();
    await waitFor(() => expect(screen.getAllByRole("radio", { checked: true })).toHaveLength(1)); // the language
    expect(api.listWeights).toHaveBeenCalledTimes(weights + 1);
  });

  describe("with the phone's clock", () => {
    const mine = { sleep_quality: 4, soreness: 4, mood: 4 } as const;
    const evening = new Date(2026, 10, 19, 23, 50);
    const morning = new Date(2026, 10, 20, 7, 30);
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it("shows neither yesterday's readiness nor its workouts when the morning's load fails", async () => {
      setPhoneDate(evening);
      const back = watchForeground();
      let answer: (load: unknown) => void = () => undefined;
      const api = fakeApi({
        getTodayCheckin: jest.fn().mockResolvedValueOnce(checkin("2026-11-19", mine)).mockRejectedValue(new Error("offline")),
        getTrainingLoad: jest
          .fn()
          .mockResolvedValueOnce(trainingLoad([TODAY]))
          .mockImplementation(() => new Promise((resolve) => (answer = resolve))),
        listWorkouts: jest.fn().mockResolvedValue([workout()]),
      });
      await render(<App {...appProps(api, true)} />);
      expect(await screen.findByText("Readiness 81/100")).toBeTruthy();
      expect(await screen.findByLabelText("Workouts today")).toBeTruthy();
      jest.setSystemTime(morning);
      await back();
      expect(screen.queryByText("Readiness 81/100")).toBeNull();
      expect(screen.queryByRole("button", { name: "Change today's answers" })).toBeNull();
      expect(screen.getByText("offline")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(screen.queryByLabelText("Workouts today")).toBeNull(); // not answered yet
      await act(async () => answer(trainingLoad([{ ...TODAY, day: "2026-11-20" }])));
      expect(screen.queryByLabelText("Workouts today")).toBeNull();
    });

    it("saves a check-in finished past midnight for the day it was begun, then asks for the new day", async () => {
      setPhoneDate(evening);
      const api = fakeApi({ getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([TODAY])) });
      await render(<App {...appProps(api, true)} />);
      await screen.findByRole("button", { name: "Save check-in" });
      await screen.findByText(/No workout today yet/); // the server's day is known
      const [first, ...others] = screen.getAllByRole("radio", { name: / 4 of 5/ });
      await fireEvent.press(first!);
      jest.setSystemTime(new Date(2026, 10, 20, 0, 5));
      for (const radio of others) await fireEvent.press(radio); // the first answer decides the day
      expect(screen.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Save check-in" }));
      await waitFor(() => expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining(mine)));
      expect(api.saveTodayCheckin).not.toHaveBeenCalled();
      await waitFor(() => expect(api.getTodayCheckin).toHaveBeenCalledTimes(2));
      expect(screen.queryByText("Readiness 81/100")).toBeNull(); // yesterday's
      expect(await screen.findByRole("button", { name: "Save check-in" })).toBeDisabled(); // a new, empty form
      expect(screen.queryByText(/^These answers are for/)).toBeNull();
    });

    const answerAll = async () => {
      for (const radio of screen.getAllByRole("radio", { name: / 4 of 5/ })) await fireEvent.press(radio);
    };
    const save = () => fireEvent.press(screen.getByRole("button", { name: "Save check-in" }));

    it("saves morning answers as today's on a screen left open overnight", async () => {
      setPhoneDate(evening);
      const api = fakeApi({ getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([TODAY])) });
      await render(<App {...appProps(api, true)} />);
      await screen.findByRole("button", { name: "Save check-in" });
      await screen.findByText(/No workout today yet/);
      jest.setSystemTime(morning); // never in the background: nothing has loaded again
      await answerAll();
      expect(screen.queryByText(/^These answers are for/)).toBeNull();
      await save();
      await waitFor(() => expect(api.saveTodayCheckin).toHaveBeenCalledTimes(1));
      expect(api.saveCheckin).not.toHaveBeenCalled();
    });

    it("goes by the server's day, not the phone's, for the day it was begun", async () => {
      setPhoneDate(evening);
      const ahead = trainingLoad([{ ...TODAY, day: "2026-11-20" }]); // the profile's time zone is ahead
      let answer: (load: unknown) => void = () => undefined;
      const api = fakeApi({
        getTrainingLoad: jest.fn(() => new Promise((resolve) => (answer = resolve))),
        deviceValues: jest.fn().mockRejectedValue(new Error("down")), // these name the server's day too
      });
      await render(<App {...appProps(api, true)} />);
      await screen.findByRole("button", { name: "Save check-in" });
      await act(async () => answer(ahead)); // known only once the form is there
      await screen.findByText(/No workout today yet/);
      await answerAll();
      jest.setSystemTime(new Date(2026, 10, 20, 0, 5));
      await save();
      await waitFor(() => expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-20", expect.objectContaining(mine)));
    });

    it("keeps a half-typed check-in over the night, with its day, then asks for the new one", async () => {
      setPhoneDate(evening);
      const back = watchForeground();
      const next = trainingLoad([{ ...TODAY, day: "2026-11-20" }]);
      const api = fakeApi({
        getTrainingLoad: jest.fn().mockResolvedValueOnce(trainingLoad([TODAY])).mockResolvedValue(next),
      });
      await render(<App {...appProps(api, true)} />);
      await screen.findByRole("button", { name: "Save check-in" });
      await screen.findByText(/No workout today yet/);
      const hours = () => screen.getByLabelText("Hours of sleep (optional)");
      await fireEvent.changeText(hours(), "7,5");
      jest.setSystemTime(morning);
      await back();
      expect(hours().props.value).toBe("7,5");
      expect(screen.getByText("These answers are for 19 Nov 2026, the day you began.")).toBeTruthy();
      await answerAll();
      await save();
      await waitFor(() =>
        expect(api.saveCheckin).toHaveBeenCalledWith("2026-11-19", expect.objectContaining({ sleep_hours: 7.5 })),
      );
      await waitFor(() => expect(hours().props.value).toBe("")); // today's form
      expect(screen.queryByText("Readiness 81/100")).toBeNull(); // that was yesterday's
    });

    /** A check-in begun in the evening and still open after midnight. */
    async function begunLastNight() {
      setPhoneDate(evening);
      jest.replaceProperty(Platform, "OS", "ios");
      const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
      const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
      const api = fakeApi({ getTrainingLoad: jest.fn().mockResolvedValue(trainingLoad([TODAY])) });
      await render(<App {...appProps(api, true)} />);
      await screen.findByRole("button", { name: "Save check-in" });
      await screen.findByText(/No workout today yet/);
      const [first] = screen.getAllByRole("radio", { name: / 4 of 5/ });
      await fireEvent.press(first!);
      expect(screen.queryByRole("button", { name: "Start today's instead" })).toBeNull(); // it is today's
      jest.setSystemTime(morning);
      await fireEvent.press(screen.getAllByRole("radio", { name: / 4 of 5/ })[1]!);
      return { api, announce, focus };
    }

    it("puts a check-in begun last night aside for today's", async () => {
      const { api, focus } = await begunLastNight();
      await fireEvent.press(screen.getByRole("button", { name: "Start today's instead" }));
      expect(await screen.findByRole("button", { name: "Save check-in" })).toBeDisabled(); // new and empty
      expect(screen.queryByText(/^These answers are for/)).toBeNull();
      expect(focus).toHaveBeenCalledTimes(1); // the card's heading: the button is gone
      expect(api.saveCheckin).not.toHaveBeenCalled();
      await answerAll();
      await save();
      await waitFor(() => expect(api.saveTodayCheckin).toHaveBeenCalledTimes(1));
      expect(api.saveCheckin).not.toHaveBeenCalled();
    });

    it("names the day of a check-in saved late, on the screen and announced", async () => {
      const { announce } = await begunLastNight();
      await answerAll();
      await save();
      const text = "Check-in for 19 Nov 2026 saved: readiness 81 of 100 on that day.";
      expect(await screen.findByText(text)).toBeTruthy();
      expect(announce).toHaveBeenLastCalledWith(text);
      expect(await screen.findByRole("button", { name: "Save check-in" })).toBeDisabled(); // today's
      await answerAll();
      await save();
      await waitFor(() => expect(announce).toHaveBeenLastCalledWith("Readiness 81 of 100. Good to train as planned."));
      expect(screen.queryByText(text)).toBeNull();
    });

    it("loads today's instead of changing yesterday's answers on a screen left open overnight", async () => {
      setPhoneDate(evening);
      const api = fakeApi({
        getTodayCheckin: jest.fn().mockResolvedValueOnce(checkin("2026-11-19", mine)).mockResolvedValue(null),
      });
      await render(<App {...appProps(api, true)} />);
      const change = await screen.findByRole("button", { name: "Change today's answers" });
      jest.setSystemTime(morning);
      await fireEvent.press(change);
      expect(await screen.findByRole("button", { name: "Save check-in" })).toBeDisabled(); // empty: a new day
      await answerAll();
      await save();
      await waitFor(() => expect(api.saveTodayCheckin).toHaveBeenCalledTimes(1));
      expect(api.saveCheckin).not.toHaveBeenCalled();
    });
  });
});

describe("Today: a safe start", () => {
  const week = {
    week_start: "2026-11-16",
    today: "2026-11-19",
    goal: "general_fitness" as const,
    phase: "base" as const,
    target_load: 300,
    max_allowed_load: 315,
    ramp_verdict: "ok" as const,
    adapted_for_readiness: null,
    pain_reported: false,
    today_session: { day: "2026-11-19", kind: "easy" as const, duration_min: 30, target_rpe: 4, estimated_load: 120 },
    sessions: [],
  };

  it("says under the plan why it is easy and what to spare", async () => {
    const safe = { ...week, safe_start: true, spare_areas: ["knee" as const, "back" as const] };
    await render(<App {...appProps(fakeApi({ getPlannedWeek: jest.fn().mockResolvedValue(safe) }), true)} />);
    expect(await screen.findByText(/^Safe start because of your health check.*Go easy on: knee, back\.$/)).toBeTruthy();
  });

  it("says nothing without one, also with an older server", async () => {
    await render(<App {...appProps(fakeApi({ getPlannedWeek: jest.fn().mockResolvedValue(week) }), true)} />);
    await screen.findByText(/^Easy session/);
    expect(screen.queryByText(/^Safe start/)).toBeNull();
  });
});
