import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SplashScreen from "expo-splash-screen";

import App from "../App";
import type { NutritionTargets } from "@buddy/api-client";
import { getLocales } from "expo-localization";
import { appProps, fakeApi } from "../test/fakeApi";

let mockLoginFails = false;
jest.mock("../src/screens/LoginScreen", () => {
  const real = jest.requireActual<typeof import("../src/screens/LoginScreen")>("../src/screens/LoginScreen");
  return {
    ...real,
    LoginScreen: () => {
      if (mockLoginFails) throw new Error("my knee");
      return real.LoginScreen();
    },
  };
});

// React writes the caught error to the console; expected here.
beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => {
  jest.restoreAllMocks();
  mockLoginFails = false;
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

it("shows a message for a screen that cannot be drawn, keeps the tabs, and tries again", async () => {
  const api = fakeApi();
  const good = await api.getTodayTargets();
  // An answer this app cannot read.
  jest.mocked(api.getTodayTargets).mockResolvedValue({ note: "my knee" } as unknown as NutritionTargets);
  await render(<App {...appProps(api, true)} />);
  expect(await screen.findByText("This page could not be shown")).toBeTruthy();
  expect(screen.queryByText(/my knee|TypeError|not a function/)).toBeNull();

  await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
  expect(screen.getByRole("tab", { name: "Coach" }).props.accessibilityState).toEqual({ selected: true });

  await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
  jest.mocked(api.getTodayTargets).mockResolvedValue(good);
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Today's training")).toBeTruthy();
  expect(screen.queryByText("This page could not be shown")).toBeNull();
});

it("shows the message in Macedonian at the root, where there are no tabs", async () => {
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
  mockLoginFails = true;
  await render(<App {...appProps(fakeApi(), false)} />);
  expect(await screen.findByText("Оваа страница не може да се прикаже")).toBeTruthy();
  expect(screen.getByRole("alert")).toHaveTextContent(/^Нешто тргна наопаку тука\./);
  expect(screen.queryByText(/my knee/)).toBeNull();

  mockLoginFails = false;
  await fireEvent.press(screen.getByRole("button", { name: "Обиди се повторно" }));
  expect(await screen.findByLabelText("Е-пошта")).toBeTruthy();
});

it("hides the native splash screen once the session check finishes, not while loading", async () => {
  const hideAsync = SplashScreen.hideAsync as jest.Mock;
  hideAsync.mockClear();
  let finishRestore!: (active: boolean) => void;
  const restore = () => new Promise<boolean>((resolve) => (finishRestore = resolve));

  await render(<App {...appProps(fakeApi(), false)} restore={restore} />);
  expect(hideAsync).not.toHaveBeenCalled();

  await act(async () => {
    finishRestore(false);
  });
  await waitFor(() => expect(hideAsync).toHaveBeenCalledTimes(1));
});

it("hides the native splash screen when a startup render error is caught", async () => {
  const hideAsync = SplashScreen.hideAsync as jest.Mock;
  hideAsync.mockClear();
  mockLoginFails = true;

  await render(<App {...appProps(fakeApi(), false)} />);
  expect(await screen.findByText("This page could not be shown")).toBeTruthy();
  expect(hideAsync).toHaveBeenCalled();
});
