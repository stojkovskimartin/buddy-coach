import { describe, expect, it } from "vitest";

import { autoSyncText, importText, runText, syncText, syncedData } from "./connections";
import { SHARED_TEXT } from "./i18n";

describe("importText", () => {
  it("counts new and updated workouts", () => {
    expect(importText({ created: 1, updated: 0 })).toBe("1 new workout");
    expect(importText({ created: 0, updated: 2 })).toBe("0 new workouts, 2 updated");
  });

  it("says how many were skipped because they were deleted earlier", () => {
    expect(importText({ created: 0, updated: 1, skipped: 2 })).toBe(
      "0 new workouts, 1 updated, 2 skipped (deleted earlier)",
    );
    expect(importText({ created: 1, updated: 0, skipped: 0 })).toBe("1 new workout");
  });
});

describe("syncText", () => {
  it("counts weights or workouts and explains a skipped or empty sync", () => {
    expect(syncText({ synced: true, created: 1, updated: 0 }, "weight")).toBe("1 new weight");
    expect(syncText({ synced: true, created: 3, updated: 2 }, "workout")).toBe("3 new workouts, 2 updated");
    expect(syncText({ synced: true, created: 0, updated: 0 }, "weight")).toBe("No new weights");
    expect(syncText({ synced: false, created: 0, updated: 0 }, "workout")).toMatch(/10 minutes/);
  });
});

describe("a sync without the sleep", () => {
  const partly = { synced: true, created: 3, updated: 0, missing: ["recovery"] } as const;

  it("counts what came in and says what did not", () => {
    expect(syncText(partly, "entry")).toBe("3 new entries. Sleep and recovery did not come in; try again later");
    expect(syncText({ ...partly, created: 0 }, "entry")).toMatch(/^No new entries\. Sleep/);
    expect(SHARED_TEXT.mk.syncText(partly, "entry")).toBe(
      "3 нови записи. Сонот и закрепнувањето не стигнаа; обиди се подоцна",
    );
    expect(SHARED_TEXT.mk.syncText({ ...partly, created: 0 }, "entry")).toMatch(/^Нема нови записи\. Сонот/);
  });
});

describe("syncedData", () => {
  it("counts one kind by its name and nights with others as entries", () => {
    expect(syncedData(["weights"])).toBe("weight");
    expect(syncedData(["workouts"])).toBe("workout");
    expect(syncedData(["workouts", "recovery"])).toBe("entry");
    expect(syncText({ synced: true, created: 1, updated: 0 }, "entry")).toBe("1 new entry");
    expect(syncText({ synced: true, created: 0, updated: 0 }, "entry")).toBe("No new entries");
  });
});

describe("runText", () => {
  const run = { trigger: "manual", outcome: "ok", created: 3, updated: 1, skipped: 0, error_code: null } as const;

  it("counts a finished sync and names what started it", () => {
    expect(runText(run)).toBe("Sync now · 3 new, 1 updated, 0 skipped");
    expect(runText({ ...run, trigger: "connect" })).toMatch(/^On connecting · /);
    expect(runText({ ...run, trigger: "auto" })).toMatch(/^Automatic · 3 new/);
    expect(SHARED_TEXT.mk.runText({ ...run, trigger: "auto" })).toMatch(/^Автоматски · 3 нови/);
  });

  it("says why a sync failed by its code only", () => {
    expect(runText({ ...run, outcome: "failed", error_code: "provider_error" })).toBe(
      "Sync now · failed: the service did not answer as expected",
    );
    expect(runText({ ...run, outcome: "failed", error_code: "internal_error" })).toBe(
      "Sync now · failed: an error on our side",
    );
    expect(runText({ ...run, outcome: "reauth", error_code: "reconnect_required" })).toBe(
      "Sync now · refused: sign in again",
    );
  });
});

describe("autoSyncText", () => {
  it("says how often, for whom, in both languages", () => {
    expect(autoSyncText({ every_hours: 6, active_days: 14 })).toBe(
      "Syncs by itself about every 6 hours if you used Buddy Coach in the last 14 days.",
    );
    expect(autoSyncText({ every_hours: 1, active_days: 3 })).toMatch(/about every hour if/);
    const mk = SHARED_TEXT.mk.autoSyncText;
    expect(mk({ every_hours: 6, active_days: 3 })).toBe(
      "Се синхронизира само, приближно на секои 6 часа, ако си го користел(а) Buddy Coach во последните 3 дена.",
    );
    expect(mk({ every_hours: 1, active_days: 3 })).toMatch(/на секој час,/);
    expect(mk({ every_hours: 21, active_days: 3 })).toMatch(/на секои 21 час,/);
  });
});
