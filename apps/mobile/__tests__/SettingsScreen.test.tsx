import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiError, ConsentRequiredError, memoryTokenStore, type Consents } from "@buddy/api-client";
import { localToday } from "@buddy/shared";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { getLocales } from "expo-localization";
import { AccessibilityInfo, BackHandler, Linking } from "react-native";

import App from "../App";
import { saveAndShareFile } from "../src/lib/exportFile";
import { RECOVERY_CODES, appProps, consents, fakeApi, goal, profile } from "../test/fakeApi";

const deviceLocales = getLocales as jest.Mock;
const mockSaveAndShareFile = saveAndShareFile as jest.MockedFunction<typeof saveAndShareFile>;

afterEach(async () => {
  jest.restoreAllMocks();
  mockSaveAndShareFile.mockReset().mockResolvedValue(true);
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
  await AsyncStorage.clear();
});

/** Opens Settings from Today. */
async function openSettings(api: ReturnType<typeof fakeApi>, props: Partial<ReturnType<typeof appProps>> = {}) {
  await render(<App {...appProps(api, true)} {...props} />);
  await screen.findByLabelText("Quick actions");
  await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
  return screen.findByRole("header", { name: "Settings" });
}

/** The newest back-button listener, as Android would call it. */
function backListener(spy: jest.SpyInstance) {
  return spy.mock.calls[spy.mock.calls.length - 1]![1] as () => boolean;
}

/** Fakes Android's back button: the newest listener is asked first, and the first that handles the
 * press stops it. Returns the function that presses it. */
function fakeBackButton() {
  type Listener = Parameters<typeof BackHandler.addEventListener>[1];
  const listeners: Listener[] = [];
  jest.spyOn(BackHandler, "addEventListener").mockImplementation((_event, handler) => {
    listeners.push(handler);
    return {
      remove: () => {
        const index = listeners.indexOf(handler);
        if (index >= 0) listeners.splice(index, 1);
      },
    };
  });
  return () =>
    act(async () => {
      [...listeners].reverse().some((listener) => (listener as () => unknown)() === true);
    });
}

/** Consents with the health-data consent withdrawn. */
function healthRefused(): Consents {
  const all = consents();
  return {
    ...all,
    consents: all.consents.map((c) =>
      c.purpose === "health_data" ? { ...c, granted: false, current: false, changed_at: null } : c,
    ),
  };
}

describe("Settings: open and close", () => {
  it("opens from Today with every section and goes back", async () => {
    const api = fakeApi();
    expect(await openSettings(api)).toBeTruthy();
    expect(screen.queryByLabelText("Quick actions")).toBeNull();
    expect(
      screen.getByText(/^One ZIP file with your account, .*, sleep and recovery values from your devices, .* coach conversation,/),
    ).toBeTruthy();
    expect(screen.getByText(/^(?:• |– )?sleep and recovery values from your devices$/)).toBeTruthy();
    for (const name of ["Language", "Privacy", "Security", "Download my data", "Delete account"]) {
      expect(screen.getByRole("header", { name })).toBeTruthy();
    }
    expect(await screen.findByRole("switch", { name: "Allow processing of my health data" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Settings" })).toBeNull();
  }, 20_000); // the first render of the whole app takes over 5 s on a busy machine

  it("closes with Android's back button", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await openSettings(fakeApi());
    let handled = false;
    await act(async () => {
      handled = backListener(add)();
    });
    expect(handled).toBe(true);
    expect(screen.queryByRole("header", { name: "Settings" })).toBeNull();
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
  });

  it("opens from the profile form", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile()) });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Edit profile" }));
    expect(screen.queryByRole("switch", { name: "Allow food recognition on meal photos" })).toBeNull();
    expect(screen.queryByRole("header", { name: "Security" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
    expect(await screen.findByRole("header", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("header", { name: "Your profile" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
  });
});

describe("Settings: language", () => {
  it("switches to Macedonian and saves it in the profile", async () => {
    const api = fakeApi({ getProfile: jest.fn().mockResolvedValue(profile({ locale: "en" })) });
    await openSettings(api);
    await fireEvent.press(screen.getByRole("radio", { name: "Македонски" }));
    expect(await screen.findByRole("header", { name: "Поставки" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Избриши ја сметката" })).toBeTruthy();
    await waitFor(() => expect(api.updateProfile).toHaveBeenCalledWith({ locale: "mk" }));
    expect(await AsyncStorage.getItem("buddy-locale")).toBe("mk");
  });

  it("speaks Macedonian throughout", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await render(<App {...appProps(fakeApi(), true)} />);
    await screen.findByLabelText("Брзи акции");
    await fireEvent.press(screen.getByRole("button", { name: "Поставки" }));
    expect(await screen.findByRole("header", { name: "Поставки" })).toBeTruthy();
    expect(await screen.findByRole("switch", { name: "Дозволи обработка на моите здравствени податоци" })).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Дозволи го AI-тренерот" })).toBeTruthy();
    expect(screen.getByText(/Податоците за тренерот одат до: Anthropic \(САД\)\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Преземи ги моите податоци" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Прочитај ја политиката за приватност" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Назад" })).toBeTruthy();
  });
});

describe("Settings: consents", () => {
  it("asks before withdrawing the health-data consent; Cancel keeps it", async () => {
    const api = fakeApi();
    await openSettings(api);
    const health = await screen.findByRole("switch", { name: "Allow processing of my health data" });
    expect(health).toBeChecked();
    expect(screen.getAllByText(/^Allowed on /).length).toBeGreaterThan(0);

    await fireEvent(health, "valueChange", false);
    expect(screen.getByText(/^Withdraw your consent\? Buddy Coach then stops processing/)).toBeTruthy();
    expect(api.setConsent).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/^Withdraw your consent\?/)).toBeNull();
    expect(api.setConsent).not.toHaveBeenCalled();
    expect(screen.getByRole("switch", { name: "Allow processing of my health data" })).toBeChecked();
  });

  it("reads the withdraw question out to the screen reader when it appears", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
    await openSettings(fakeApi());
    const health = await screen.findByRole("switch", { name: "Allow processing of my health data" });
    announce.mockClear(); // only what this toggle announces counts
    await fireEvent(health, "valueChange", false);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Withdraw your consent\? Buddy Coach then stops/));
  });

  it("withdraws the health-data consent after the confirmation, and the consent screen takes over", async () => {
    const api = fakeApi();
    await openSettings(api);
    await fireEvent(await screen.findByRole("switch", { name: "Allow processing of my health data" }), "valueChange", false);
    await fireEvent.press(screen.getByRole("button", { name: "Withdraw consent" }));

    expect(api.setConsent).toHaveBeenCalledWith("health_data", false);
    expect(await screen.findByRole("header", { name: "Your consent is needed" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Food" })).toBeNull();
  });

  it("turns the AI coach off and on, naming who receives the coach's data", async () => {
    const api = fakeApi();
    await openSettings(api);
    const ai = await screen.findByRole("switch", { name: "Allow the AI coach" });
    expect(ai).toBeChecked();
    await fireEvent(ai, "valueChange", false);
    expect(api.setConsent).toHaveBeenCalledWith("ai_coach", false);
    expect(await screen.findByText("Off: the coach does not answer. The coach's data goes to: Anthropic (USA).")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Allow the AI coach" })).not.toBeChecked();

    await fireEvent(screen.getByRole("switch", { name: "Allow the AI coach" }), "valueChange", true);
    expect(api.setConsent).toHaveBeenLastCalledWith("ai_coach", true);
    expect(await screen.findByRole("switch", { name: "Allow the AI coach" })).toBeChecked();
  });

  it("shows a failed change and keeps the switch as it was", async () => {
    const api = fakeApi({ setConsent: jest.fn().mockRejectedValue(new Error("The server is down.")) });
    await openSettings(api);
    await fireEvent(await screen.findByRole("switch", { name: "Allow the AI coach" }), "valueChange", false);
    expect(await screen.findByText("The server is down.")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Allow the AI coach" })).toBeChecked();
  });

  it("shows when the consents cannot be loaded", async () => {
    const api = fakeApi({ getConsents: jest.fn().mockRejectedValue(new Error("No connection.")) });
    await openSettings(api);
    expect(await screen.findByText("No connection.")).toBeTruthy();
    expect(screen.queryByRole("switch", { name: "Allow the AI coach" })).toBeNull();
  });

  it("opens the privacy notice in the browser, and says where it is when that fails", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no browser"));
    await openSettings(fakeApi());
    await fireEvent.press(screen.getByRole("link", { name: "Read the privacy notice" }));
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^https?:\/\/[^/]+\/privacy$/));
    expect(screen.queryByText(/The browser could not be opened/)).toBeNull();

    await fireEvent.press(screen.getByRole("link", { name: "Read the privacy notice" }));
    expect(await screen.findByText(/^The browser could not be opened\. The page is at http\S+\/privacy$/)).toBeTruthy();
  });

  it("shows an error instead of opening a link when the web app's address is not usable", async () => {
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await openSettings(fakeApi());
    const runtime = globalThis as { __DEV__?: boolean };
    const dev = runtime.__DEV__;
    const configured = process.env.EXPO_PUBLIC_WEB_URL;
    runtime.__DEV__ = false; // a release build with a plain-http address
    process.env.EXPO_PUBLIC_WEB_URL = "http://web.example";
    openURL.mockClear(); // only what this press opens counts
    try {
      await fireEvent.press(screen.getByRole("link", { name: "Read the privacy notice" }));
    } finally {
      runtime.__DEV__ = dev;
      if (configured === undefined) delete process.env.EXPO_PUBLIC_WEB_URL;
      else process.env.EXPO_PUBLIC_WEB_URL = configured;
    }
    expect(await screen.findByText(/must be an https:\/\/ URL/)).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
  });
});

describe("Settings from the consent screen", () => {
  function refusedUntilGiven() {
    const state = { given: false };
    const listGoals = jest.fn(async () => {
      if (!state.given) throw new ConsentRequiredError("This needs your consent for 'health_data'.", "health_data");
      return [goal()];
    });
    const api = fakeApi({
      listGoals,
      getConsents: jest.fn(async () => (state.given ? consents() : healthRefused())),
      setConsent: jest.fn(async (purpose: string, granted: boolean) => {
        if (purpose === "health_data") state.given = granted;
        return { purpose, granted, current: granted, changed_at: "2026-12-17T09:00:00Z" };
      }),
    });
    return api;
  }

  it("points to Settings instead of the web app, and comes back", async () => {
    const add = jest.spyOn(BackHandler, "addEventListener");
    await render(<App {...appProps(refusedUntilGiven(), true)} />);
    await screen.findByRole("header", { name: "Your consent is needed" });
    expect(screen.queryByText(/web app/)).toBeNull();
    expect(screen.getByText(/In Settings you can download your data, delete your account/)).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Open Settings" }));
    expect(await screen.findByRole("header", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeTruthy();
    await act(async () => {
      backListener(add)();
    });
    expect(screen.getByRole("header", { name: "Your consent is needed" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Open Settings" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Back" }));
    expect(screen.getByRole("header", { name: "Your consent is needed" })).toBeTruthy();
  });

  it("gives the screen reader back the consent heading after closing Settings", async () => {
    const focus = jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
    await render(<App {...appProps(refusedUntilGiven(), true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Open Settings" }));
    await screen.findByRole("header", { name: "Settings" });
    focus.mockClear(); // Settings took the focus for its own heading
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("header", { name: "Your consent is needed" })).toBeTruthy();
    await waitFor(() => expect(focus).toHaveBeenCalledWith(expect.anything(), "focus"));
  });

  it("gives the health-data consent with the switch, and the tabs load again", async () => {
    const api = refusedUntilGiven();
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Open Settings" }));
    const health = await screen.findByRole("switch", { name: "Allow processing of my health data" });
    expect(health).not.toBeChecked();
    expect(screen.getByText(/^Off: nothing is shown, saved or synced/)).toBeTruthy();

    await fireEvent(health, "valueChange", true);

    expect(api.setConsent).toHaveBeenCalledWith("health_data", true);
    expect(await screen.findByText("Zurich Marathon")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Food" })).toBeTruthy();
  });

  it("downloads the data without the health-data consent", async () => {
    const api = refusedUntilGiven();
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Open Settings" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Download my data" }));
    await waitFor(() => expect(mockSaveAndShareFile).toHaveBeenCalledTimes(1));
    expect(api.exportArchive).toHaveBeenCalledTimes(1);
  });
});

describe("Settings: download my data", () => {
  it("downloads the ZIP export and hands it to the share helper with a dated file name", async () => {
    const zip = new Blob(["PK"], { type: "application/zip" });
    const api = fakeApi({ exportArchive: jest.fn().mockResolvedValue(zip) });
    await openSettings(api);
    await fireEvent.press(screen.getByRole("button", { name: "Download my data" }));

    await waitFor(() => expect(mockSaveAndShareFile).toHaveBeenCalledTimes(1));
    expect(api.exportArchive).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/all your photos at full size/)).toBeTruthy();
    expect(screen.getByText(/receives your health data: pick one you trust/)).toBeTruthy();
    expect(mockSaveAndShareFile).toHaveBeenCalledWith(zip, `buddy-coach-export-${localToday()}.zip`);
    expect(await screen.findByRole("button", { name: "Download my data" })).toBeEnabled();
  });

  it("points to the web app's Settings when sharing is unavailable", async () => {
    mockSaveAndShareFile.mockResolvedValue(false);
    const openURL = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    await openSettings(fakeApi());
    await fireEvent.press(screen.getByRole("button", { name: "Download my data" }));

    expect(await screen.findByText(/could not be shared from this phone/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Open Settings in the web app" }));
    expect(openURL).toHaveBeenCalledWith(expect.stringMatching(/^https?:\/\/[^/]+\/settings$/));
  });

  it("points to the web app's Settings without exposing raw errors when saving or sharing fails", async () => {
    mockSaveAndShareFile.mockRejectedValue(new Error("ENOSPC: disk full"));
    await openSettings(fakeApi());
    await fireEvent.press(screen.getByRole("button", { name: "Download my data" }));

    expect(await screen.findByText(/could not be shared from this phone/)).toBeTruthy();
    expect(screen.queryByText("ENOSPC: disk full")).toBeNull();
    expect(screen.getByRole("button", { name: "Open Settings in the web app" })).toBeTruthy();
  });

  it("shows an API error and does not try to share a file", async () => {
    const api = fakeApi({
      exportArchive: jest.fn().mockRejectedValue(new ApiError(429, "export_running", "Already running.")),
    });
    await openSettings(api);
    await fireEvent.press(screen.getByRole("button", { name: "Download my data" }));
    expect(await screen.findByText("Already running.")).toBeTruthy();
    expect(mockSaveAndShareFile).not.toHaveBeenCalled();
  });

  it("ignores a second tap while the export is already downloading", async () => {
    let resolveExport!: (blob: Blob) => void;
    const pending = new Promise<Blob>((resolve) => {
      resolveExport = resolve;
    });
    const api = fakeApi({ exportArchive: jest.fn().mockReturnValue(pending) });
    await openSettings(api);

    const button = screen.getByRole("button", { name: "Download my data" });
    await fireEvent.press(button);
    await fireEvent.press(button);
    expect(api.exportArchive).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveExport(new Blob(["PK"], { type: "application/zip" }));
    });
    await waitFor(() => expect(mockSaveAndShareFile).toHaveBeenCalledTimes(1));
  });

  it("does not open the share sheet if Settings closes before the download finishes", async () => {
    let resolveExport!: (blob: Blob) => void;
    const pending = new Promise<Blob>((resolve) => {
      resolveExport = resolve;
    });
    const api = fakeApi({ exportArchive: jest.fn().mockReturnValue(pending) });
    await openSettings(api);

    await fireEvent.press(screen.getByRole("button", { name: "Download my data" }));
    await fireEvent.press(screen.getByRole("button", { name: "Back" }));

    await act(async () => {
      resolveExport(new Blob(["PK"], { type: "application/zip" }));
    });
    expect(mockSaveAndShareFile).not.toHaveBeenCalled();
  });
});

describe("Settings: delete account", () => {
  const stored = { access_token: "access-1", refresh_token: "refresh-1", expires_in: 900 };

  async function fillIn(password: string) {
    await fireEvent.changeText(screen.getByLabelText("Password to delete the account"), password);
    await fireEvent.press(screen.getByRole("checkbox", { name: "I understand that my account and data are deleted for good." }));
  }

  it("needs the password and the confirmation tick", async () => {
    const api = fakeApi();
    await openSettings(api);
    const button = screen.getByRole("button", { name: "Delete my account" });
    expect(button).toBeDisabled();
    expect(screen.getByText(/connected accounts \(Withings, WHOOP, Polar\)/)).toBeTruthy();
    expect(screen.getByText(/Your accounts at Withings, WHOOP or Polar stay/)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Password to delete the account"), "a long password");
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeDisabled();
    await fireEvent.press(screen.getByRole("checkbox", { name: "I understand that my account and data are deleted for good." }));
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeEnabled();
    expect(api.deleteAccount).not.toHaveBeenCalled();
  });

  it("deletes the account, clears the stored tokens and says so on the login screen", async () => {
    const tokens = memoryTokenStore(stored);
    const api = fakeApi();
    await openSettings(api, { tokens });
    await fillIn("a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));

    expect(api.deleteAccount).toHaveBeenCalledWith("a long password");
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    expect(screen.getByText("Your account and all its data have been deleted.")).toBeTruthy();
    expect(await tokens.get()).toBeNull();
    expect(api.logout).not.toHaveBeenCalled();
  });

  it("keeps the session after a wrong password", async () => {
    const tokens = memoryTokenStore(stored);
    const api = fakeApi({
      deleteAccount: jest.fn().mockRejectedValue(new ApiError(403, "invalid_password", "The password is incorrect.")),
    });
    await openSettings(api, { tokens });
    await fillIn("wrong password");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));

    expect(await screen.findByText("The password is incorrect.")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete my account" })).toBeEnabled();
    expect(await tokens.get()).toEqual(stored);
  });

  it("logs out and says to check after a server error, as the account may be gone", async () => {
    const api = fakeApi({
      deleteAccount: jest.fn().mockRejectedValue(new ApiError(503, "unavailable", "Service unavailable.")),
    });
    await openSettings(api);
    await fillIn("a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));

    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
    expect(screen.getByText(/^Deleting the account did not finish because of a server error/)).toBeTruthy();
    expect(screen.queryByText("Service unavailable.")).toBeNull();
    expect(api.logout).toHaveBeenCalledTimes(1);
  });

  it("translates a wrong password in Macedonian", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({
      deleteAccount: jest.fn().mockRejectedValue(new ApiError(403, "invalid_password", "The password is incorrect.")),
    });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Поставки" }));
    await fireEvent.changeText(await screen.findByLabelText("Лозинка за бришење на сметката"), "wrong password");
    await fireEvent.press(screen.getByRole("checkbox", { name: "Разбирам дека сметката и податоците ќе бидат трајно избришани." }));
    await fireEvent.press(screen.getByRole("button", { name: "Избриши ја мојата сметка" }));
    expect(await screen.findByText("Лозинката не е точна.")).toBeTruthy();
    expect(screen.queryByText("The password is incorrect.")).toBeNull();
  });

  it("with two-step login on, asks only for the password, as the API does", async () => {
    const api = fakeApi({ mfaStatus: jest.fn().mockResolvedValue({ totp: true, recovery_codes_left: 8 }) });
    await openSettings(api);
    expect(await screen.findByText(/^On: logging in asks for a code/)).toBeTruthy();
    expect(screen.queryByLabelText("Code from the app or a recovery code")).toBeNull();
    await fillIn("a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));

    await screen.findByRole("button", { name: "Log in" });
    expect(api.deleteAccount.mock.calls).toEqual([["a long password"]]);
  });
});

describe("Settings: security", () => {
  it("ignores Android's back button while new recovery codes are shown, until Done", async () => {
    const pressBack = fakeBackButton();
    await openSettings(fakeApi({ mfaStatus: jest.fn().mockResolvedValue({ totp: true, recovery_codes_left: 2 }) }));
    await fireEvent.press(await screen.findByRole("button", { name: "New recovery codes" }));
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.changeText(screen.getByLabelText("Code from the app or a recovery code"), "123456");
    await fireEvent.press(screen.getByRole("button", { name: "Make new codes" }));
    expect(await screen.findByText(RECOVERY_CODES[0]!)).toBeTruthy();

    await pressBack();
    expect(screen.getByRole("header", { name: "Settings" })).toBeTruthy();
    expect(screen.getByText(RECOVERY_CODES[0]!)).toBeTruthy();

    await fireEvent.press(screen.getByRole("checkbox", { name: "I have saved my recovery codes" }));
    await fireEvent.press(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByText(RECOVERY_CODES[0]!)).toBeNull();
    await pressBack();
    expect(screen.queryByRole("header", { name: "Settings" })).toBeNull();
    expect(screen.getByLabelText("Quick actions")).toBeTruthy();
  });

  it("logs out one other device", async () => {
    const current = {
      id: "sess-1",
      client_kind: "mobile" as const,
      created_at: "2099-12-14T09:30:00Z",
      expires_at: "2100-01-13T09:30:00Z",
      is_current: true,
    };
    const web = {
      id: "sess-2",
      client_kind: "web" as const,
      created_at: "2099-12-15T10:00:00Z",
      expires_at: "2100-01-14T10:00:00Z",
      is_current: false,
    };
    const api = fakeApi({
      listSessions: jest
        .fn()
        .mockResolvedValueOnce([web, current])
        .mockResolvedValueOnce([current]),
    });
    await openSettings(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Log out" }));
    expect(api.revokeSession).toHaveBeenCalledWith("sess-2");
    expect(await screen.findByText("That device was logged out.")).toBeTruthy();
    expect(screen.queryByText("Web browser")).toBeNull();
  });

  it("says that the device of an older login is not known", async () => {
    const old = {
      id: "sess-1",
      client_kind: "app" as const,
      created_at: "2099-12-14T09:30:00Z",
      expires_at: "2100-01-13T09:30:00Z",
      is_current: false,
    };
    await openSettings(fakeApi({ listSessions: jest.fn(async () => [old]) }));
    expect(await screen.findByText("Unknown device (older login)")).toBeTruthy();
  });

  it("lists active sessions and logs out other devices", async () => {
    const current = {
      id: "sess-1",
      client_kind: "mobile" as const,
      created_at: "2099-12-14T09:30:00Z",
      expires_at: "2100-01-13T09:30:00Z",
      is_current: true,
    };
    const web = {
      id: "sess-2",
      client_kind: "web" as const,
      created_at: "2099-12-15T10:00:00Z",
      expires_at: "2100-01-14T10:00:00Z",
      is_current: false,
    };
    const api = fakeApi({
      listSessions: jest
        .fn()
        .mockResolvedValueOnce([web, current])
        .mockResolvedValueOnce([current]),
    });
    await openSettings(api);
    expect(await screen.findByText("Logged-in devices")).toBeTruthy();
    expect(screen.getByText(/Phone app · This device/)).toBeTruthy();
    expect(screen.getByText("Web browser")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Log out other devices" }));
    expect(api.revokeOtherSessions).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("All other devices were logged out.")).toBeTruthy();
    expect(screen.queryByText("Web browser")).toBeNull();
  });

  it("no longer asks for the code of an address change that a logout ended", async () => {
    const session = (id: string, is_current: boolean) => ({
      id,
      client_kind: "mobile" as const,
      created_at: "2099-12-14T09:30:00Z",
      expires_at: "2100-01-13T09:30:00Z",
      is_current,
    });
    const account = await fakeApi().me();
    const me = jest.fn().mockResolvedValue({ ...account, email_change: { new_address: "n***@example.org" } });
    const api = fakeApi({ me, listSessions: jest.fn(async () => [session("a", true), session("b", false)]) });
    await openSettings(api);
    const waiting = "n***@example.org: waiting for the code we sent there.";
    expect(await screen.findByText(waiting)).toBeTruthy();
    me.mockResolvedValue(account);
    await fireEvent.press(screen.getByRole("button", { name: "Log out other devices" }));
    await waitFor(() => expect(screen.queryByText(waiting)).toBeNull());
  });
});
