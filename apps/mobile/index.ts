import { registerRootComponent } from "expo";

import App from "./App";
import { setUpBackgroundSync } from "./src/health/background";
import { createDefaultApi } from "./src/lib/session";

// Before anything is shown: the system may start the closed app only to sync.
setUpBackgroundSync(createDefaultApi);

// Registers App as the root component for Expo Go and native builds alike.
registerRootComponent(App);
