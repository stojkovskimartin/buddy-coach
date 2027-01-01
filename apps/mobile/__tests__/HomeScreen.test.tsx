import { ApiError } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { getLocales } from "expo-localization";
import { Alert } from "react-native";

import App from "../App";
import { saveAndShareFile } from "../src/lib/exportFile";
import { appProps, fakeApi, goal, profile } from "../test/fakeApi";

function isoInDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

describe("HomeScreen", () => {
  it("shows the main goal with a countdown and the other goals", async () => {
    const api = fakeApi({
      listGoals: jest.fn().mockResolvedValue([
        goal({ target_date: isoInDays(10) }),
        goal({ id: "g2", title: "Lose 3 kg", goal_type: "lose_weight", target_weight_kg: 76, priority: "secondary" }),
      ]),
    });
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByText("Zurich Marathon")).toBeTruthy();
    expect(screen.getByText("Endurance event")).toBeTruthy();
    expect(screen.getByText("10 days to go")).toBeTruthy();
    expect(screen.getByText("Lose 3 kg")).toBeTruthy();
    expect(api.listGoals).toHaveBeenCalledWith("active");
  });

  it.each([
    [1, "Tomorrow"],
    [0, "Today is the day"],
    [-3, "Date passed"],
  ])("shows %i days as %s", async (days, text) => {
    const api = fakeApi({ listGoals: jest.fn().mockResolvedValue([goal({ target_date: isoInDays(days) })]) });
    await render(<App {...appProps(api, true)} />);
    await screen.findByText("Zurich Marathon");
    expect(screen.getByText(text, { exact: true })).toBeTruthy();
  });

  it("shows an error when loading fails", async () => {
    const api = fakeApi({ listGoals: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");
  });

  it("logs out and clears the tokens even when the server cannot be reached", async () => {
    const api = fakeApi({ logout: jest.fn().mockRejectedValue(new Error("offline")) });
    const props = appProps(api, true);
    await props.tokens.set({ access_token: "a", refresh_token: "r" } as never);
    await render(<App {...props} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Log out" }));

    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    expect(api.logout).toHaveBeenCalled();
    expect(await props.tokens.get()).toBeNull();
  });

  it("opens the coach from the Today screen", async () => {
    await render(<App {...appProps(fakeApi(), true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Ask your coach" }));
    expect(screen.getByRole("tab", { name: "Coach", selected: true })).toBeTruthy();
  });
});

it("reloads the goals when the Today tab is opened again", async () => {
  const api = fakeApi();
  await render(<App {...appProps(api, true)} />);
  await screen.findByRole("button", { name: "Ask your coach" });
  await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
  await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
  await screen.findByRole("button", { name: "Ask your coach" });
  expect(api.listGoals).toHaveBeenCalledTimes(2);
});


describe("Goals on the phone", () => {
  afterEach(async () => {
    jest.restoreAllMocks();
    await AsyncStorage.clear();
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
  });

  it("creates a race goal: the fields follow the type and a wrong date is explained", async () => {
    const api = fakeApi();
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "New goal" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Endurance event" }));
    await fireEvent.changeText(screen.getByLabelText("Title"), " Zurich Marathon ");
    await fireEvent.press(screen.getByRole("radio", { name: "Cycling" }));
    await fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "42,2");
    expect(screen.queryByLabelText(/Target weight/)).toBeNull();
    expect(screen.getByRole("switch", { name: "Make this my main goal", checked: true })).toBeTruthy();

    // The limit as it can be typed back: "10,000" would be read as 10.
    await fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "99999");
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/enter 0\.1 to 10000\./);
    await fireEvent.changeText(screen.getByLabelText("Distance (km) – optional"), "42,2");

    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Target date: enter a date from .* \(YYYY-MM-DD\)/);
    await fireEvent.changeText(screen.getByLabelText("Target date"), "2020-01-01");
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/Target date/);
    expect(api.createGoal).not.toHaveBeenCalled();

    const day = isoInDays(60);
    await fireEvent.changeText(screen.getByLabelText("Target date"), day);
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));

    expect(api.createGoal).toHaveBeenCalledWith({
      goal_type: "endurance_event",
      title: "Zurich Marathon",
      priority: "primary",
      sport: "cycling",
      event_distance_km: 42.2,
      target_date: day,
    });
    expect(await screen.findByRole("button", { name: "New goal" })).toBeTruthy(); // form closed
    expect(api.listGoals).toHaveBeenCalledTimes(2);
    expect(api.getTodayTargets).toHaveBeenCalledTimes(2); // a goal moves the targets
  });

  it("adds a weight goal next to the main goal as a secondary goal", async () => {
    const api = fakeApi({ listGoals: jest.fn().mockResolvedValue([goal()]) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "New goal" }));
    expect(screen.getByRole("switch", { name: "Make this my main goal", checked: false })).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Lose weight" }));
    await fireEvent.changeText(screen.getByLabelText("Title"), "Lose 3 kg");
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Target weight (kg): enter 30 to 300.");

    await fireEvent.changeText(screen.getByLabelText("Target weight (kg)"), "76.5");
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));
    expect(api.createGoal).toHaveBeenCalledWith({
      goal_type: "lose_weight",
      title: "Lose 3 kg",
      priority: "secondary",
      target_weight_kg: 76.5,
    });
  });

  it.each([
    ["Lose weight", "80", "For losing weight, the target must be below your current weight."],
    ["Gain weight", "79.5", "For gaining weight, the target must be above your current weight."],
  ])("checks a %s target of %s kg against the current weight", async (type, kg, problem) => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile({ weight_kg: 79.5 })) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "New goal" }));
    await fireEvent.press(screen.getByRole("radio", { name: type }));
    await fireEvent.changeText(screen.getByLabelText("Title"), type);
    await fireEvent.changeText(screen.getByLabelText("Target weight (kg)"), kg);
    await fireEvent.press(screen.getByRole("button", { name: "Add goal" }));

    expect(screen.getByRole("alert")).toHaveTextContent(problem);
    expect(api.createGoal).not.toHaveBeenCalled();
  });

  it("explains the weight direction in Macedonian", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile({ weight_kg: 79.5 })) });
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Нова цел" }));
    await fireEvent.press(screen.getByRole("radio", { name: "Зголемување на тежината" }));
    await fireEvent.changeText(screen.getByLabelText("Наслов"), "Маса");
    await fireEvent.changeText(screen.getByLabelText("Целна тежина (кг)"), "70");
    await fireEvent.press(screen.getByRole("button", { name: "Додади цел" }));
    expect(screen.getByRole("alert")).toHaveTextContent("За зголемување, целната тежина мора да е над сегашната.");
  });

  it("marks a goal achieved after confirming", async () => {
    const api = fakeApi({ listGoals: jest.fn().mockResolvedValueOnce([goal()]).mockResolvedValue([]) });
    const alert = jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Mark Zurich Marathon as achieved" }));

    expect(alert).toHaveBeenCalledWith(
      "Mark Zurich Marathon as achieved?",
      "It will no longer be shown as an active goal.",
      expect.any(Array),
    );
    expect(api.updateGoalStatus).toHaveBeenCalledWith("g1", "achieved");
    expect(await screen.findByText(/No active goal yet/)).toBeTruthy();
  });

  it("does not abandon a goal when the user cancels", async () => {
    const api = fakeApi({ listGoals: jest.fn().mockResolvedValue([goal()]) });
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[0]?.onPress?.());
    await render(<App {...appProps(api, true)} />);

    await fireEvent.press(await screen.findByRole("button", { name: "Abandon Zurich Marathon" }));

    expect(Alert.alert).toHaveBeenCalledWith("Abandon Zurich Marathon?", expect.any(String), expect.any(Array));
    expect(api.updateGoalStatus).not.toHaveBeenCalled();
  });

  it("labels the goal form and actions in Macedonian with the web's words", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({ listGoals: jest.fn().mockResolvedValue([goal()]) });
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByRole("button", { name: "Означи ја „Zurich Marathon“ како постигната" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Напушти ја целта „Zurich Marathon“" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Нова цел" }));
    expect(screen.getByRole("header", { name: "Нова цел" })).toBeTruthy();
    expect(screen.getByText("Вид")).toBeTruthy();
    await fireEvent.press(screen.getByRole("radio", { name: "Планински спорт" }));
    expect(screen.getByRole("radio", { name: "Планинарење", checked: true })).toBeTruthy();
    expect(screen.getByLabelText("Наслов")).toBeTruthy();
    expect(screen.getByLabelText("Целен датум – по желба")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Направи ја оваа цел главна" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Додади цел" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Внеси наслов.");
  });

  it("shows today's planned session card when available and hides it when null", async () => {
    const api = fakeApi({
      getPlannedWeek: jest.fn().mockResolvedValue({
        week_start: "2026-11-16",
        today: "2026-11-19",
        goal: "endurance_event",
        phase: "build",
        target_load: 420,
        max_allowed_load: 450,
        ramp_verdict: "ok",
        adapted_for_readiness: "amber",
        pain_reported: false,
        today_session: { day: "2026-11-19", kind: "easy", duration_min: 40, target_rpe: 4, estimated_load: 160 },
        sessions: [],
      }),
    });
    await render(<App {...appProps(api, true)} />);
    expect(await screen.findByText("Today's planned session")).toBeTruthy();
    expect(screen.getByText("Easy session · 40 min · effort 4/10")).toBeTruthy();
    expect(screen.getByText("Build · week load 420 · eased due to amber readiness")).toBeTruthy();

    await screen.unmount();
    await render(<App {...appProps(fakeApi(), true)} />);
    await screen.findByRole("header", { name: "Today" });
    expect(screen.queryByText("Today's planned session")).toBeNull();
  });

  it("logs a planned session via Done as planned confirm without pre-filling RPE", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-11-19T12:00:00Z"));
    try {
      const logWorkout = jest.fn().mockResolvedValue({});
      const api = fakeApi({
        getPlannedWeek: jest.fn().mockResolvedValue({
          week_start: "2026-11-16",
          today: "2026-11-19",
          goal: "general_fitness",
          phase: "base",
          target_load: 250,
          max_allowed_load: 300,
          ramp_verdict: "ok",
          adapted_for_readiness: "green",
          pain_reported: false,
          today_session: { day: "2026-11-19", kind: "strength", duration_min: 45, target_rpe: 6, estimated_load: 270 },
          sessions: [],
        }),
        listWorkouts: jest.fn().mockResolvedValue([]),
        logWorkout,
      });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("button", { name: "Done as planned" }));
      expect(screen.getByText(/Planned RPE: 6/)).toBeTruthy();
      await fireEvent.press(screen.getByRole("button", { name: "Save workout" }));
      expect(logWorkout).toHaveBeenCalledTimes(1);
      const payload = logWorkout.mock.calls[0][0];
      expect(payload.activity).toBe("strength");
      expect(payload.duration_min).toBe(45);
      expect(payload.rpe).toBeUndefined();
      expect(payload.started_at).toMatch(/^2026-11-19T11:15:0\d\.\d{3}Z$/); // 45 min before the click
    } finally {
      jest.useRealTimers();
    }
  });

  it("renders the concise morning brief strip from loaded Today data", async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-11-19T08:00:00Z"));
    try {
      const api = fakeApi({
        getPlannedWeek: jest.fn().mockResolvedValue({
          week_start: "2026-11-16",
          today: "2026-11-19",
          goal: "general_fitness",
          phase: "base",
          target_load: 250,
          max_allowed_load: 300,
          ramp_verdict: "ok",
          adapted_for_readiness: "green",
          pain_reported: false,
          today_session: { day: "2026-11-19", kind: "easy", duration_min: 35, target_rpe: 4, estimated_load: 140 },
          sessions: [],
        }),
      });
      await render(<App {...appProps(api, true)} />);
      expect(await screen.findByText(/Morning brief:.*Easy session \(35 min\)/)).toBeTruthy();
      expect(api.getMealDay).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("Planned workout files on the phone", () => {
  const share = saveAndShareFile as jest.MockedFunction<typeof saveAndShareFile>;
  const EASY = { day: "2026-11-19", kind: "easy", duration_min: 45, target_rpe: 4, estimated_load: 180 };
  const REST = { day: "2026-11-19", kind: "rest", duration_min: 0, target_rpe: null, estimated_load: 0 };
  const calendar = { name: "Week as calendar (.ics)" };
  const workout = { name: "Today as cycling workout (.zwo)" };
  const planned = (today: object, sessions: object[], more: object = {}) =>
    fakeApi({
      getPlannedWeek: jest.fn().mockResolvedValue({
        week_start: "2026-11-16",
        today: "2026-11-19",
        goal: "general_fitness",
        phase: "base",
        target_load: 250,
        max_allowed_load: 300,
        ramp_verdict: "ok",
        adapted_for_readiness: null,
        pain_reported: false,
        today_session: today,
        sessions,
      }),
      ...more,
    });

  beforeEach(() => share.mockReset().mockResolvedValue(true));

  it("hands the week and today's session to the share menu", async () => {
    const api = planned(EASY, [EASY]);
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByText("Download the plan")).toBeTruthy(); // text, so it is read aloud
    await fireEvent.press(await screen.findByRole("button", calendar));
    expect(share).toHaveBeenLastCalledWith(expect.any(Blob), "buddy-coach-week-2026-11-16.ics");
    await fireEvent.press(screen.getByRole("button", workout));
    expect(api.exportPlannedWorkout).toHaveBeenCalledWith("2026-11-19");
    expect(share).toHaveBeenLastCalledWith(expect.any(Blob), "buddy-coach-2026-11-19-easy.zwo");
  });

  it("offers no workout file on a rest day", async () => {
    await render(<App {...appProps(planned(REST, [REST, EASY]), true)} />);
    expect(await screen.findByRole("button", calendar)).toBeTruthy();
    expect(screen.queryByRole("button", workout)).toBeNull();
  });

  it("says when the server refuses or the phone cannot share", async () => {
    const refused = jest.fn().mockRejectedValue(new ApiError(404, "not_found", "Outside this week."));
    await render(<App {...appProps(planned(EASY, [EASY], { exportPlannedWorkout: refused }), true)} />);
    await fireEvent.press(await screen.findByRole("button", workout));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(share).not.toHaveBeenCalled();

    share.mockRejectedValue(new Error("no share menu"));
    await fireEvent.press(screen.getByRole("button", calendar));
    expect(await screen.findByText(/could not be shared from this phone/)).toBeTruthy();
  });
});
