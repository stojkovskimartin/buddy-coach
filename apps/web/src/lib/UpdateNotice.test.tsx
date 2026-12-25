import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { I18nProvider } from "../i18n";
import { reloadPage } from "./reload";
import { CHECK_EVERY_MS, UpdateNotice } from "./UpdateNotice";

vi.mock("./reload", () => ({ reloadPage: vi.fn() }));

const page = (script: string) => `<!doctype html><script type="module" crossorigin src="${script}"></script>`;
const answer = (html: string, ok = true) => vi.fn(async () => ({ ok, text: async () => html }) as Response);

let now = 0;
let running: HTMLScriptElement;

beforeEach(() => {
  now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  running = document.createElement("script");
  running.setAttribute("type", "module");
  running.setAttribute("src", "/assets/index-old.js");
  document.head.append(running);
});
afterEach(() => {
  running.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(reloadPage).mockClear();
});

function show(fetchMock: ReturnType<typeof answer>) {
  vi.stubGlobal("fetch", fetchMock);
  render(
    <I18nProvider locale="en">
      <UpdateNotice />
    </I18nProvider>,
  );
}

/** The tab is shown again; ends once an answer (if asked for) has been read. */
const showTab = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
const notice = () => screen.queryByText(/^A new version of Buddy Coach is ready/);

it("offers to reload when the server has another version, and never reloads by itself", async () => {
  const fetchMock = answer(page("/assets/index-new.js"));
  show(fetchMock);
  expect(fetchMock).not.toHaveBeenCalled(); // a page just loaded is the newest
  await showTab();
  await waitFor(() => expect(notice()).toBeInTheDocument());
  expect(fetchMock).toHaveBeenCalledWith("/", { cache: "no-store", credentials: "omit" });
  expect(reloadPage).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reload" }));
  expect(reloadPage).toHaveBeenCalledTimes(1);
});

it("stays away for a version put off, and comes back for the next one", async () => {
  const fetchMock = answer(page("/assets/index-new.js"));
  show(fetchMock);
  await showTab();
  await userEvent.click(await screen.findByRole("button", { name: "Not now" }));
  expect(notice()).not.toBeInTheDocument();
  now += CHECK_EVERY_MS;
  await showTab();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(notice()).not.toBeInTheDocument();
  fetchMock.mockImplementation(answer(page("/assets/index-newer.js")));
  now += CHECK_EVERY_MS;
  await showTab();
  await waitFor(() => expect(notice()).toBeInTheDocument());
});

it("asks at most once in a quarter of an hour", async () => {
  const fetchMock = answer(page("/assets/index-old.js"));
  show(fetchMock);
  await showTab();
  await showTab();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  now += CHECK_EVERY_MS;
  await showTab();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each([
  ["the same version", answer(page("/assets/index-old.js"))],
  ["another page (a hotel's login)", answer("<html><script src=\"/hotel.js\"></script></html>")],
  ["a server error", answer(page("/assets/index-new.js"), false)],
  ["no answer", vi.fn(async (): Promise<Response> => Promise.reject(new TypeError("Failed to fetch")))],
])("says nothing after %s", async (_, fetchMock) => {
  show(fetchMock);
  await showTab();
  expect(fetchMock).toHaveBeenCalled();
  expect(notice()).not.toBeInTheDocument();
});

it("does not ask in development, where the script has no version", async () => {
  running.setAttribute("src", "/src/main.tsx");
  const fetchMock = answer(page("/assets/index-new.js"));
  show(fetchMock);
  await showTab();
  expect(fetchMock).not.toHaveBeenCalled();
});
