import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDefaultApi, SessionProvider, useSession, type CoachApi } from "./session";

function fakeApi(restored: boolean | Promise<boolean>): CoachApi {
  return {
    restoreSession: vi.fn(async () => restored),
    forgetAccessToken: vi.fn(),
    logout: vi.fn(async () => undefined),
  } as unknown as CoachApi;
}

function Status() {
  const { loggedIn, logout } = useSession();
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
    let answer: (value: boolean) => void = () => undefined;
    const api = fakeApi(new Promise<boolean>((resolve) => (answer = resolve)));
    render(
      <SessionProvider api={api}>
        <Status />
      </SessionProvider>,
    );

    expect(screen.queryByText(/signed/)).not.toBeInTheDocument();
    await act(async () => answer(true));
    expect(screen.getByText("signed in")).toBeInTheDocument();
    expect(api.restoreSession).toHaveBeenCalledOnce();
  });

  it("is signed out when the browser has no session", async () => {
    render(
      <SessionProvider api={fakeApi(false)}>
        <Status />
      </SessionProvider>,
    );
    expect(await screen.findByText("signed out")).toBeInTheDocument();
  });

  it("tells the other tabs on logout", async () => {
    const otherTab = new BroadcastChannel("buddy-coach-session");
    const heard = new Promise((resolve) => (otherTab.onmessage = (event) => resolve(event.data)));
    render(
      <SessionProvider api={fakeApi(true)}>
        <Status />
      </SessionProvider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Log out" }));
    await expect(heard).resolves.toBe("logout");
    otherTab.close();
    expect(await screen.findByText("signed out")).toBeInTheDocument();
  });

  it("logs out and forgets this tab's access token when another tab logs out", async () => {
    const api = fakeApi(true);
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
});
