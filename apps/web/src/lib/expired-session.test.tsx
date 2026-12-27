import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import { RESTORING_DELAY_MS } from "./Restoring";
import type { CoachApi } from "./session";
import { afterLogin } from "./ToLogin";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** The server for the app's real API client: `valid` says whether the session still is. */
function server() {
  const state = { valid: true, logoutAnswer: Promise.resolve() };
  const token = { access_token: "a", expires_in: 900, status: "ok" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string) => {
      const path = new URL(typeof input === "string" ? input : input.url).pathname.replace("/api/v1/", "");
      if (path === "auth/web/login") {
        state.valid = true;
        return json(200, token);
      }
      if (path === "auth/web/session/logout") {
        state.valid = false; // what the page still loads is refused from here on
        await state.logoutAnswer;
        return new Response(null, { status: 204 });
      }
      if (path.startsWith("privacy/consents/")) state.valid = false; // ended just before this call
      if (!state.valid) return json(401, { code: "unauthenticated", detail: "No session." });
      if (path === "auth/web/session/refresh") return json(200, token);
      if (path === "privacy/consents") {
        const given = { purpose: "health_data", granted: true, current: true, changed_at: null };
        return json(200, { consents: [given], ai_recipient: "none" });
      }
      if (path === "users/me/mfa") return json(200, { totp: false, recovery_codes_left: 0 });
      if (path === "food-recognition/status") return json(200, { enabled: false, provider_label: null });
      return json(500, { code: "internal_error", detail: "Not part of this test." });
    }),
  );
  return state;
}

async function logIn() {
  await userEvent.type(await screen.findByLabelText("Email"), "ana@example.com");
  await userEvent.type(screen.getByLabelText("Password"), "long-password-1");
  await userEvent.click(screen.getByRole("button", { name: "Log in" }));
}

afterEach(() => vi.unstubAllGlobals());

describe("a session the server ended", () => {
  it("is said on the login page, and logging in goes back to the page", async () => {
    const state = server();
    window.history.pushState(null, "", "/settings");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    await userEvent.click(await screen.findByRole("switch", { name: /health data/ })); // asks first
    await userEvent.click(screen.getByRole("button", { name: "Withdraw consent" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Your session has ended. Log in again");
    expect(window.location.pathname).toBe("/login");
    expect(window.localStorage).toHaveLength(0);
    expect(window.sessionStorage).toHaveLength(0);

    await logIn();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/settings");

    // The user's own logout says nothing and starts afresh, also when a call is refused before
    // the logout is answered.
    let answer: () => void = () => undefined;
    state.logoutAnswer = new Promise((resolve) => (answer = resolve));
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await userEvent.click(screen.getByRole("link", { name: "Food" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(window.location.pathname).toBe("/food"); // not thrown out by the refused calls
    answer();
    await screen.findByLabelText("Email");
    expect(screen.queryByText(/session has ended/)).not.toBeInTheDocument();
    await logIn();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
  });

  it("does not reopen the last page after logout, Back and a full reload", async () => {
    const state = server();
    window.history.pushState(null, "", "/settings");
    const first = render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    await screen.findByLabelText("Email");
    expect(window.sessionStorage.getItem("buddy-leaving")).toBe("1");
    first.unmount();

    // Back lands on /settings and a full reload creates a fresh app instance.
    state.valid = false;
    window.history.pushState(null, "", "/settings");
    render(<App />);
    await screen.findByLabelText("Email");
    expect(window.location.pathname).toBe("/login");

    await logIn();
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(window.sessionStorage.getItem("buddy-leaving")).toBeNull();
  });

  it("clears a stale logout flag when the server ends the session", async () => {
    server();
    window.sessionStorage.setItem("buddy-leaving", "1");
    window.history.pushState(null, "", "/settings");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Settings" });

    await userEvent.click(await screen.findByRole("switch", { name: /health data/ }));
    await userEvent.click(screen.getByRole("button", { name: "Withdraw consent" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Your session has ended. Log in again");
    expect(window.sessionStorage.getItem("buddy-leaving")).toBeNull();

    await logIn();
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/settings");
  });

  it("leads only to pages of this app", () => {
    expect(afterLogin({ from: "/food?day=2026-11-18" })).toBe("/food?day=2026-11-18");
    for (const from of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "food", "", "/login", 7]) {
      expect(afterLogin({ from }), String(from)).toBe("/");
    }
    for (const state of [null, undefined, "x", {}]) expect(afterLogin(state)).toBe("/");
  });
});

describe("while the session is restored", () => {
  it("shows and announces a loading state after a moment, never the login page", async () => {
    vi.useFakeTimers();
    try {
      let answer: (value: "active") => void = () => undefined;
      const restoreSession = vi.fn(() => new Promise<"active">((resolve) => (answer = resolve)));
      const never = () => new Promise(() => undefined);
      const api = { restoreSession, getConsents: never, getProfile: never, logout: never } as unknown as CoachApi;
      window.history.pushState(null, "", "/food");
      render(<App api={api} />);
      const status = screen.getByRole("status");
      expect(status).toBeEmptyDOMElement();
      await act(async () => vi.advanceTimersByTimeAsync(RESTORING_DELAY_MS - 1));
      expect(status).toBeEmptyDOMElement(); // a quick answer flashes nothing
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(status).toHaveTextContent("Loading…");
      expect(screen.queryByLabelText("Email")).not.toBeInTheDocument();
      await act(async () => answer("active"));
      expect(screen.getByRole("navigation", { name: "Main" })).toBeInTheDocument();
      expect(screen.getByRole("progressbar", { name: "Loading" })).toBeInTheDocument(); // the consents
    } finally {
      vi.useRealTimers();
    }
  });
});
