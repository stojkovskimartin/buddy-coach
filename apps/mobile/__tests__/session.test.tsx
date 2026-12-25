import { ConsentRequiredError, memoryTokenStore } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AppState } from "react-native";

import App from "../App";
import { apiBaseUrl, createDefaultApi, webBaseUrl, type CreateApi } from "../src/lib/session";
import { fakeApi } from "../test/fakeApi";
import { watchForeground } from "../test/foreground";

describe("session", () => {
  it("shows the login screen with a notice when the server ends the session", async () => {
    let expire: () => void = () => undefined;
    const createApi: CreateApi = (_tokens, onExpired) => {
      expire = onExpired;
      return fakeApi();
    };
    await render(
      <App createApi={createApi} tokens={memoryTokenStore()} restore={async () => true} />,
    );
    await screen.findByRole("header", { name: "Today" });

    await act(async () => expire());

    expect(await screen.findByText("Your session expired. Please log in again.")).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Email"), "ana@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    await screen.findByRole("header", { name: "Today" });
  });

  it("forgets why the last session ended once the user logs in again", async () => {
    let expire: () => void = () => undefined;
    const createApi: CreateApi = (_tokens, onExpired) => {
      expire = onExpired;
      return fakeApi();
    };
    await render(<App createApi={createApi} tokens={memoryTokenStore()} restore={async () => true} />);
    await screen.findByLabelText("Quick actions");
    await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
    await fireEvent.changeText(await screen.findByLabelText("Password to delete the account"), "a long password");
    await fireEvent.press(screen.getByRole("checkbox", { name: "I understand that my account and data are deleted for good." }));
    await fireEvent.press(screen.getByRole("button", { name: "Delete my account" }));
    expect(await screen.findByText("Your account and all its data have been deleted.")).toBeTruthy();

    await fireEvent.changeText(screen.getByLabelText("Email"), "bo@example.com");
    await fireEvent.changeText(screen.getByLabelText("Password"), "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Log in" }));
    await screen.findByRole("header", { name: "Today" });
    await act(async () => expire());

    expect(await screen.findByText("Your session expired. Please log in again.")).toBeTruthy();
    expect(screen.queryByText("Your account and all its data have been deleted.")).toBeNull();
  });

  it("started by the system for a sync, waits to look for the session until somebody opens the app", async () => {
    const state = AppState.currentState;
    AppState.currentState = "background"; // maybe locked: the tokens would look like a logout
    const open = watchForeground();
    const connected = "buddy-coach.health.apple_health.connected";
    await AsyncStorage.setItem(connected, "true");
    const restore = jest.fn(async () => true);
    const api = fakeApi();
    await render(<App createApi={() => api} tokens={memoryTokenStore()} restore={restore} />);
    expect(restore).not.toHaveBeenCalled();
    expect(api.getProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();
    expect(await AsyncStorage.getItem(connected)).toBe("true");

    await open();
    expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
    expect(restore).toHaveBeenCalledTimes(1);
    AppState.currentState = state;
    await AsyncStorage.clear();
    jest.restoreAllMocks();
  });

  it("ends the background sync when the health-data consent turns out to be missing", async () => {
    const background = "buddy-coach.health.apple_health.background";
    await AsyncStorage.setItem(background, "true");
    const refused = new ConsentRequiredError("Needs consent.", "health_data");
    const api = fakeApi({ getProfile: jest.fn().mockRejectedValue(refused) });
    await render(<App createApi={() => api} tokens={memoryTokenStore()} restore={async () => true} />);
    await waitFor(async () => expect(await AsyncStorage.getItem(background)).toBeNull());
  });

  it("starts on the login screen when the startup check fails", async () => {
    await render(
      <App
        createApi={() => fakeApi()}
        tokens={memoryTokenStore()}
        restore={() => Promise.reject(new Error("keychain locked"))}
      />,
    );
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
  });
});

describe("apiBaseUrl", () => {
  it("falls back to localhost in development, also for an empty value", () => {
    expect(apiBaseUrl(undefined, true)).toBe("http://localhost:8000");
    expect(apiBaseUrl("  ", true)).toBe("http://localhost:8000");
    expect(apiBaseUrl("http://192.168.1.20:8000", true)).toBe("http://192.168.1.20:8000");
  });

  it("requires https in release builds", () => {
    expect(apiBaseUrl("https://api.buddycoach.ch", false)).toBe("https://api.buddycoach.ch");
    expect(() => apiBaseUrl("http://api.buddycoach.ch", false)).toThrow(/https/);
    expect(() => apiBaseUrl(undefined, false)).toThrow(/https/);
  });
});

describe("webBaseUrl", () => {
  it("is the API's address unless set, without a trailing slash", () => {
    expect(webBaseUrl(undefined, true)).toBe(apiBaseUrl(undefined, true));
    expect(webBaseUrl("http://192.168.1.20:5173/", true)).toBe("http://192.168.1.20:5173");
  });

  it("requires https in release builds", () => {
    expect(webBaseUrl("https://buddycoach.ch", false)).toBe("https://buddycoach.ch");
    expect(() => webBaseUrl("http://buddycoach.ch", false)).toThrow(/https/);
  });
});

describe("createDefaultApi", () => {
  const runtime = globalThis as { __DEV__?: boolean };
  const dev = runtime.__DEV__;
  const configured = process.env.EXPO_PUBLIC_WEB_URL;
  afterEach(() => {
    runtime.__DEV__ = dev;
    if (configured === undefined) delete process.env.EXPO_PUBLIC_WEB_URL;
    else process.env.EXPO_PUBLIC_WEB_URL = configured;
    jest.restoreAllMocks();
  });

  it("warns in development when the web app's address is not set, without personal data", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    delete process.env.EXPO_PUBLIC_WEB_URL;
    createDefaultApi(memoryTokenStore(), () => undefined);
    expect(warn.mock.calls).toEqual([["EXPO_PUBLIC_WEB_URL is not set: links to the web app use the API's address."]]);
  });

  it("fails on start in a release build without https addresses", () => {
    runtime.__DEV__ = false;
    process.env.EXPO_PUBLIC_WEB_URL = "http://web.example";
    expect(() => createDefaultApi(memoryTokenStore(), () => undefined)).toThrow(/must be an https:\/\/ URL/);
  });
});
