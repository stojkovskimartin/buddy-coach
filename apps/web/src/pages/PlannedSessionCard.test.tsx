import { ApiError, type PlannedWeek } from "@buddy/api-client";
import { setAthleteZone } from "@buddy/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { saveFile } from "../lib/saveFile";
import { SessionProvider, type CoachApi } from "../lib/session";
import { PlannedSessionCard } from "./TodayCards";

vi.mock("../lib/saveFile", () => ({ saveFile: vi.fn() }));

const WEEK: PlannedWeek = {
  week_start: "2026-11-16",
  today: "2026-11-19",
  goal: "endurance_event",
  phase: "build",
  target_load: 300,
  max_allowed_load: 350,
  ramp_verdict: "ok",
  adapted_for_readiness: "green",
  pain_reported: false,
  today_session: {
    day: "2026-11-19",
    kind: "easy",
    duration_min: 45,
    target_rpe: 4,
    estimated_load: 180,
  },
  sessions: [],
};

function renderCard(
  week: PlannedWeek,
  props: { hasWorkoutToday?: boolean | null; primarySport?: string | null; onLogged?: () => void } = {},
) {
  const logWorkout = vi.fn(async () => ({}) as never);
  const exportPlannedWeek = vi.fn(async () => new Blob(["BEGIN:VCALENDAR"]));
  const exportPlannedWorkout = vi.fn(async () => new Blob(["<workout_file/>"]));
  const api = {
    getPlannedWeek: vi.fn(async () => week),
    logWorkout,
    exportPlannedWeek,
    exportPlannedWorkout,
  } as unknown as CoachApi;
  const view = render(
    <SessionProvider api={api} initiallyLoggedIn>
      <I18nProvider>
        <MemoryRouter>
          <PlannedSessionCard version={0} {...props} />
        </MemoryRouter>
      </I18nProvider>
    </SessionProvider>,
  );
  return { logWorkout, exportPlannedWeek, exportPlannedWorkout, unmount: view.unmount };
}

afterEach(() => {
  vi.useRealTimers();
  setAthleteZone(null);
  vi.mocked(saveFile).mockClear();
});

describe("PlannedSessionCard quick log", () => {
  it("hides Done as planned when workout state is unknown or a rest day", async () => {
    const first = renderCard(WEEK, { hasWorkoutToday: null });
    expect(await screen.findByText(/Easy session · 45 min/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Done as planned" })).not.toBeInTheDocument();
    first.unmount();

    renderCard({ ...WEEK, today_session: { ...WEEK.today_session, kind: "rest", duration_min: 0, target_rpe: null, estimated_load: 0 } }, { hasWorkoutToday: false });
    await waitFor(() => expect(screen.getByText(/Rest day/)).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Done as planned" })).not.toBeInTheDocument();
  });

  it("opens prefilled confirm without guessing running or RPE, then logs ISO UTC instant", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-11-19T09:30:00Z"));
    setAthleteZone("Europe/Zurich");
    const onLogged = vi.fn();
    const { logWorkout } = renderCard(WEEK, { hasWorkoutToday: false, primarySport: "triathlon", onLogged });

    await userEvent.click(await screen.findByRole("button", { name: "Done as planned" }));
    const activitySelect = screen.getByLabelText("Activity") as HTMLSelectElement;
    expect(activitySelect.value).toBe("");
    await userEvent.click(screen.getByRole("button", { name: "Save workout" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an activity first.");
    expect(logWorkout).not.toHaveBeenCalled();

    await userEvent.selectOptions(activitySelect, "cycling");
    await userEvent.click(screen.getByRole("button", { name: "Save workout" }));

    await waitFor(() => expect(logWorkout).toHaveBeenCalledTimes(1));
    expect(logWorkout).toHaveBeenCalledWith({
      activity: "cycling",
      started_at: expect.stringMatching(/^2026-11-19T08:45:0\d\.\d{3}Z$/), // 45 min before the click
      duration_min: 45,
    });
    expect(onLogged).toHaveBeenCalledTimes(1);
  });
});

describe("PlannedSessionCard downloads", () => {
  const TRAINING = { ...WEEK, sessions: [WEEK.today_session] };
  const REST = { ...WEEK.today_session, kind: "rest" as const, duration_min: 0, target_rpe: null, estimated_load: 0 };
  const calendar = { name: "Week as calendar (.ics)" };
  const workout = { name: "Today as cycling workout (.zwo)" };

  it("saves the week and today's session under the server's names", async () => {
    const { exportPlannedWorkout } = renderCard(TRAINING);
    expect(await screen.findByRole("group", { name: "Download the plan" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", calendar));
    expect(saveFile).toHaveBeenLastCalledWith(expect.any(Blob), "buddy-coach-week-2026-11-16.ics");
    await userEvent.click(screen.getByRole("button", workout));
    expect(exportPlannedWorkout).toHaveBeenCalledWith("2026-11-19");
    expect(saveFile).toHaveBeenLastCalledWith(expect.any(Blob), "buddy-coach-2026-11-19-easy.zwo");
  });

  it("offers the calendar but no cycling file for strength", async () => {
    const strength = { ...WEEK.today_session, kind: "strength" as const };
    renderCard({ ...WEEK, today_session: strength, sessions: [strength] });
    expect(await screen.findByRole("button", calendar)).toBeEnabled();
    expect(screen.queryByRole("button", workout)).not.toBeInTheDocument();
  });

  it("offers no workout file on a rest day, and nothing in a week without training", async () => {
    const first = renderCard({ ...WEEK, today_session: REST, sessions: [REST, WEEK.today_session] });
    expect(await screen.findByRole("button", calendar)).toBeEnabled();
    expect(screen.queryByRole("button", workout)).not.toBeInTheDocument();
    first.unmount();

    renderCard({ ...WEEK, today_session: REST, sessions: [REST] });
    expect(await screen.findByText(/Rest day/)).toBeInTheDocument();
    expect(screen.queryByRole("button", calendar)).not.toBeInTheDocument();
  });

  it("saves nothing when the download ends after a logout", async () => {
    const { exportPlannedWeek, unmount } = renderCard(TRAINING);
    let finish: (file: Blob) => void = () => undefined;
    exportPlannedWeek.mockReturnValue(new Promise<Blob>((resolve) => (finish = resolve)));
    await userEvent.click(await screen.findByRole("button", calendar));

    unmount();
    finish(new Blob(["BEGIN:VCALENDAR"]));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(saveFile).not.toHaveBeenCalled();
  });

  it("says why a download was refused and saves nothing", async () => {
    const { exportPlannedWorkout } = renderCard(TRAINING);
    exportPlannedWorkout.mockRejectedValue(new ApiError(422, "validation_failed", "Rest days have no workout to export."));

    await userEvent.click(await screen.findByRole("button", workout));

    expect(await screen.findByRole("alert")).toHaveTextContent("Rest days have no workout to export.");
    expect(saveFile).not.toHaveBeenCalled();
    expect(screen.getByRole("button", workout)).toBeEnabled();
  });
});

describe("PlannedSessionCard during a safe start", () => {
  it("says why the plan is easy, what to spare and where to change it", async () => {
    renderCard({ ...WEEK, safe_start: true, spare_areas: ["knee", "back"] });
    expect(await screen.findByText(/^Safe start because of your health check/)).toHaveTextContent(/Go easy on: knee, back\./);
    expect(screen.getByRole("link", { name: "Open the health check" })).toHaveAttribute("href", "/onboarding");
  });

  it("says nothing otherwise", async () => {
    renderCard({ ...WEEK, safe_start: false, spare_areas: [] });
    await screen.findByText(/Easy session/);
    expect(screen.queryByText(/Safe start/)).not.toBeInTheDocument();
  });
});
