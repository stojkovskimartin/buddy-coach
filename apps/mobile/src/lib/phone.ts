/** What the phone itself does: the app comes back to the front, Android's back button, the keyboard. */
import { useEffect, useRef, useState } from "react";
import { AppState, BackHandler, Keyboard } from "react-native";

/** Whether the keyboard covers a part of the screen. */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", () => setOpen(true));
    const hidden = Keyboard.addListener("keyboardDidHide", () => setOpen(false));
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  return open;
}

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

/** While `open`, Android's back button runs `close` instead of leaving the screen, if its tab is
 * `active`. It stays registered while another tab is shown: Android asks the newest first, so what
 * was opened last closes first, also after coming back. Where another item can be opened in place of
 * the first, `open` names it (its id). */
export function useBackButton(open: boolean | string | number, active: boolean, close: () => void): void {
  const latest = useRef({ active, close });
  useEffect(() => {
    latest.current = { active, close };
  });
  useEffect(() => {
    if (!open) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!latest.current.active) return false;
      latest.current.close();
      return true;
    });
    return () => subscription.remove();
  }, [open]);
}
