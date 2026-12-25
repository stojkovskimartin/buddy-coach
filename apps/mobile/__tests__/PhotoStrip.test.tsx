import type { Photo } from "@buddy/api-client";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { Alert } from "react-native";

import { PhotoStrip } from "../src/components/PhotoStrip";
import { SessionProvider } from "../src/lib/session";
import { fakeApi } from "../test/fakeApi";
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
    expect(api.uploadPhoto).toHaveBeenCalledWith("meal", expect.any(Blob));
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
    for (const [kind, sent] of api.uploadPhoto.mock.calls) {
      expect(kind).toBe("progress");
      expect(sent).toBe(image);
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
});
