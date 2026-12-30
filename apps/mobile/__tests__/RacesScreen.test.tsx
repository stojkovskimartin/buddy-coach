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
    // Displayed in miles (110 / 1.609344 = 68.35 mi)
    expect(view.getByText(/68\.35 mi/)).toBeTruthy();

    await fireEvent.press(view.getByText("Official site"));
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://ohridultratrail.com"));

    await fireEvent.press(view.getByText("Set as goal"));
    // GoalForm MUST stay canonical metric km (110), NOT 68.35
    expect(view.getByDisplayValue("110")).toBeTruthy();

    await fireEvent.press(view.getByText("Add goal"));
    await waitFor(() => expect(createGoal).toHaveBeenCalledTimes(1));
    expect(createGoal).toHaveBeenCalledWith(
      expect.objectContaining({
        goal_type: "endurance_event",
        sport: "running",
        title: "Ohrid Ultra-Trail",
        event_distance_km: 110,
        priority: "primary",
      }),
    );
    expect(onGoalCreated).toHaveBeenCalledTimes(1);
  });
});
