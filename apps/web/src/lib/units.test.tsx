import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { applyUnits, savedUnits, UNITS_KEY } from "./units";
import { UnitsSwitcher } from "./UnitsSwitcher";

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("units preference", () => {
  it("defaults to metric and persists imperial in localStorage", () => {
    expect(savedUnits()).toBe("metric");
    applyUnits("imperial");
    expect(window.localStorage.getItem(UNITS_KEY)).toBe("imperial");
    expect(savedUnits()).toBe("imperial");
    window.localStorage.setItem(UNITS_KEY, "furlongs");
    expect(savedUnits()).toBe("metric");
    applyUnits("metric");
    expect(window.localStorage.getItem(UNITS_KEY)).toBeNull();
  });

  it("falls back to metric when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(savedUnits()).toBe("metric");
    expect(() => applyUnits("imperial")).not.toThrow();
  });

  it("switches between metric and imperial via radio buttons", async () => {
    render(
      <I18nProvider>
        <UnitsSwitcher />
      </I18nProvider>,
    );
    const metric = screen.getByRole("radio", { name: "Metric (kg, km)" });
    const imperial = screen.getByRole("radio", { name: "Imperial (lb, mi)" });
    expect(metric).toBeChecked();
    await userEvent.click(imperial);
    expect(imperial).toBeChecked();
    expect(window.localStorage.getItem(UNITS_KEY)).toBe("imperial");
  });
});
