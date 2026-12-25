/** What the phone itself does: the app comes back to the front, Android's back button. */
import { useEffect, useRef } from "react";
import { AppState, BackHandler } from "react-native";

/** Runs `back` each time the app comes to the front again, maybe days after it was last used. */
export function useForeground(back: () => void): void {
  const latest = useRef(back);
  useEffect(() => {
    latest.current = back;
  });
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") latest.current();
    });
    return () => subscription.remove();
  }, []);
}

/** While `open`, Android's back button runs `close` instead of leaving the screen. */
export function useBackButton(open: boolean, close: () => void): void {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current();
      return true;
    });
    return () => subscription.remove();
  }, [open]);
}
