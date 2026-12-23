import { fireEvent, render, screen } from "@testing-library/react-native";

import App from "../App";
import type { NutritionTargets } from "@buddy/api-client";
import { appProps, fakeApi } from "../test/fakeApi";

// React writes the caught error to the console; expected here.
beforeEach(() => jest.spyOn(console, "error").mockImplementation(() => undefined));
afterEach(() => jest.restoreAllMocks());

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
