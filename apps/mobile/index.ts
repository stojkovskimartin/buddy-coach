import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";
import { AppState } from "react-native";

import App from "./App";
import { setUpBackgroundSync } from "./src/health/background";
import { createDefaultApi } from "./src/lib/session";

// Avoid touching native splash APIs during headless background sync wakes (#102).
if (AppState.currentState !== "background") {
  void SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

// Before anything is shown: the system may start the closed app only to sync.
setUpBackgroundSync(createDefaultApi);

// Registers App as the root component for Expo Go and native builds alike.
registerRootComponent(App);
