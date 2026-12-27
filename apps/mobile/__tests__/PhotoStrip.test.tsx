import { ApiError, NetworkError, type Photo } from "@buddy/api-client";
import { act, fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import { PhotoStrip } from "../src/components/PhotoStrip";
import { SessionProvider } from "../src/lib/session";
import { fakeApi } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";
import { renderWithI18n } from "../test/renderWithI18n";

const { pickPhoto } = jest.requireMock("../src/lib/photos");

const PHOTO = { id: "p1", kind: "meal", day: "2026-11-19", width: 1280, height: 960, created_at: "2026-11-19T12:00:00Z" } as Photo;

async function show(api: ReturnType<typeof fakeApi>, props: Partial<Parameters<typeof PhotoStrip>[0]> = {}) {
  await renderWithI18n(
    <SessionProvider createApi={() => api} restore={async () => true}>
      <PhotoStrip kind="meal" title="Meal photos" one="meal photo" range={{ from: "2026-11-19", to: "2026-11-19" }} {...props} />
    </SessionProvider>,
  );
}

afterEach(() => jest.restoreAllMocks());

describe("PhotoStrip", () => {
  it("lists the photos of a kind and day, and uploads one taken with the camera", async () => {
    const api = fakeApi();
    await show(api);
    expect(api.listPhotos).toHaveBeenCalledWith({ kind: "meal", from: "2026-11-19", to: "2026-11-19" });

    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));

    expect(pickPhoto).toHaveBeenCalledWith("camera");
    expect(api.uploadPhoto).toHaveBeenCalledWith("meal", expect.any(Blob), expect.any(String));
    expect(api.listPhotos).toHaveBeenCalledTimes(2);
  });

  it("uploads nothing when the picker is cancelled, and shows a refused permission", async () => {
    const api = fakeApi();
    await show(api);
    pickPhoto.mockResolvedValueOnce(null);
    await fireEvent.press(await screen.findByRole("button", { name: "Choose from photos" }));
    expect(api.uploadPhoto).not.toHaveBeenCalled();

    pickPhoto.mockRejectedValueOnce(new Error("Photo access is off for Buddy Coach."));
    await fireEvent.press(screen.getByRole("button", { name: "Choose from photos" }));
    expect(await screen.findByText("Photo access is off for Buddy Coach.")).toBeTruthy();
  });

  it("keeps a photo whose upload failed for Try again, without picking it again", async () => {
    const image = new Blob(["mine"], { type: "image/jpeg" });
    const api = fakeApi({ uploadPhoto: jest.fn().mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("still offline")).mockResolvedValue(PHOTO) });
    await show(api, { kind: "progress" });
    pickPhoto.mockClear();
    pickPhoto.mockResolvedValueOnce(image);
    await fireEvent.press(await screen.findByRole("button", { name: "Choose from photos" }));
    expect(await screen.findByText("offline")).toBeTruthy();

    pickPhoto.mockResolvedValueOnce(null); // cancelled: the kept one stays, and why
    await fireEvent.press(screen.getByRole("button", { name: "Take a photo" }));
    expect(screen.getByText("offline")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("still offline")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
    expect(pickPhoto).toHaveBeenCalledTimes(2);
    expect(api.uploadPhoto).toHaveBeenCalledTimes(3);
    const firstId = api.uploadPhoto.mock.calls[0]![2];
    expect(typeof firstId).toBe("string");
    for (const [kind, sent, id] of api.uploadPhoto.mock.calls) {
      expect(kind).toBe("progress");
      expect(sent).toBe(image);
      expect(id).toBe(firstId);
    }
  });

  it("forgets the failed photo when another one is uploaded or the buttons go", async () => {
    const failing = () => jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(PHOTO);
    await show(fakeApi({ uploadPhoto: failing() }));
    const take = async () => fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    await take();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    await take();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());

    await screen.unmount();
    await show(fakeApi({ uploadPhoto: failing() }));
    await take();
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    await screen.unmount();
    await show(fakeApi());
    await screen.findByRole("button", { name: "Take a photo" });
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  describe("a failed photo of the evening", () => {
    const failing = () => jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(PHOTO);
    const again = () => screen.queryByRole("button", { name: "Try again" });
    async function evening(kind: "progress" | "avatar") {
      setPhoneDate(new Date(2026, 10, 19, 21, 0));
      const back = watchForeground();
      const api = fakeApi({ uploadPhoto: failing() });
      await show(api, { kind });
      await fireEvent.press(await screen.findByRole("button", { name: /^Take a/ }));
      expect(await screen.findByText("offline")).toBeTruthy();
      await back(); // the same evening
      expect(again()).toBeTruthy();
      jest.setSystemTime(new Date(2026, 10, 20, 7, 30));
      return { api, back };
    }
    afterEach(() => jest.useRealTimers());

    it("is gone when the app comes back the next morning, and says why", async () => {
      const { back } = await evening("progress");
      await back();
      expect(again()).toBeNull();
      expect(screen.getByText(/is of another day, so it was dropped/)).toBeTruthy();
    });

    it("is not filed under the new day on a screen left open", async () => {
      const { api } = await evening("progress");
      await fireEvent.press(again()!);
      expect(api.uploadPhoto).toHaveBeenCalledTimes(1);
      expect(again()).toBeNull();
      expect(screen.getByText(/is of another day, so it was dropped/)).toBeTruthy();
    });

    it("stays when it is the profile picture, which has no day", async () => {
      const { api, back } = await evening("avatar");
      await back();
      await fireEvent.press(again()!);
      expect(api.uploadPhoto).toHaveBeenCalledTimes(2);
    });
  });

  it("sends a failed photo once when Try again is tapped twice", async () => {
    const api = fakeApi({ uploadPhoto: jest.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(PHOTO) });
    await show(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    const button = await screen.findByRole("button", { name: "Try again" });
    await act(async () => {
      void fireEvent.press(button);
      void fireEvent.press(button);
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(api.uploadPhoto).toHaveBeenCalledTimes(2); // the failed one and one more
  });

  it("opens a photo and deletes it after confirming", async () => {
    const api = fakeApi({ listPhotos: jest.fn().mockResolvedValue([PHOTO]) });
    jest.spyOn(Alert, "alert").mockImplementation((_t, _m, buttons) => buttons?.[1]?.onPress?.());
    await show(api);

    await fireEvent.press(await screen.findByRole("button", { name: "Open meal photo from 19 Nov 2026" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Delete photo" }));

    expect(api.photoImage).toHaveBeenCalledWith("p1", "full");
    expect(api.deletePhoto).toHaveBeenCalledWith("p1");
  });

  it("says when a photo cannot be loaded, and offers no adding on past days", async () => {
    const api = fakeApi({
      listPhotos: jest.fn().mockResolvedValue([PHOTO]),
      photoImage: jest.fn().mockRejectedValue(new Error("gone")),
    });
    await show(api, { canAdd: false });
    expect(await screen.findByLabelText("Meal photos from 19 Nov 2026 (could not be loaded)")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take a photo" })).toBeNull();
  });

  it.each([
    ["daily quota", new ApiError(429, "photo_quota_exceeded", "At most 20 meal photos per day. Try again tomorrow.")],
    ["invalid photo", new ApiError(422, "validation_failed", "The photo has too many pixels.", undefined, undefined, "photo_too_many_pixels")],
    ["oversized file", new ApiError(413, "payload_too_large", "The file can be at most 10 MB.")],
  ])("hides Try again when the server refuses the upload permanently (%s)", async (_label, err) => {
    const api = fakeApi({ uploadPhoto: jest.fn().mockRejectedValueOnce(err) });
    await show(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    expect(await screen.findByText(err.message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("clears a kept failed photo when a newer upload hits a permanent error", async () => {
    const permanent = new ApiError(429, "photo_quota_exceeded", "At most 20 meal photos per day. Try again tomorrow.");
    const api = fakeApi({
      uploadPhoto: jest.fn().mockRejectedValueOnce(new NetworkError(new TypeError("offline"))).mockRejectedValueOnce(permanent),
    });
    await show(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Choose from photos" }));
    expect(await screen.findByText(permanent.message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it.each([
    ["rate limit", new ApiError(429, "too_many_attempts", "Too many attempts.")],
    ["server error", new ApiError(500, "internal_error", "Something went wrong.")],
    ["network failure", new NetworkError(new TypeError("offline"))],
  ])("keeps Try again for retryable upload errors (%s)", async (_label, err) => {
    const api = fakeApi({ uploadPhoto: jest.fn().mockRejectedValueOnce(err).mockResolvedValue(PHOTO) });
    await show(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
    expect(api.uploadPhoto).toHaveBeenCalledTimes(2);
  });

  it("reuses the same upload id on Try again and generates a new one for a newly picked photo", async () => {
    const api = fakeApi({
      uploadPhoto: jest.fn()
        .mockRejectedValueOnce(new NetworkError(new TypeError("offline")))
        .mockResolvedValueOnce(PHOTO)
        .mockResolvedValueOnce(PHOTO),
    });
    await show(api);
    await fireEvent.press(await screen.findByRole("button", { name: "Take a photo" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());

    await fireEvent.press(screen.getByRole("button", { name: "Choose from photos" }));
    await waitFor(() => expect(api.uploadPhoto).toHaveBeenCalledTimes(3));
    const [firstId, retryId, nextId] = api.uploadPhoto.mock.calls.map((c) => c[2]);
    expect(retryId).toBe(firstId);
    expect(nextId).not.toBe(firstId);
  });
});
