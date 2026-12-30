import type { PlannedWeek } from "@buddy/api-client";
import { setAthleteZone } from "@buddy/shared";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { SessionProvider, type CoachApi } from "../lib/session";
import { PlannedSessionCard } from "./TodayCards";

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
  const api = {
    getPlannedWeek: vi.fn(async () => week),
    logWorkout,
  } as unknown as CoachApi;
  const view = render(
    <SessionProvider api={api} initiallyLoggedIn>
      <I18nProvider>
        <PlannedSessionCard version={0} {...props} />
      </I18nProvider>
    </SessionProvider>,
  );
  return { logWorkout, unmount: view.unmount };
}

afterEach(() => {
  vi.useRealTimers();
  setAthleteZone(null);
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
      started_at: expect.stringMatching(/^2026-11-19T09:30:00\.\d{3}Z$/),
      duration_min: 45,
    });
    expect(onLogged).toHaveBeenCalledTimes(1);
  });
});
