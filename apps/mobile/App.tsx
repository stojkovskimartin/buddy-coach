import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import type { TokenStore } from "@buddy/api-client";

import { ErrorBoundary } from "./src/components/ErrorBoundary";
import type { MealAction } from "./src/components/TodayCards";
import { I18nProvider, useI18n } from "./src/i18n";
import { useReminders, type ReminderKind } from "./src/lib/reminders";
import { SessionProvider, useSession, type CreateApi } from "./src/lib/session";
import { CoachScreen } from "./src/screens/CoachScreen";
import { ConnectionsScreen } from "./src/screens/ConnectionsScreen";
import { ConsentScreen } from "./src/screens/ConsentScreen";
import { FoodScreen } from "./src/screens/FoodScreen";
import { ProgressScreen } from "./src/screens/ProgressScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { LoginScreen } from "./src/screens/LoginScreen";
import { TOUCH_TARGET, font, space, themed, useColors, useScheme } from "./src/theme";

const TABS = ["home", "food", "progress", "coach", "connections"] as const;
type Tab = (typeof TABS)[number];

/** Root component. The props are for tests; the app uses the real client and secure storage. */
export default function App({
  createApi,
  tokens,
  restore,
}: {
  createApi?: CreateApi;
  tokens?: TokenStore;
  restore?: () => Promise<boolean>;
}) {
  const colors = useColors();
  const scheme = useScheme();
  return (
    <SafeAreaProvider style={{ backgroundColor: colors.background }}>
      <I18nProvider>
        <SessionProvider createApi={createApi} tokens={tokens} restore={restore}>
          <StatusBar style={scheme === "dark" ? "light" : "dark"} />
          <ErrorBoundary>
            <Root />
          </ErrorBoundary>
        </SessionProvider>
      </I18nProvider>
    </SafeAreaProvider>
  );
}

function Root() {
  const colors = useColors();
  const styles = useStyles();
  const { status, healthConsent, consentEpoch } = useSession();
  const { t } = useI18n();
  const splashHidden = useRef(false);

  useEffect(() => {
    if (status !== "loading" && !splashHidden.current) {
      splashHidden.current = true;
      void SplashScreen.hideAsync().catch(() => undefined);
    }
  }, [status]);

  if (status === "loading") {
    return (
      <View style={styles.center}>
        <ActivityIndicator accessibilityLabel={t.loading} color={colors.primary} />
      </View>
    );
  }
  if (status === "loggedOut") {
    return (
      <SafeAreaView style={styles.fill}>
        <LoginScreen />
      </SafeAreaView>
    );
  }
  if (healthConsent === false) {
    return (
      <SafeAreaView style={styles.fill}>
        <ConsentScreen />
      </SafeAreaView>
    );
  }
  // A new epoch after the consent was given again: the tabs load what was refused.
  return <LoggedIn key={consentEpoch} />;
}

/** Tabs stay mounted, so the chat survives switching tabs; logging out resets them. Screens load
 * when first shown. */
function LoggedIn() {
  const styles = useStyles();
  const [tab, setTab] = useState<Tab>("home");
  const [mealAction, setMealAction] = useState<{ action: MealAction } | null>(null);
  const [reminder, setReminder] = useState<{ kind: ReminderKind } | null>(null);
  const [coachRun, setCoachRun] = useState(0); // the coach starts anew once Settings deleted its conversation
  /** Counts how often the coach said that the app hides food numbers: what the other tabs loaded before
   * then goes at once, also when they cannot load again (ADR-0021). */
  const [numbersRun, setNumbersRun] = useState(0);
  const hideNumbers = useCallback(() => {
    setNumbersRun((n) => n + 1);
    setMealAction(null); // the Food tab starts anew: the camera must not open again by itself
  }, []);
  const openCoach = () => setTab("coach");
  const { t } = useI18n();
  useReminders((kind) => {
    setReminder({ kind }); // a new object each time, like the meal action
    setTab("home");
  });
  return (
    <SafeAreaView style={styles.fill} edges={["top", "left", "right", "bottom"]}>
      <View style={[styles.fill, tab !== "home" && styles.hidden]}>
        <ErrorBoundary>
          <HomeScreen
            active={tab === "home"}
            numbersRun={numbersRun}
            onOpenCoach={openCoach}
            reminder={reminder}
            onConversationCleared={() => setCoachRun((n) => n + 1)}
            onLogMeal={(action) => {
              setMealAction({ action }); // a new object each time, so the same action works again
              setTab("food");
            }}
          />
        </ErrorBoundary>
      </View>
      <View style={[styles.fill, tab !== "food" && styles.hidden]}>
        <ErrorBoundary>
          <FoodScreen key={numbersRun} active={tab === "food"} start={mealAction} onHelp={openCoach} numbersRun={numbersRun} />
        </ErrorBoundary>
      </View>
      <View style={[styles.fill, tab !== "progress" && styles.hidden]}>
        <ErrorBoundary>
          <ProgressScreen key={numbersRun} active={tab === "progress"} onHelp={openCoach} />
        </ErrorBoundary>
      </View>
      <View style={[styles.fill, tab !== "coach" && styles.hidden]}>
        <ErrorBoundary key={coachRun}>
          <CoachScreen onHideNumbers={hideNumbers} />
        </ErrorBoundary>
      </View>
      <View style={[styles.fill, tab !== "connections" && styles.hidden]}>
        <ErrorBoundary>
          <ConnectionsScreen active={tab === "connections"} />
        </ErrorBoundary>
      </View>
      <View accessibilityRole="tablist" style={styles.tabs}>
        {TABS.map((key) => (
          <TabButton key={key} label={t.tabs[key]} active={tab === key} onPress={() => setTab(key)} />
        ))}
      </View>
    </SafeAreaView>
  );
}

function TabButton({
  label,
  active,
  onPress,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={styles.tab}
    >
      <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.tabText, active && styles.tabActive]}>
        {label}
      </Text>
    </Pressable>
  );
}

const useStyles = themed((colors) => StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.background },
  hidden: { display: "none" },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  tabs: {
    flexDirection: "row",
    borderTopWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tab: { flex: 1, minHeight: TOUCH_TARGET + space.sm, alignItems: "center", justifyContent: "center" },
  tabText: { fontSize: font.body, color: colors.muted },
  tabActive: { color: colors.primary, fontWeight: "700" },
}));
