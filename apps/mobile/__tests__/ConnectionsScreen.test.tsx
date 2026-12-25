import { fireEvent, render, screen } from "@testing-library/react-native";
import { Alert } from "react-native";

import App from "../App";
import { account, appProps, fakeApi } from "../test/fakeApi";

async function openConnections(api: ReturnType<typeof fakeApi>) {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: "Connect" }));
}

afterEach(() => jest.restoreAllMocks());

describe("ConnectionsScreen", () => {
  it("shows where data comes from and each account's state", async () => {
    const api = fakeApi({
      workoutSources: jest.fn().mockResolvedValue([{ source: "fit_file", workouts: 1, last_at: "2026-11-18T07:00:00Z" }]),
      weightSources: jest.fn().mockResolvedValue([{ source: "withings", weights: 12, last_at: "2026-11-19T06:00:00Z" }]),
      integrations: jest.fn().mockResolvedValue([
        account({ provider: "withings", kinds: ["weights"], imports: ["weights"] }),
        account({ available: false, connected: false, status: "not_connected" }),
      ]),
    });
    await openConnections(api);

    expect(await screen.findByText(/1 workout, latest/)).toBeTruthy();
    expect(screen.getByText(/12 weights, latest/)).toBeTruthy();
    expect(screen.getByText("Connected")).toBeTruthy();
    expect(screen.getByText("Not set up on this server yet")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sync WHOOP now" })).toBeNull();
  });

  it("syncs, and disconnects after confirming", async () => {
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([account()]),
      syncIntegration: jest.fn().mockResolvedValue({ synced: true, last_sync_at: null, created: 2, updated: 0, skipped: 0 }),
    });
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await openConnections(api);

    await fireEvent.press(await screen.findByRole("button", { name: "Sync WHOOP now" }));
    expect(await screen.findByText("2 new workouts.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Disconnect WHOOP" }));
    expect(api.disconnectIntegration).toHaveBeenCalledWith("whoop");
    expect(api.integrations).toHaveBeenCalledTimes(3); // shown, after sync, after disconnect
  });

  it("offers sleep and recovery, counts them as entries and says when WHOOP must allow them", async () => {
    const kinds = ["workouts", "recovery"] as const;
    const whoop = account({ kinds: [...kinds], imports: [...kinds], needs_permission: ["recovery"] });
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([whoop]),
      syncIntegration: jest.fn().mockResolvedValue({ synced: true, last_sync_at: null, created: 2, updated: 0, skipped: 0 }),
    });
    await openConnections(api);

    expect(await screen.findByText(/WHOOP has to allow sleep and recovery too/)).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Import sleep and recovery from WHOOP" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Sync WHOOP now" }));
    expect(await screen.findByText("2 new entries.")).toBeTruthy();
  });

  it("shows a failed sync", async () => {
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([account()]),
      syncIntegration: jest.fn().mockRejectedValue(new Error("WHOOP could not answer right now.")),
    });
    await openConnections(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Sync WHOOP now" }));
    expect(await screen.findByText("WHOOP could not answer right now.")).toBeTruthy();
  });

  it("switches what to import and says when syncing is paused", async () => {
    const api = fakeApi({ integrations: jest.fn().mockResolvedValue([account()]) });
    await openConnections(api);

    const toggle = await screen.findByLabelText("Import workouts from WHOOP");
    await fireEvent(toggle, "valueChange", false);

    expect(api.setIntegrationImports).toHaveBeenCalledWith("whoop", []);
    expect(await screen.findByText("Nothing chosen: syncing is paused.")).toBeTruthy();
  });

  it("says that an account syncs by itself only when it does", async () => {
    const auto_sync = { every_hours: 6, active_days: 14 };
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([
        account({ auto_sync }),
        account({ provider: "polar", auto_sync, imports: [] }),
        account({ provider: "withings", auto_sync: null }),
        account({ provider: "withings", auto_sync, imports: ["recovery"], needs_permission: ["recovery"] }),
      ]),
    });
    await openConnections(api);
    expect(await screen.findAllByText(/^Syncs by itself about every 6 hours/)).toHaveLength(1);
  });

  it("shows the sync history when asked", async () => {
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([account({ status: "error", last_error: "provider_error" })]),
      integrationRuns: jest.fn().mockResolvedValue([
        {
          started_at: "2026-11-19T07:00:00Z",
          trigger: "manual",
          outcome: "failed",
          created: 0,
          updated: 0,
          skipped: 0,
          error_code: "provider_error",
        },
      ]),
    });
    await openConnections(api);
    expect(await screen.findByText(/^Last sync failed/)).toBeTruthy();
    expect(api.integrationRuns).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "Sync history of WHOOP" }));

    expect(await screen.findByText(/Sync now · failed: the service did not answer as expected$/)).toBeTruthy();
    expect(api.integrationRuns).toHaveBeenCalledWith("whoop");
  });

  it("asks to sign in again on the web and explains unavailable sources", async () => {
    const api = fakeApi({
      integrations: jest.fn().mockResolvedValue([account({ status: "needs_reauth", connected: false })]),
    });
    await openConnections(api);

    expect(await screen.findByText(/Sign in again in the web app/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Sync WHOOP now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect WHOOP" })).toBeTruthy();
    expect(screen.getByText(/Strava's API terms forbid using its data with AI/)).toBeTruthy();
  });
});
