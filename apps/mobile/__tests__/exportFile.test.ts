jest.unmock("../src/lib/exportFile");

const mockList = jest.fn<unknown[], []>(() => []);
const mockIsAvailableAsync = jest.fn(async () => true);
const mockShareAsync = jest.fn<Promise<void>, [string, unknown?]>(async () => undefined);
const mockCreatedFiles: Array<{
  uri: string;
  name: string;
  exists: boolean;
  create: jest.Mock;
  write: jest.Mock;
  delete: jest.Mock;
}> = [];

jest.mock("expo-file-system", () => {
  class MockFile {
    readonly uri: string;
    readonly name: string;
    exists = false;
    create = jest.fn(() => {
      this.exists = true;
    });
    write = jest.fn(async () => undefined);
    delete = jest.fn(() => {
      this.exists = false;
    });

    constructor(dirOrUri: { uri?: string } | string, name?: string) {
      if (name !== undefined) {
        const base = typeof dirOrUri === "string" ? dirOrUri : (dirOrUri.uri ?? "file:///cache");
        this.name = name;
        this.uri = `${base.replace(/\/+$/, "")}/${name}`;
      } else {
        const uri = typeof dirOrUri === "string" ? dirOrUri : (dirOrUri.uri ?? "");
        this.uri = uri;
        this.name = uri.split("/").pop() ?? "";
      }
      mockCreatedFiles.push(this);
    }
  }
  return {
    File: MockFile,
    Paths: {
      cache: {
        uri: "file:///cache",
        list: () => mockList(),
      },
    },
  };
});

jest.mock("expo-sharing", () => ({
  isAvailableAsync: () => mockIsAvailableAsync(),
  shareAsync: (uri: string, options?: unknown) => mockShareAsync(uri, options),
}));

import { File } from "expo-file-system";

import { cleanupStaleExports, saveAndShareFile } from "../src/lib/exportFile";

beforeEach(() => {
  mockCreatedFiles.length = 0;
  mockList.mockReset().mockReturnValue([]);
  mockIsAvailableAsync.mockReset().mockResolvedValue(true);
  mockShareAsync.mockReset().mockResolvedValue(undefined);
});

describe("cleanupStaleExports", () => {
  it("removes only leftover files buddy-coach exported", async () => {
    const stale = new File("file:///cache", "buddy-coach-export-2026-12-01.zip");
    const other = new File("file:///cache", "photo-cache.jpg");
    const plan = new File("file:///cache", "buddy-coach-week-2026-12-28.ics");
    const workout = new File("file:///cache", "buddy-coach-2026-12-30-tempo.zwo");
    const folder = { name: "buddy-coach-export-dir.zip", delete: jest.fn() };
    mockList.mockReturnValue([stale, other, plan, workout, folder]);

    await cleanupStaleExports();

    expect(stale.delete).toHaveBeenCalledTimes(1);
    expect(plan.delete).toHaveBeenCalledTimes(1);
    expect(workout.delete).toHaveBeenCalledTimes(1);
    expect(other.delete).not.toHaveBeenCalled();
    expect(folder.delete).not.toHaveBeenCalled();
  });

  it("never throws when listing or deleting fails", async () => {
    const bad = new File("file:///cache", "buddy-coach-export-2026-12-01.zip");
    (bad.delete as unknown as jest.Mock).mockImplementation(() => {
      throw new Error("locked");
    });
    const good = new File("file:///cache", "buddy-coach-export-2026-12-02.zip");
    mockList.mockReturnValue([bad, good]);

    await expect(cleanupStaleExports()).resolves.toBeUndefined();
    expect(good.delete).toHaveBeenCalledTimes(1);

    mockList.mockImplementation(() => {
      throw new Error("unreadable");
    });
    await expect(cleanupStaleExports()).resolves.toBeUndefined();
  });
});

describe("saveAndShareFile", () => {
  it("sweeps stale exports, writes the ZIP to cache, shares it and keeps it for the receiving app", async () => {
    const stale = new File("file:///cache", "buddy-coach-export-2026-12-01.zip");
    stale.exists = true;
    mockList.mockReturnValue([stale]);
    const zip = new Blob(["PK\x03\x04"], { type: "application/zip" });

    const shared = await saveAndShareFile(zip, "buddy-coach-export-2026-12-26.zip");

    expect(shared).toBe(true);
    expect(stale.delete).toHaveBeenCalledTimes(1);
    const written = mockCreatedFiles.find((file) => file.name === "buddy-coach-export-2026-12-26.zip");
    expect(written).toBeDefined();
    expect(written!.create).toHaveBeenCalledWith({ overwrite: true });
    expect(written!.write).toHaveBeenCalledTimes(1);
    expect(mockShareAsync).toHaveBeenCalledWith("file:///cache/buddy-coach-export-2026-12-26.zip", {
      mimeType: "application/zip",
      UTI: "public.zip-archive",
      dialogTitle: "buddy-coach-export-2026-12-26.zip",
    });
    // Must stay in cache after handoff so Android apps reading the content:// URI asynchronously succeed.
    expect(written!.delete).not.toHaveBeenCalled();
  });

  it.each([
    ["buddy-coach-week-2026-12-28.ics", "text/calendar", "com.apple.ical.ics"],
    ["buddy-coach-2026-12-30-tempo.zwo", "application/xml", "public.xml"],
  ] as const)("tells the share sheet what %s is", async (name, mimeType, UTI) => {
    await saveAndShareFile(new Blob(["x"]), name);
    expect(mockShareAsync).toHaveBeenCalledWith(`file:///cache/${name}`, { mimeType, UTI, dialogTitle: name });
  });

  it("returns false without writing when sharing is unavailable", async () => {
    mockIsAvailableAsync.mockResolvedValue(false);

    const shared = await saveAndShareFile(
      new Blob(["PK"], { type: "application/zip" }),
      "buddy-coach-export-2026-12-26.zip",
    );

    expect(shared).toBe(false);
    expect(mockCreatedFiles).toHaveLength(0);
    expect(mockShareAsync).not.toHaveBeenCalled();
  });

  it("deletes the temporary file and rethrows when writing or sharing fails", async () => {
    mockShareAsync.mockRejectedValue(new Error("share failed"));

    await expect(
      saveAndShareFile(new Blob(["PK"], { type: "application/zip" }), "buddy-coach-export-2026-12-26.zip"),
    ).rejects.toThrow("share failed");

    const written = mockCreatedFiles.find((file) => file.name === "buddy-coach-export-2026-12-26.zip");
    expect(written).toBeDefined();
    expect(written!.delete).toHaveBeenCalledTimes(1);
  });
});
