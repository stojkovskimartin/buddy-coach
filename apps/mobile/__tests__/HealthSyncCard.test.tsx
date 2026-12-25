import { memoryTokenStore } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AppState, type AppStateStatus } from "react-native";

import App from "../App";
import { HealthSyncCard } from "../src/components/HealthSyncCard";
import type { SyncState } from "../src/health/sync";
import type { HealthSource } from "../src/health/types";
import { SessionProvider } from "../src/lib/session";
import { appProps, fakeApi } from "../test/fakeApi";
import { renderWithI18n } from "../test/renderWithI18n";

function memoryState(initial: Record<string, string> = {}): SyncState {
  const data = new Map(Object.entries(initial));
  return {
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
}

function fakeSource(granted = true): HealthSource {
  return {
    platform: "apple_health",
    availability: async () => "available",
    connect: jest.fn().mockResolvedValue(granted),
    readSince: jest.fn().mockResolvedValue({
      workouts: [
        { external_id: "1", activity: "running", started_at: "2026-11-18T07:00:00.000Z", duration_min: 30 },
        { external_id: "2", activity: "cycling", started_at: "2026-11-17T07:00:00.000Z", duration_min: 60 },
      ],
      nextCursor: "anchor",
    }),
    readWeightsSince: jest.fn().mockResolvedValue({ weights: [], nextCursor: null }),
    needsWeightAccess: jest.fn().mockResolvedValue(false),
    connectRecovery: jest.fn().mockResolvedValue(true),
    readRecoverySince: jest.fn().mockResolvedValue({ asleep: [], hrv: [], resting: [] }),
    allowBackground: jest.fn(async () => true),
    canReadInBackground: jest.fn(async () => true),
    watch: jest.fn(async () => undefined),
    unwatch: jest.fn(async () => undefined),
  };
}

async function renderCard(
  source: HealthSource | null,
  state = memoryState(),
  api = fakeApi(),
  onSynced?: () => void,
) {
  await renderWithI18n(
    <SessionProvider createApi={() => api} tokens={memoryTokenStore()} restore={async () => true}>
      <HealthSyncCard source={source} state={state} onSynced={onSynced} />
    </SessionProvider>,
  );
  return api;
}

describe("HealthSyncCard", () => {
  it("explains when the phone cannot sync (Expo Go, other platforms)", async () => {
    await renderCard(null);
    expect(await screen.findByText(/needs the installed Buddy Coach app/)).toBeTruthy();
  });

  it("asks for weight access when connected before weights were read", async () => {
    const source = fakeSource();
    (source.needsWeightAccess as jest.Mock).mockResolvedValueOnce(true).mockResolvedValue(false);
    const state = memoryState({ "buddy-coach.health.apple_health.connected": "true" });
    await renderCard(source, state);
    await fireEvent.press(await screen.findByRole("button", { name: "Allow weight" }));
    await waitFor(() => expect(source.connect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Allow weight" })).toBeNull());
  });

  it("reports new scale weights and lets the screen refresh", async () => {
    const source = fakeSource();
    (source.readWeightsSince as jest.Mock).mockResolvedValue({
      weights: [{ external_id: "W1", measured_at: "2026-11-19T06:30:00.000Z", weight_kg: 77.6 }],
      nextCursor: "w",
    });
    const api = fakeApi({
      importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 2 }),
      importWeights: jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0 }),
    });
    const onSynced = jest.fn();
    await renderCard(source, memoryState(), api, onSynced);
    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));
    expect(await screen.findByText("0 new workouts, 2 updated, 1 new weight.")).toBeTruthy();
    expect(onSynced).toHaveBeenCalledTimes(1);
  });

  it("lets the screen refresh after a sync with workouts only", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 2, updated: 0 }) });
    const onSynced = jest.fn();
    await renderCard(fakeSource(), memoryState(), api, onSynced);
    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));
    expect(await screen.findByText("2 new workouts.")).toBeTruthy();
    expect(onSynced).toHaveBeenCalledTimes(1);
  });

  it("leaves the screen alone when a sync changed nothing", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 0 }) });
    const onSynced = jest.fn();
    await renderCard(fakeSource(), memoryState(), api, onSynced);
    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));
    expect(await screen.findByRole("button", { name: "Sync now" })).toBeTruthy();
    expect(onSynced).not.toHaveBeenCalled();
  });

  it("connects, syncs right away and reports what was added", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 2, updated: 0 }) });
    await renderCard(fakeSource(), memoryState(), api);

    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));

    expect(await screen.findByText("2 new workouts.")).toBeTruthy();
    expect(api.importWorkouts).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Sync now" })).toBeTruthy();
  });

  it("says how many workouts stay deleted", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 1, skipped: 1 }) });
    await renderCard(fakeSource(), memoryState(), api);
    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));
    expect(await screen.findByText("0 new workouts, 1 updated, 1 not brought back (deleted earlier).")).toBeTruthy();
  });

  it("says so when access is not granted", async () => {
    await renderCard(fakeSource(false));
    await fireEvent.press(await screen.findByRole("button", { name: "Connect Apple Health" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Apple Health access was not granted.");
  });

  it("syncs on open when already connected, and can stop syncing", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 2 }) });
    await renderCard(
      fakeSource(),
      memoryState({ "buddy-coach.health.apple_health.connected": "true" }),
      api,
    );
    expect(await screen.findByText("0 new workouts, 2 updated.")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Stop syncing Apple Health" }));
    expect(await screen.findByRole("button", { name: "Connect Apple Health" })).toBeTruthy();
  });

  it("syncs again when the app returns to the foreground and stops listening when gone", async () => {
    let listener: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    jest.spyOn(AppState, "addEventListener").mockImplementation((_, handler) => {
      listener = handler;
      return { remove } as never;
    });
    const api = fakeApi({ importWorkouts: jest.fn().mockResolvedValue({ created: 0, updated: 2 }) });
    await renderCard(
      fakeSource(),
      memoryState({ "buddy-coach.health.apple_health.connected": "true" }),
      api,
    );
    await screen.findByText("0 new workouts, 2 updated.");
    expect(api.importWorkouts).toHaveBeenCalledTimes(1);

    await act(async () => listener?.("active"));
    await waitFor(() => expect(api.importWorkouts).toHaveBeenCalledTimes(2));

    await screen.unmount();
    expect(remove).toHaveBeenCalled();
    jest.restoreAllMocks();
  });

  it("shows a failed sync as an alert", async () => {
    const api = fakeApi({ importWorkouts: jest.fn().mockRejectedValue(new Error("Server unavailable")) });
    await renderCard(
      fakeSource(),
      memoryState({ "buddy-coach.health.apple_health.connected": "true" }),
      api,
    );
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Server unavailable"));
  });

  describe("sleep and recovery", () => {
    const CONNECTED = { "buddy-coach.health.apple_health.connected": "true" };
    const CHOSEN = "buddy-coach.health.apple_health.recovery";
    const toggle = () => screen.getByRole("switch", { name: "Sleep and recovery" });
    const change = (on: boolean) => fireEvent(toggle(), "valueChange", on);

    /** A phone with one night; the workouts do not change. */
    function night(overrides: Parameters<typeof fakeApi>[0] = {}) {
      const source = fakeSource();
      const end = Date.now() - 3_600_000;
      (source.readRecoverySince as jest.Mock).mockResolvedValue({
        asleep: [{ app: "watch", start: end - 7 * 3_600_000, end }],
        hrv: [],
        resting: [],
      });
      const importNights = jest.fn().mockResolvedValue({ created: 1, updated: 0, skipped: 0 });
      return { source, api: fakeApi({ importNights, ...overrides }), onSynced: jest.fn() };
    }

    it("is off, and unasked, until it is switched on; then it asks and syncs", async () => {
      const { source, api, onSynced } = night();
      const state = memoryState(CONNECTED);
      await renderCard(source, state, api, onSynced);
      await screen.findByText("0 new workouts.");
      expect(toggle().props.value).toBe(false);
      expect(source.connectRecovery).not.toHaveBeenCalled();
      expect(source.readRecoverySince).not.toHaveBeenCalled();
      expect(onSynced).not.toHaveBeenCalled();

      await change(true);
      expect(await screen.findByText("0 new workouts. Sleep and recovery updated.")).toBeTruthy();
      expect(toggle().props.value).toBe(true);
      expect(source.connectRecovery).toHaveBeenCalledTimes(1);
      expect(source.connect).not.toHaveBeenCalled(); // nothing else is asked for
      expect(api.importNights).toHaveBeenCalledWith("apple_health", [expect.objectContaining({ sleep_min: 420 })]);
      expect(onSynced).toHaveBeenCalledTimes(1); // the check-in asks for the values again
      expect(await state.get(CHOSEN)).toBe("true");
    });

    it("stays off without an alarm when nothing was allowed", async () => {
      const { source, api } = night();
      (source.connectRecovery as jest.Mock).mockResolvedValue(false);
      await renderCard(source, memoryState(CONNECTED), api);
      await screen.findByText("0 new workouts.");
      await change(true);
      expect(await screen.findByText(/^Nothing is read: access was not allowed/)).toBeTruthy();
      expect(toggle().props.value).toBe(false);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(api.importNights).not.toHaveBeenCalled();
    });

    it("deletes on the server when switched off, and stays on when that fails", async () => {
      const deleteNights = jest.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(undefined);
      const { source, api, onSynced } = night({ deleteNights });
      const state = memoryState({ ...CONNECTED, [CHOSEN]: "true" });
      await renderCard(source, state, api, onSynced);
      await screen.findByText(/Sleep and recovery updated/);
      await change(false);
      expect(await screen.findByRole("alert")).toHaveTextContent("Offline");
      expect(toggle().props.value).toBe(true);

      await change(false);
      await waitFor(() => expect(toggle().props.value).toBe(false));
      expect(deleteNights).toHaveBeenCalledWith("apple_health");
      expect(await state.get(CHOSEN)).toBeNull();
      expect(onSynced).toHaveBeenCalledTimes(2); // after the sync and after the deletion
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("refreshes the check-in although the workouts failed", async () => {
      const importWorkouts = jest.fn().mockRejectedValue(new Error("Server unavailable"));
      const { source, api, onSynced } = night({ importWorkouts });
      await renderCard(source, memoryState({ ...CONNECTED, [CHOSEN]: "true" }), api, onSynced);
      expect(await screen.findByRole("alert")).toHaveTextContent("Server unavailable");
      expect(onSynced).toHaveBeenCalledTimes(1);
    });

    it("says calmly that only sleep failed", async () => {
      const { source, api } = night({
        importNights: jest.fn().mockRejectedValue(new Error("Down")),
        importWorkouts: jest.fn().mockResolvedValue({ created: 2, updated: 0 }),
      });
      await renderCard(source, memoryState({ ...CONNECTED, [CHOSEN]: "true" }), api);
      expect(
        await screen.findByText("2 new workouts. Sleep and recovery could not be synced this time."),
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  describe("while the app is closed", () => {
    const CONNECTED = { "buddy-coach.health.apple_health.connected": "true" };
    const CHOSEN = "buddy-coach.health.apple_health.background";
    const toggle = () => screen.getByRole("switch", { name: "Sync while the app is closed" });
    const change = (on: boolean) => fireEvent(toggle(), "valueChange", on);

    it("is off until switched on, says what is not guaranteed, and can be switched off", async () => {
      const source = fakeSource();
      const state = memoryState(CONNECTED);
      await renderCard(source, state);
      await screen.findByText("0 new workouts.");
      expect(toggle().props.value).toBe(false);
      expect(toggle().props.accessibilityHint).toMatch(/no fixed time/);
      expect(source.allowBackground).not.toHaveBeenCalled();

      await change(true);
      expect(await screen.findByText(/^Your iPhone must be unlocked/)).toBeTruthy();
      expect(toggle().props.value).toBe(true);
      expect(await state.get(CHOSEN)).toBe("true");

      await change(false);
      await waitFor(() => expect(toggle().props.value).toBe(false));
      expect(await state.get(CHOSEN)).toBeNull();
      expect(source.unwatch).toHaveBeenCalled();
    });

    it("stays off with the reason when the phone refuses", async () => {
      const source = { ...fakeSource(), platform: "health_connect" as const };
      (source.allowBackground as jest.Mock).mockResolvedValue(false);
      await renderCard(source, memoryState({ "buddy-coach.health.health_connect.connected": "true" }));
      await screen.findByText("0 new workouts.");
      await change(true);
      expect(await screen.findByText(/^Nothing is read while the app is closed: Health Connect/)).toBeTruthy();
      expect(toggle().props.value).toBe(false);
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("shows on opening whether the phone still allows it", async () => {
      const source = fakeSource();
      (source.canReadInBackground as jest.Mock).mockResolvedValueOnce(false);
      await renderCard(source, memoryState({ ...CONNECTED, [CHOSEN]: "true" }));
      expect(await screen.findByText(/^Nothing is read while the app is closed/)).toBeTruthy();
      expect(toggle().props.value).toBe(false);
    });
  });

  it("forgets the connection and the choices at logout, so the next account starts without them", async () => {
    const keys = ["connected", "recovery", "background"].map((name) => `buddy-coach.health.apple_health.${name}`);
    for (const key of keys) await AsyncStorage.setItem(key, "true");
    await render(<App {...appProps(fakeApi(), true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Log out" }));
    await waitFor(async () => expect(await Promise.all(keys.map((k) => AsyncStorage.getItem(k)))).toEqual([null, null, null]));
  });
});
