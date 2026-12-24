import { act } from "@testing-library/react-native";
import { AppState } from "react-native";

/** Call before rendering; the function it returns brings the app to the front again. */
export function watchForeground(): () => Promise<void> {
  const listeners = new Set<(state: "active") => void>();
  jest.spyOn(AppState, "addEventListener").mockImplementation((_type, listener) => {
    listeners.add(listener as (state: "active") => void);
    return { remove: () => listeners.delete(listener as (state: "active") => void) } as never;
  });
  return () =>
    act(async () => {
      for (const listener of [...listeners]) listener("active");
    });
}
