import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SessionRestore } from "@buddy/api-client";

import { createDefaultApi, RESTORE_TIMEOUT_MS, SessionProvider, useSession, type CoachApi } from "./session";

function fakeApi(restored: SessionRestore | Promise<SessionRestore>): CoachApi {
  return {
    restoreSession: vi.fn(async () => restored),
    forgetAccessToken: vi.fn(),
    logout: vi.fn(async () => undefined),
  } as unknown as CoachApi;
}

function Status() {
  const { loggedIn, logout, restoreFailed, retrySession } = useSession();
  if (restoreFailed)
    return (
      <button type="button" disabled={restoreFailed === "retrying"} onClick={retrySession}>
        Retry
      </button>
    );
  return (
    <>
      <p>{loggedIn ? "signed in" : "signed out"}</p>
      <button type="button" onClick={() => void logout()}>
        Log out
      </button>
    </>
  );
}

afterEach(() => window.localStorage.clear());

describe("web session", () => {
  it("restores the session with a silent refresh on load and shows nothing until it answers", async () => {
    let answer: (value: SessionRestore) => void = () => undefined;
    const api = fakeApi(new Promise<SessionRestore>((resolve) => (answer = resolve)));
    render(
      <SessionProvider api={api}>
        <Status />
      </SessionProvider>,
    );

    expect(screen.queryByText(/signed/)).not.toBeInTheDocument();
    await act(async () => answer("active"));
    expect(screen.getByText("signed in")).toBeInTheDocument();
    expect(api.restoreSession).toHaveBeenCalledOnce();
  });

  it("is signed out when the browser has no session", async () => {
    render(
      <SessionProvider api={fakeApi("none")}>
        <Status />
      </SessionProvider>,
    );
    expect(await screen.findByText("signed out")).toBeInTheDocument();
  });

  it("is not signed out when the server cannot be reached, and asks again on retry", async () => {
    const api = fakeApi("unavailable");
    render(
      <SessionProvider api={api}>
        <Status />
      </SessionProvider>,
    );
    const retry = await screen.findByRole("button", { name: "Retry" });
    expect(screen.queryByText(/signed/)).not.toBeInTheDocument();

    vi.mocked(api.restoreSession).mockResolvedValueOnce("active");
    await userEvent.click(retry);
    expect(await screen.findByText("signed in")).toBeInTheDocument();
    expect(api.restoreSession).toHaveBeenCalledTimes(2);
  });

  it("counts a restore without an answer in time as unreachable", async () => {
    vi.useFakeTimers();
    try {
      render(
        <SessionProvider api={fakeApi(new Promise<SessionRestore>(() => undefined))}>
          <Status />
        </SessionProvider>,
      );
      await act(async () => vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS - 1));
      expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
      expect(screen.queryByText(/signed/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts a failed restore call as unreachable, not as signed out", async () => {
    const api = fakeApi("none");
    vi.mocked(api.restoreSession).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    render(
      <SessionProvider api={api}>
        <Status />
      </SessionProvider>,
    );
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("signed out")).not.toBeInTheDocument();
  });

  it("tells the other tabs on logout", async () => {
    const otherTab = new BroadcastChannel("buddy-coach-session");
    const heard = new Promise((resolve) => (otherTab.onmessage = (event) => resolve(event.data)));
    render(
      <SessionProvider api={fakeApi("active")}>
        <Status />
      </SessionProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Log out" }));
    await expect(heard).resolves.toBe("logout");
    otherTab.close();
    expect(await screen.findByText("signed out")).toBeInTheDocument();
  });

  it("logs out and forgets this tab's access token when another tab logs out", async () => {
    const api = fakeApi("active");
    render(
      <SessionProvider api={api} initiallyLoggedIn>
        <Status />
      </SessionProvider>,
    );
    expect(screen.getByText("signed in")).toBeInTheDocument();
    const otherTab = new BroadcastChannel("buddy-coach-session");
    otherTab.postMessage("logout");
    otherTab.close();
    expect(await screen.findByText("signed out")).toBeInTheDocument();
    expect(api.forgetAccessToken).toHaveBeenCalledOnce();
  });

  it("keeps no session in web storage and removes tokens an older version stored", () => {
    window.localStorage.setItem("buddy-coach.tokens", '{"refresh_token":"old"}');
    createDefaultApi(() => undefined);
    expect(window.localStorage.getItem("buddy-coach.tokens")).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("persists the logout flag across reloads and clears it on login", async () => {
    function LeavingStatus() {
      const { leaving, loggedIn, logout, login } = useSession();
      return (
        <>
          <p>{loggedIn ? "signed in" : "signed out"}</p>
          <p>{leaving ? "leaving" : "staying"}</p>
          <button type="button" onClick={() => void logout()}>
            Log out
          </button>
          <button type="button" onClick={() => void login("a@b.c", "long-password-1")}>
            Log in
          </button>
        </>
      );
    }
    const api = {
      ...fakeApi("none"),
      login: vi.fn(async () => ({ status: "ok" as const })),
    } as unknown as CoachApi;

    const first = render(
      <SessionProvider api={api} initiallyLoggedIn>
        <LeavingStatus />
      </SessionProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(await screen.findByText("leaving")).toBeInTheDocument();
    expect(window.sessionStorage.getItem("buddy-leaving")).toBe("1");
    first.unmount();

    // Reloading the tab keeps `leaving === true`.
    const second = render(
      <SessionProvider api={api}>
        <LeavingStatus />
      </SessionProvider>,
    );
    expect(await screen.findByText("signed out")).toBeInTheDocument();
    expect(screen.getByText("leaving")).toBeInTheDocument();

    // Logging in clears it.
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByText("staying")).toBeInTheDocument();
    expect(window.sessionStorage.getItem("buddy-leaving")).toBeNull();
    second.unmount();
  });

  it("sets the logout flag when another tab logs out while this tab is restoring", async () => {
    let answer: (value: SessionRestore) => void = () => undefined;
    const api = fakeApi(new Promise<SessionRestore>((resolve) => (answer = resolve)));
    function LeavingStatus() {
      const { leaving, loggedIn } = useSession();
      return (
        <>
          <p>{loggedIn ? "signed in" : "signed out"}</p>
          <p>{leaving ? "leaving" : "staying"}</p>
        </>
      );
    }
    render(
      <SessionProvider api={api}>
        <LeavingStatus />
      </SessionProvider>,
    );
    const otherTab = new BroadcastChannel("buddy-coach-session");
    otherTab.postMessage("logout");
    otherTab.close();
    expect(await screen.findByText("leaving")).toBeInTheDocument();
    expect(window.sessionStorage.getItem("buddy-leaving")).toBe("1");
    await act(async () => answer("active"));
    expect(screen.getByText("signed out")).toBeInTheDocument();
  });
});
