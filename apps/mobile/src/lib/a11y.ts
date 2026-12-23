/** What the screen reader says, and where it goes when what was pressed disappears. */
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, TextInput, type HostInstance } from "react-native";

/** Android reads live regions by itself; iOS needs an explicit announcement. */
export function announce(text: string): void {
  if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(text);
}

/** Announces a message on the screen (shown in a live region for Android) each time it changes. */
export function useAnnounced(message: string | null): void {
  useEffect(() => {
    if (message) announce(message);
  }, [message]);
}

/** Whether a text field has the keyboard: then nothing may move the focus or the page. */
export function isTyping(): boolean {
  return TextInput.State.currentlyFocusedInput() != null;
}

/** Moves the screen reader to `target`, unless someone is typing in a field. */
export function moveFocus(target: HostInstance | null | undefined): void {
  if (target && !isTyping()) AccessibilityInfo.sendAccessibilityEvent(target, "focus");
}

/** `moveFocus` once the changes of this moment are on the screen (a form closed, a text shown):
 * the returned function takes what finds the target then. */
export function useMoveFocus(): (find: () => HostInstance | null | undefined) => void {
  const [request, setRequest] = useState(0);
  const target = useRef<(() => HostInstance | null | undefined) | null>(null);
  useEffect(() => {
    const find = target.current;
    target.current = null;
    if (find) moveFocus(find());
  }, [request]);
  return useCallback((find) => {
    target.current = find;
    setRequest((n) => n + 1);
  }, []);
}
