import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import { AccessibilityInfo, Platform } from "react-native";

import App from "../App";
import { ApiError } from "@buddy/api-client";

import { appProps, consents, fakeApi, reply } from "../test/fakeApi";

async function openCoach(api = fakeApi()) {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: "Coach" }));
  return api;
}

const SUGGESTION = { name: "Should I take creatine?" };

describe("CoachScreen", () => {
  afterEach(() => jest.restoreAllMocks());

  it("asks for the AI coach consent before anything can be sent", async () => {
    const api = await openCoach(fakeApi({ getConsents: jest.fn().mockResolvedValue(consents(false)) }));
    expect(await screen.findByRole("header", { name: "Allow the AI coach?" })).toBeTruthy();
    expect(screen.getByText(/to: Anthropic \(USA\)\./)).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText("Your message"), "hi");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(api.chat).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole("button", { name: "Not now" }));
    expect(screen.getByText("The coach stays off until you allow it.")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", { name: "Allow" }));
    expect(api.setConsent).toHaveBeenCalledWith("ai_coach", true);
    await waitFor(() => expect(api.chat).toHaveBeenCalledWith("hi", expect.any(String))); // typed meanwhile, sent after Allow
  });

  it("keeps a message refused for want of consent and sends it after Allow", async () => {
    const chat = jest
      .fn()
      .mockRejectedValueOnce(new ApiError(403, "consent_required", "This needs your consent."))
      .mockResolvedValue(reply());
    const api = await openCoach(
      fakeApi({
        chat,
        getConsents: jest.fn().mockResolvedValueOnce(consents()).mockResolvedValue(consents(false)),
      }),
    );
    await fireEvent.changeText(await screen.findByLabelText("Your message"), "What after intervals?");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));

    const allow = await screen.findByRole("button", { name: "Allow" });
    expect(screen.getByLabelText("Your message").props.value).toBe("What after intervals?");
    await fireEvent.press(allow);
    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(api.chat).toHaveBeenCalledTimes(2);
    expect(api.chat).toHaveBeenLastCalledWith("What after intervals?", expect.any(String));
    expect(screen.getAllByText("What after intervals?")).toHaveLength(1);
    expect(screen.queryByText(/Could not reach your coach/)).toBeNull();
    expect(screen.getByLabelText("Your message").props.value).toBe("");
  });

  it("sends a trimmed message and shows the reply with the specialist", async () => {
    jest.replaceProperty(Platform, "OS", "ios");
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const api = await openCoach();
    await fireEvent.changeText(screen.getByLabelText("Your message"), "  What after intervals?  ");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(screen.getByText("Nutrition")).toBeTruthy();
    expect(api.chat).toHaveBeenCalledWith("What after intervals?", expect.any(String));
    expect(announce).toHaveBeenCalledWith("Eat 30 g protein after training.");
  });

  it("sends only once on a double tap", async () => {
    let resolve: (value: unknown) => void = () => undefined;
    const api = await openCoach(
      fakeApi({ chat: jest.fn(() => new Promise((r) => (resolve = r))) }),
    );
    await fireEvent.changeText(screen.getByLabelText("Your message"), "Hi coach");
    const send = screen.getByRole("button", { name: "Send" });
    // Two presses in the same tick, before React re-renders and disables the button:
    // only the ref guard can stop the second one.
    const click = send.props.onClick as (event: object) => void;
    const event = { nativeEvent: {}, persist: () => undefined };
    await act(async () => {
      click(event);
      click(event);
    });
    resolve(reply());
    await screen.findByTestId("turn-coach");
    expect(api.chat).toHaveBeenCalledTimes(1);
    expect(api.chat).toHaveBeenCalledWith("Hi coach", expect.any(String));
  });

  it("marks escalated replies as important alerts", async () => {
    await openCoach(
      fakeApi({
        chat: jest.fn().mockResolvedValue(
          reply({ escalated: true, reply: "Please call 144 now.", safety_category: "emergency" }),
        ),
      }),
    );
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Important/);
    expect(alert).toHaveTextContent(/Please call 144 now/);
  });

  it("shows the stored conversation above what is sent now, without announcing it", async () => {
    const stored = {
      id: "7b0c2f9e-0000-4000-8000-000000000001",
      message: "My ankle is swollen",
      language: "en",
      asked_at: "2026-12-21T18:00:00Z",
      reply: {
        text: "Please rest it.",
        agent: "head_coach" as const,
        language: "en",
        replied_at: "2026-12-21T18:00:01Z",
        safety_category: "injury" as const,
        escalated: true,
        released_at: null,
      },
    };
    const unanswered = { ...stored, id: "7b0c2f9e-0000-4000-8000-000000000002", message: "Any tips?", reply: null };
    const api = await openCoach(
      fakeApi({
        coachConversation: jest.fn().mockResolvedValue({ turns: [stored, unanswered], has_more: true, flag: null }),
      }),
    );
    expect(await screen.findByText("Please rest it.")).toBeTruthy();
    expect(screen.getByText("Any tips?")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", SUGGESTION)).toBeNull();
    expect(api.coachConversation).toHaveBeenCalledWith({ limit: 30 });

    await fireEvent.changeText(screen.getByLabelText("Your message"), "Thanks");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(screen.getAllByTestId("turn-you")).toHaveLength(3);
  });

  it("shows a message once when it was sent while the conversation was loading", async () => {
    let load: (page: unknown) => void = () => undefined;
    const api = await openCoach(
      fakeApi({ coachConversation: jest.fn(() => new Promise((resolve) => (load = resolve))) }),
    );
    await fireEvent.changeText(screen.getByLabelText("Your message"), "Hi coach");
    await fireEvent.press(screen.getByRole("button", { name: "Send" }));
    await screen.findByTestId("turn-coach");
    const id = (api.chat as jest.Mock).mock.calls[0][1] as string;
    const at = "2026-12-22T09:00:00Z";
    await act(async () =>
      load({
        turns: [{ id, message: "Hi coach", language: "en", asked_at: at, reply: null }],
        has_more: false,
        flag: { turn_id: "old", safety_category: "injury" },
      }),
    );
    expect(screen.getAllByText("Hi coach")).toHaveLength(1);
    expect(screen.queryByText(/The coach pauses/)).toBeNull(); // the answer was newer than the page
  });

  it("releases a red flag with the button, asking once more after an emergency", async () => {
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const flag = { turn_id: "turn-1", safety_category: "emergency" };
    const releaseRedFlag = jest
      .fn()
      .mockRejectedValueOnce(new Error("Server error"))
      .mockResolvedValue(null);
    await openCoach(
      fakeApi({
        releaseRedFlag,
        coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag }),
      }),
    );
    const release = { name: "A doctor has checked this – continue" };
    expect(await screen.findByText(/In an emergency call 144/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", release));
    expect(screen.getByText(/In an emergency call 144/)).toBeTruthy();
    const yes = screen.getByRole("button", { name: "Yes, a doctor has examined me" });
    expect(yes.props.accessibilityHint).toMatch(/^Continue only if/);
    expect(screen.getByText(/Continue only if a doctor has really examined you/)).toBeTruthy();
    expect(releaseRedFlag).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(await screen.findByText("Server error")).toBeTruthy();

    await fireEvent.press(screen.getByRole("button", release));
    await fireEvent.press(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(releaseRedFlag).toHaveBeenLastCalledWith(flag);
    await waitFor(() => expect(screen.queryByText(/The coach pauses/)).toBeNull());
    expect(announce).toHaveBeenCalledWith("The coach continues.");
  });

  it("releases a crisis and an emergency of the same message one by one", async () => {
    const crisis = { turn_id: "turn-1", safety_category: "mental_health", also: ["emergency"] };
    const emergency = { turn_id: "turn-1", safety_category: "emergency", also: [] };
    const releaseRedFlag = jest.fn().mockResolvedValueOnce(emergency).mockResolvedValue(null);
    await openCoach(
      fakeApi({
        releaseRedFlag,
        coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag: crisis }),
      }),
    );
    expect(await screen.findByText(/^In an emergency call 144/)).toBeTruthy();
    expect(screen.getByText(/^In immediate danger call 144/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "I am safe now – continue" }));
    await fireEvent.press(await screen.findByRole("button", { name: "A doctor has checked this – continue" }));
    expect(releaseRedFlag).toHaveBeenCalledTimes(1); // asks first
    await fireEvent.press(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(releaseRedFlag).toHaveBeenLastCalledWith(emergency);
    await waitFor(() => expect(screen.queryByText(/^In an emergency call/)).toBeNull());
  });

  it("shows the numbers to call after a crisis", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" };
    await openCoach(
      fakeApi({ coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag }) }),
    );
    expect(await screen.findByText(/^In immediate danger call 144 .* 112 .* at any time: 143/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I am safe now – continue" })).toBeTruthy();
  });

  it("shows the button after a message that raises a flag", async () => {
    const flag = { turn_id: "turn-1", safety_category: "eating_disorder" as const };
    const api = await openCoach(
      fakeApi({ chat: jest.fn().mockResolvedValue(reply({ escalated: true, flag })) }),
    );
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    await fireEvent.press(await screen.findByRole("button", { name: "This is sorted – continue" }));
    expect(api.releaseRedFlag).toHaveBeenCalledWith(flag);
  });

  it("still sends when the stored conversation cannot be loaded", async () => {
    await openCoach(
      fakeApi({ coachConversation: jest.fn().mockRejectedValue(new Error("Server error")) }),
    );
    expect(await screen.findByText(/earlier conversation could not be loaded\. Server error/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    expect(await screen.findByTestId("turn-coach")).toBeTruthy();
  });

  it("says when the AI was unavailable and a short answer was used", async () => {
    await openCoach(fakeApi({ chat: jest.fn().mockResolvedValue(reply({ degraded: true })) }));
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    expect(await screen.findByText(/the AI coach was unavailable/)).toBeTruthy();
  });

  it("shows a failed request as an alert", async () => {
    await openCoach(fakeApi({ chat: jest.fn().mockRejectedValue(new Error("Network error")) }));
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not reach your coach/);
  });

  it("keeps the conversation when switching tabs", async () => {
    await openCoach();
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    await screen.findByTestId("turn-coach");
    await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
    expect(screen.getByText("Eat 30 g protein after training.")).toBeTruthy();
  });

  it("does not send empty messages", async () => {
    const api = await openCoach();
    await fireEvent.changeText(screen.getByLabelText("Your message"), "   ");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    await waitFor(() => expect(api.chat).not.toHaveBeenCalled());
  });
});
