import type { MealDay } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import { CalendarModal } from "../src/components/CalendarModal";
import { I18nProvider } from "../src/i18n";
import { appProps, fakeApi } from "../test/fakeApi";

const TODAY = "2026-11-19";
const ZERO = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };

afterEach(async () => {
  await AsyncStorage.clear();
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

async function showModal(
  props: Partial<Parameters<typeof CalendarModal>[0]> = {},
  locale: "en" | "mk" = "en",
) {
  await AsyncStorage.setItem("buddy-locale", locale);
  const handlers = {
    onPick: jest.fn(),
    onToday: jest.fn(),
    onClose: jest.fn(),
  };
  const view = await render(
    <I18nProvider>
      <CalendarModal
        value={TODAY}
        min="2025-11-19"
        max={TODAY}
        {...handlers}
        {...props}
      />
    </I18nProvider>,
  );
  return { ...view, ...handlers };
}

describe("CalendarModal", () => {
  it("picks an allowed day and refuses days outside [min, max]", async () => {
    const { onPick } = await showModal();
    const future = await screen.findByRole("button", { name: "20 November 2026" });
    expect(future).toBeDisabled();
    await fireEvent.press(future);
    expect(onPick).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "10 November 2026" }));
    expect(onPick).toHaveBeenCalledWith("2026-11-10");
  });

  it("navigates months within bounds and disables arrows outside [min, max]", async () => {
    await showModal({ value: TODAY, min: "2026-10-15", max: TODAY });
    expect(await screen.findByRole("button", { name: "Next month" })).toBeDisabled();

    await fireEvent.press(screen.getByRole("button", { name: "Previous month" }));
    expect(await screen.findByText("October 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Previous month" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "14 October 2026" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "15 October 2026" })).toBeEnabled();
  });

  it("calls onToday and closes via Close button or Android back", async () => {
    const { onToday, onClose } = await showModal();
    await fireEvent.press(await screen.findByRole("button", { name: "Today" }));
    expect(onToday).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await fireEvent(screen.getByTestId("calendar-modal"), "requestClose");
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders Macedonian labels", async () => {
    await showModal({}, "mk");
    expect(await screen.findByText("Избери ден")).toBeTruthy();
    expect(screen.getByText("ноември 2026")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Претходен месец" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Следен месец" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "19 ноември 2026" })).toBeTruthy();
  });
});

describe("FoodScreen calendar integration", () => {
  it("opens the calendar from the date heading and loads the chosen day", async () => {
    const getMealDay = jest.fn(async (day?: string): Promise<MealDay> => ({
      day: day ?? TODAY,
      entries: [],
      totals: ZERO,
    }));
    const api = fakeApi({ getMealDay });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Food" }));

    const dayButton = await screen.findByRole("button", { name: "Today · 19 Nov 2026" });
    await fireEvent.press(dayButton);
    expect(await screen.findByText("Choose a day")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "12 November 2026" }));
    await waitFor(() => expect(getMealDay).toHaveBeenCalledWith("2026-11-12"));
    expect(screen.queryByText("Choose a day")).toBeNull();
    expect(await screen.findByText("12 Nov 2026")).toBeTruthy();
  });
});
