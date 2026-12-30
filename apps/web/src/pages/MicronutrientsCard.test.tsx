import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { SessionProvider, type CoachApi } from "../lib/session";
import { MicronutrientsCard } from "./MicronutrientsCard";

describe("MicronutrientsCard", () => {
  it("stays collapsed without fetching, then lazy-loads and shows inline supplement-only limit", async () => {
    const getMicronutrients = vi.fn(async () => ({
      sex: "female" as const,
      items: [
        { nutrient: "iron" as const, daily_reference: 16, unit: "mg", upper_limit: null, upper_limit_scope: null },
        {
          nutrient: "magnesium" as const,
          daily_reference: 300,
          unit: "mg",
          upper_limit: 250,
          upper_limit_scope: "supplements_only" as const,
        },
      ],
    }));
    const api = { getMicronutrients } as unknown as CoachApi;
    render(
      <SessionProvider api={api} initiallyLoggedIn>
        <I18nProvider>
          <MicronutrientsCard />
        </I18nProvider>
      </SessionProvider>,
    );

    const summary = screen.getByText("Vitamins & minerals reference (D-A-CH)");
    expect(getMicronutrients).not.toHaveBeenCalled();

    await userEvent.click(summary);
    await waitFor(() => expect(getMicronutrients).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/300 mg · Upper limit: 250 mg \(supplements only\)/)).toBeInTheDocument();
    expect(screen.getByText(/Reference: 16 mg$/)).toBeInTheDocument();
    expect(screen.getByText(/adults \(19–65\)/)).toBeInTheDocument();

    // Closing and re-opening reuses the cached response.
    await userEvent.click(summary);
    await userEvent.click(summary);
    expect(getMicronutrients).toHaveBeenCalledTimes(1);
  });
});
