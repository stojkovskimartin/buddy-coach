// The safe-area provider renders nothing until native insets arrive; tests use fixed insets.
jest.mock("react-native-safe-area-context", () =>
  jest.requireActual("react-native-safe-area-context/jest/mock").default,
);

jest.mock("@react-native-async-storage/async-storage", () =>
  jest.requireActual("@react-native-async-storage/async-storage/jest/async-storage-mock"),
);

// Native health stores never load in tests; the health tests inject fake sources instead.
jest.mock("@kingstinct/react-native-healthkit", () => ({ isHealthDataAvailable: () => false }));
jest.mock("react-native-health-connect", () => ({
  // The real constants (plain values, no native code) keep the activity mapping honest.
  ...jest.requireActual("react-native-health-connect/lib/commonjs/constants"),
  getSdkStatus: async () => 1,
}));

// The system never wakes the app in tests.
jest.mock("expo-task-manager", () => ({ defineTask: jest.fn() }));
jest.mock("expo-background-task", () => ({
  BackgroundTaskResult: { Success: 1, Failed: 2 },
  registerTaskAsync: jest.fn(async () => undefined),
  unregisterTaskAsync: jest.fn(async () => undefined),
}));

// The phone schedules nothing in tests and allows everything; the reminder tests look at the calls.
jest.mock("expo-notifications", () => ({
  SchedulableTriggerInputTypes: { CALENDAR: "calendar", DATE: "date" },
  AndroidImportance: { NONE: 2, DEFAULT: 5 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  requestPermissionsAsync: jest.fn(async () => ({ status: "granted" })),
  scheduleNotificationAsync: jest.fn(async () => "id"),
  cancelAllScheduledNotificationsAsync: jest.fn(async () => undefined),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
}));

// The camera never opens in tests: pressing the fake camera "scans" globalThis.fakeBarcode.
jest.mock("expo-camera", () => {
  const { Pressable } = jest.requireActual("react-native");
  const { createElement } = jest.requireActual("react");
  return {
    useCameraPermissions: jest.fn(() => [{ granted: true, canAskAgain: true }, jest.fn()]),
    CameraView: ({ onBarcodeScanned }: { onBarcodeScanned: (r: { data: string }) => void }) =>
      createElement(Pressable, {
        accessibilityRole: "button",
        accessibilityLabel: "Fake camera",
        onPress: () =>
          onBarcodeScanned({ data: (globalThis as { fakeBarcode?: string }).fakeBarcode ?? "4000417025005" }),
      }),
  };
});

// Taking and shrinking photos needs the phone; tests replace the whole adapter.
jest.mock("../src/lib/photos", () => ({
  pickPhoto: jest.fn(async () => new Blob(["jpeg"], { type: "image/jpeg" })),
  dataUri: jest.fn(async () => "data:image/jpeg;base64,AAAA"),
}));

// Saving and sharing exported files needs the phone; tests replace the whole adapter.
jest.mock("../src/lib/exportFile", () => ({
  saveAndShareFile: jest.fn(async () => true),
  cleanupStaleExports: jest.fn(async () => undefined),
}));

// Tests run in English unless a test picks another device language.
jest.mock("expo-localization", () => ({
  getLocales: jest.fn(() => [{ languageTag: "en-US", languageCode: "en" }]),
  getCalendars: jest.fn(() => [{ timeZone: "Europe/Zurich" }]),
}));

// Native splash screen is a no-op in tests.
jest.mock("expo-splash-screen", () => ({
  preventAutoHideAsync: jest.fn(async () => true),
  hideAsync: jest.fn(async () => undefined),
}));
