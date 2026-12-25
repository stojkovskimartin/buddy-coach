import { render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";

import App from "../App";
import { palettes, useScheme } from "../src/theme";
import { appProps, fakeApi } from "../test/fakeApi";

// The choice of the last time, there before the app's modules load.
jest.mock("expo-secure-store", () => ({ AFTER_FIRST_UNLOCK: 0, getItem: () => "dark" }));

const mockSeen: string[] = [];
jest.mock("expo-status-bar", () => ({
  StatusBar: ({ style }: { style: string }) => {
    mockSeen.push(style);
    return null;
  },
}));

it("starts in the saved theme on a phone in the other one, from the first drawing on", async () => {
  const drawn: string[] = [];
  function Probe() {
    drawn.push(useScheme());
    return null;
  }
  await render(<Probe />);
  await render(<App {...appProps(fakeApi(), false)} />);
  const [title] = await screen.findAllByRole("header");
  expect(StyleSheet.flatten(title!.props.style).color).toBe(palettes.dark.primary);
  expect(new Set(drawn)).toEqual(new Set(["dark"]));
  expect(new Set(mockSeen)).toEqual(new Set(["light"])); // light signs on the dark bar
});
