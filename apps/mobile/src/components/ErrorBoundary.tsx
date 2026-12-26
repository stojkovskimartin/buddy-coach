import * as SplashScreen from "expo-splash-screen";
import { Component, useEffect, useRef, type ComponentRef, type ReactNode } from "react";
import { AccessibilityInfo, StyleSheet, Text, View } from "react-native";

import { useI18n } from "../i18n";
import { font, space, themed } from "../theme";
import { Button } from "./ui";

/** Shows a short message instead of a screen that failed while it was drawn, so the tabs stay
 * usable; "Try again" draws it afresh. The error itself is neither shown nor sent anywhere. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch() {
    // Ensure a crash during startup never traps the user behind the native splash screen.
    void SplashScreen.hideAsync().catch(() => undefined);
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return <Broken onRetry={() => this.setState({ failed: false })} />;
  }
}

function Broken({ onRetry }: { onRetry: () => void }) {
  const styles = useStyles();
  const { t, s } = useI18n();
  const title = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    if (title.current) AccessibilityInfo.sendAccessibilityEvent(title.current, "focus");
  }, []);
  return (
    <View style={styles.box}>
      <Text ref={title} accessibilityRole="header" style={styles.title}>
        {s.brokenTitle}
      </Text>
      <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.text}>
        {s.brokenText}
      </Text>
      <Button label={t.tryAgain} onPress={onRetry} />
    </View>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  box: { flex: 1, justifyContent: "center", gap: space.md, padding: space.lg, backgroundColor: colors.background },
  title: { fontSize: font.title, fontWeight: "700", color: colors.text },
  text: { fontSize: font.body, color: colors.text },
}));
