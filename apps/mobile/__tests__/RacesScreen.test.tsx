import { fireEvent, render, waitFor } from "@testing-library/react-native";
import { Linking } from "react-native";

import { I18nProvider } from "../src/i18n";
import { SessionProvider } from "../src/lib/session";
import { RacesScreen } from "../src/screens/RacesScreen";
import { setUnits } from "../src/units";
import { appProps, fakeApi } from "../test/fakeApi";

describe("RacesScreen", () => {
  afterEach(() => {
    setUnits("metric");
    jest.restoreAllMocks();
  });

  it("filters races, checks https links, and submits trail races with canonical metric km under imperial units", async () => {
    setUnits("imperial");
    const openUrl = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const createGoal = jest.fn(async (body) => ({
      id: "g-race",
      status: "active" as const,
      ...body,
    }));
    const onGoalCreated = jest.fn();
    const api = fakeApi({ createGoal });

    const view = await render(
      <I18nProvider>
        <SessionProvider {...appProps(api, true)}>
          <RacesScreen hasPrimary={false} onClose={jest.fn()} onGoalCreated={onGoalCreated} />
        </SessionProvider>
      </I18nProvider>,
    );

    expect(view.getByText(/Independent catalogue/i)).toBeTruthy();

    await fireEvent.changeText(view.getByLabelText("Search races"), "Ohrid");
    expect(view.getByText("Ohrid Ultra-Trail")).toBeTruthy();
    await waitFor(() => expect(view.queryByText("BMW Berlin Marathon")).toBeNull());
    // Displayed in miles (105 / 1.609344 = 65.24 mi)
    expect(view.getByText(/65\.24 mi/)).toBeTruthy();

    await fireEvent.press(view.getByText("Official site"));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://ohridultratrail.com"));

    await fireEvent.press(view.getByText("Set as goal"));
    // GoalForm MUST stay canonical metric km (105), NOT 65.24
    expect(view.getByDisplayValue("105")).toBeTruthy();

    // Only the month is known: the date is the athlete's to enter.
    expect(view.getByText(/Usually in May/)).toBeTruthy();
    expect(view.getByLabelText("Target date").props.value).toBe("");
    await fireEvent.press(view.getByText("Add goal"));
    expect(createGoal).not.toHaveBeenCalled();

    const year = new Date().getFullYear() + 1;
    await fireEvent.changeText(view.getByLabelText("Target date"), `${year}-05-21`);
    await fireEvent.press(view.getByText("Add goal"));
    await waitFor(() => expect(createGoal).toHaveBeenCalledTimes(1));
    expect(createGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        goal_type: "endurance_event",
        sport: "running",
        title: "Ohrid Ultra-Trail",
        event_distance_km: 105,
        target_date: `${year}-05-21`,
        priority: "primary",
      }),
    );
    expect(onGoalCreated).toHaveBeenCalledTimes(1);
  });
});
