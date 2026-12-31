// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { SessionProvider, type CoachApi } from "../lib/session";
import { applyUnits } from "../lib/units";
import { RacesPage } from "./RacesPage";

function makeApi(overrides: Partial<CoachApi> = {}): CoachApi {
  return {
    listGoals: vi.fn(async () => []),
    createGoal: vi.fn(async (body) => ({
      id: "g-race",
      status: "active",
      ...body,
    })),
    ...overrides,
  } as unknown as CoachApi;
}

describe("RacesPage", () => {
  afterEach(() => {
    cleanup();
    applyUnits("metric");
  });

  it("filters races, renders safe external links, and prefills trail races as endurance_event with metric km even under imperial units", async () => {
    applyUnits("imperial");
    const createGoal = vi.fn(async (body) => ({ id: "g-1", status: "active", ...body }));
    const api = makeApi({ createGoal });
    const user = userEvent.setup();

    render(
      <I18nProvider locale="en">
        <SessionProvider api={api} initiallyLoggedIn>
          <RacesPage />
        </SessionProvider>
      </I18nProvider>,
    );

    expect(screen.getByText(/Independent catalogue/i)).toBeTruthy();

    await user.type(screen.getByLabelText("Search races"), "UTMB");
    expect(screen.getByText("UTMB Mont-Blanc")).toBeTruthy();
    expect(screen.queryByText("BMW Berlin Marathon")).toBeNull();
    // Display uses imperial units (171 / 1.609344 = 106.25 mi)
    expect(screen.getByText(/106\.25 mi/)).toBeTruthy();

    const link = screen.getByRole("link", { name: "Official site" });
    expect(link.getAttribute("href")).toBe("https://montblanc.utmb.world");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");

    await user.click(screen.getByRole("button", { name: "Set as goal" }));
    expect(screen.getByDisplayValue("UTMB Mont-Blanc")).toBeTruthy();
    // GoalForm MUST stay canonical metric km (171), NOT 106.26
    expect(screen.getByDisplayValue("171")).toBeTruthy();

    // Only the month is known: the date stays empty, required, and says so.
    const date = screen.getByLabelText<HTMLInputElement>(/Target date/);
    expect(date.value).toBe("");
    expect(date).toBeRequired();
    expect(date).toHaveAccessibleDescription(/August/);
    await user.click(screen.getByRole("button", { name: "Add goal" }));
    expect(createGoal).not.toHaveBeenCalled();

    const year = new Date().getFullYear() + 1;
    fireEvent.change(date, { target: { value: `${year}-08-25` } });
    await user.click(screen.getByRole("button", { name: "Add goal" }));
    await waitFor(() => expect(createGoal).toHaveBeenCalledTimes(1));
    expect(createGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        goal_type: "endurance_event",
        sport: "running",
        title: "UTMB Mont-Blanc",
        event_distance_km: 171,
        target_date: `${year}-08-25`,
        priority: "primary",
      }),
    );
  });

  it("names places in the language of the page and finds them by it", async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider locale="de">
        <SessionProvider api={makeApi()} initiallyLoggedIn>
          <RacesPage />
        </SessionProvider>
      </I18nProvider>,
    );
    await user.type(screen.getByLabelText("Rennen suchen"), "Südafrika");
    expect(screen.getAllByText(/Kapstadt, Südafrika/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Cape Town, |Deutschland/)).toBeNull();
  });
});
