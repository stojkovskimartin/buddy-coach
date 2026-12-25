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

/** Sets the phone's clock; only the date is faked. End with `jest.useRealTimers()`. */
export function setPhoneDate(now: Date): void {
  jest.useFakeTimers({
    now,
    doNotFake: [
      "setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate",
      "queueMicrotask", "nextTick", "performance", "requestAnimationFrame", "cancelAnimationFrame",
    ],
  });
}
