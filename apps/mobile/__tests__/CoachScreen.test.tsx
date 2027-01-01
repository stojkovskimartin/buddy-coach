import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { getLocales } from "expo-localization";
import { AccessibilityInfo, Alert, Keyboard, Linking, Platform, StyleSheet } from "react-native";

import App from "../App";
import { ApiError, NetworkError, type CoachTurn } from "@buddy/api-client";
import { formatDate } from "@buddy/shared";

import { appProps, consents, fakeApi, reply } from "../test/fakeApi";
import { setPhoneDate, watchForeground } from "../test/foreground";

async function openCoach(api = fakeApi()) {
  await render(<App {...appProps(api, true)} />);
  await fireEvent.press(await screen.findByRole("tab", { name: "Coach" }));
  return api;
}

/** A tap more than a second after a red flag's bar appeared or changed: one before counts for nothing. */
async function tap(button: ReturnType<typeof screen.getByRole>) {
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 1050)));
  await fireEvent.press(button);
}

const SUGGESTION = { name: "Should I take creatine?" };
const NUMBERS = "In an emergency: 144 (Switzerland) or 112 (Europe). To talk at any time: 143 (Switzerland).";

function stored(n: number, changes: Partial<CoachTurn> = {}): CoachTurn {
  return {
    id: `turn-${n}`,
    message: `question ${n}`,
    language: "en",
    asked_at: new Date().toISOString(),
    reply: {
      text: `answer ${n}`,
      agent: "nutrition",
      language: "en",
      replied_at: new Date().toISOString(),
      safety_category: "none",
      escalated: false,
      released_at: null,
    },
    ...changes,
  };
}
const page = (turns: CoachTurn[], has_more = false) => ({ turns, has_more, flag: null });
const withTurns = (turns: CoachTurn[], overrides: Parameters<typeof fakeApi>[0] = {}) =>
  fakeApi({ coachConversation: jest.fn().mockResolvedValue(page(turns)), ...overrides });

const messages = () => screen.getAllByTestId("turn-you").map((bubble) => within(bubble).getByText(/./).props.children);
const press = async (name: string) => fireEvent.press(await screen.findByRole("button", { name }));
async function ask(text: string) {
  await fireEvent.changeText(await screen.findByLabelText("Your message"), text);
  await fireEvent.press(screen.getByRole("button", { name: "Send" }));
}

describe("CoachScreen", () => {
  afterEach(() => {
    jest.restoreAllMocks();
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
  });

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
    expect(await screen.findByRole("button", release)).toBeTruthy();
    expect(screen.getByText(NUMBERS)).toHaveStyle({ fontWeight: "700" });
    await tap(screen.getByRole("button", release));
    expect(screen.getByText(NUMBERS)).toHaveStyle({ fontWeight: "700" });
    const yes = screen.getByRole("button", { name: "Yes, a doctor has examined me" });
    expect(yes.props.accessibilityHint).toMatch(/^Continue only if/);
    expect(screen.getByText(/Continue only if a doctor has really examined you/)).toBeTruthy();
    expect(releaseRedFlag).not.toHaveBeenCalled();
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(await screen.findByText("Server error")).toBeTruthy();

    await tap(screen.getByRole("button", release));
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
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
    // One line with every number, once: not again beside "not a doctor". (Its buttons show digits only.)
    expect(await screen.findByRole("button", { name: "I am safe now" })).toBeTruthy();
    expect(screen.getAllByText(/\b144\b./)).toHaveLength(1);
    expect(screen.getByText(NUMBERS)).toBeTruthy();
    await tap(screen.getByRole("button", { name: "I am safe now" }));
    await tap(screen.getByRole("button", { name: "Yes, I am safe" }));
    expect(await screen.findByText(/^Thank you for telling me\. I am glad you are safe\./)).toBeTruthy();
    await tap(await screen.findByRole("button", { name: "A doctor has checked this – continue" }));
    expect(screen.getByText(NUMBERS)).toHaveStyle({ fontWeight: "700" });
    expect(releaseRedFlag).toHaveBeenCalledTimes(1); // asks first
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(releaseRedFlag).toHaveBeenLastCalledWith(emergency);
    await waitFor(() => expect(screen.queryByText(/The coach pauses/)).toBeNull());
    expect(screen.getByText(NUMBERS)).not.toHaveStyle({ fontWeight: "700" }); // still there, calm again
  });

  it.each([false, true])("asks once more after a crisis; a tap too early counts only with a screen reader (%s)", async (reader) => {
    jest.spyOn(AccessibilityInfo, "isScreenReaderEnabled").mockResolvedValue(reader);
    const flag = { turn_id: "turn-1", safety_category: "mental_health" };
    const api = await openCoach(
      fakeApi({ coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag }) }),
    );
    const safe = await screen.findByRole("button", { name: "I am safe now" });
    await (reader ? fireEvent.press : tap)(safe);
    expect(screen.getByText(/^Are you really safe now\?/)).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Yes, I am safe" })); // a double tap
    expect(api.releaseRedFlag).toHaveBeenCalledTimes(reader ? 1 : 0);
    if (!reader) await tap(screen.getByRole("button", { name: "Yes, I am safe" }));
    expect(api.releaseRedFlag).toHaveBeenCalledWith(flag);
  });

  it("shows the numbers to call after a crisis", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" };
    await openCoach(
      fakeApi({ coachConversation: jest.fn().mockResolvedValue({ turns: [], has_more: false, flag }) }),
    );
    expect(await screen.findByRole("button", { name: "I am safe now" })).toBeTruthy();
    expect(screen.getByText(NUMBERS)).toHaveStyle({ fontWeight: "700" });
  });

  it("shows the button after a message that raises a flag", async () => {
    const flag = { turn_id: "turn-1", safety_category: "eating_disorder" as const };
    const api = await openCoach(
      fakeApi({ chat: jest.fn().mockResolvedValue(reply({ escalated: true, flag })) }),
    );
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    await tap(await screen.findByRole("button", { name: "This is sorted – continue" }));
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

  it("does not show the fallback text of a failed model call as an answer", async () => {
    await openCoach(
      fakeApi({ chat: jest.fn().mockResolvedValue(reply({ degraded: true, reply: "I cannot reach my coaching brain" })) }),
    );
    await fireEvent.press(screen.getByRole("button", SUGGESTION));
    expect(await screen.findByRole("alert")).toHaveTextContent(/The coach has not answered this message\./);
    expect(screen.queryByTestId("turn-coach")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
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

  it("loads earlier messages above the ones shown, once, and then offers no more", async () => {
    const coachConversation = jest
      .fn()
      .mockResolvedValueOnce(page([stored(3), stored(4)], true))
      .mockResolvedValueOnce(page([stored(1), stored(2)]));
    await openCoach(fakeApi({ coachConversation }));
    await press("Load earlier messages");
    expect(await screen.findByText("answer 1")).toBeTruthy();
    expect(messages()).toEqual(["question 1", "question 2", "question 3", "question 4"]);
    expect(coachConversation).toHaveBeenLastCalledWith({ limit: 30, before: "turn-3" });
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).toBeNull();
  });

  it("keeps what is shown when earlier messages cannot be loaded, and tries again from there", async () => {
    const coachConversation = jest
      .fn()
      .mockResolvedValueOnce(page([stored(3)], true))
      .mockRejectedValueOnce(new NetworkError(null))
      .mockResolvedValueOnce(page([stored(1)]));
    await openCoach(fakeApi({ coachConversation }));
    await press("Load earlier messages");
    expect(await screen.findByText(/could not be loaded\. The server cannot be reached/)).toBeTruthy();
    expect(messages()).toEqual(["question 3"]);
    await press("Try again");
    expect(await screen.findByText("answer 1")).toBeTruthy();
    expect(coachConversation).toHaveBeenLastCalledWith({ limit: 30, before: "turn-3" });
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it("does not call yesterday Today after a night in the background", async () => {
    setPhoneDate(new Date(2026, 10, 19, 21, 0));
    try {
      const back = watchForeground();
      await openCoach(withTurns([stored(1)]));
      expect(await screen.findByRole("header", { name: "Today" })).toBeTruthy();
      jest.setSystemTime(new Date(2026, 10, 20, 7, 30));
      await back();
      expect(screen.getByRole("header", { name: "Yesterday" })).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  it("puts back a message refused twice as failed, with its error", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const no = new ApiError(403, "consent_required", "This needs your consent.");
    const chat = jest.fn().mockImplementationOnce(() => new Promise((_, r) => (refuse = r))).mockRejectedValue(no);
    await openCoach(fakeApi({ chat }));
    await ask("first");
    await fireEvent.changeText(screen.getByLabelText("Your message"), "second");
    await act(async () => refuse(no));
    await press("Allow");
    await waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("turn-unanswered")).toHaveTextContent(/This needs your consent\./);
    expect(messages()).toEqual(["first"]);
  });

  it("puts a separator before each day", async () => {
    const at = (daysAgo: number) => {
      const date = new Date();
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() - daysAgo);
      return date;
    };
    await openCoach(
      withTurns([
        stored(1, { asked_at: at(40).toISOString() }),
        stored(2, { asked_at: at(1).toISOString() }),
        stored(3, { asked_at: at(1).toISOString() }),
        stored(4),
      ]),
    );
    await screen.findByText("answer 4");
    const days = screen.getAllByRole("header").map((header) => header.props.children);
    expect(days).toEqual(["Coach", formatDate(at(40), "en", "long"), "Yesterday", "Today"]);
  });

  it("sends a failed message again under the same id, without a second copy", async () => {
    const chat = jest.fn().mockRejectedValueOnce(new NetworkError(null)).mockResolvedValue(reply());
    await openCoach(fakeApi({ chat }));
    await ask("hello");
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not reach your coach.*cannot be reached/);
    await press("Try again");
    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(messages()).toEqual(["hello"]);
    expect(screen.queryByRole("alert")).toBeNull();
    const [first, second] = chat.mock.calls;
    expect(first![1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toEqual(first);
  });

  it("says when the message limit is reached and how long to wait, and keeps the message", async () => {
    const limit = new ApiError(429, "too_many_attempts", "Please wait a few minutes.", undefined, 840);
    await openCoach(fakeApi({ chat: jest.fn().mockRejectedValue(limit) }));
    await ask("hello");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Message limit reached.*Too many attempts\. Try again in 14 minutes\./);
    expect(alert).not.toHaveTextContent(/Could not reach/); // the coach is there
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("keeps a stored message without an answer, with a retry that moves it to the end", async () => {
    const api = await openCoach(withTurns([stored(1, { reply: null }), stored(2)]));
    const open = await screen.findByTestId("turn-unanswered");
    expect(open).toHaveTextContent(/The coach has not answered this message\./);
    expect(screen.queryByRole("alert")).toBeNull(); // from an earlier visit: not announced
    await press("Try again");
    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(api.chat).toHaveBeenCalledWith("question 1", "turn-1");
    expect(messages()).toEqual(["question 2", "question 1"]);
  });

  it("asks for the consent when a retry is refused, and keeps the message where it is", async () => {
    const chat = jest.fn().mockRejectedValue(new ApiError(403, "consent_required", "This needs your consent."));
    await openCoach(withTurns([stored(1, { reply: null })], { chat }));
    await press("Try again");
    expect(await screen.findByRole("header", { name: "Allow the AI coach?" })).toBeTruthy();
    expect(messages()).toEqual(["question 1"]);
    expect(screen.getByLabelText("Your message").props.value).toBe("");
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
  });

  /** Answers the question of an alert: 0 = Cancel, 1 = Delete. */
  const answer = (button: 0 | 1) =>
    jest.spyOn(Alert, "alert").mockImplementation((_title, _message, buttons) => buttons?.[button]?.onPress?.());

  it("deletes the conversation after a question", async () => {
    const api = await openCoach(withTurns([stored(1)], {
      coachConversation: jest.fn().mockResolvedValue({
        ...page([stored(1)], true),
        flag: { turn_id: "turn-1", safety_category: "injury" },
      }),
    }));
    const question = answer(0);
    await press("Delete the conversation");
    expect(question).toHaveBeenCalledWith(
      "Delete the conversation",
      "Delete the whole conversation with your coach? This cannot be undone.",
      expect.any(Array),
    );
    expect(api.clearCoachConversation).not.toHaveBeenCalled();
    expect(messages()).toEqual(["question 1"]);

    answer(1);
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    await press("Delete the conversation");
    expect(await screen.findByRole("button", SUGGESTION)).toBeTruthy();
    expect(api.clearCoachConversation).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith("The conversation is deleted.");
    expect(screen.queryByTestId("turn-you")).toBeNull();
    expect(screen.queryByText(/The coach pauses/)).toBeNull();
    for (const name of ["Delete the conversation", "Load earlier messages"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("keeps the conversation when deleting it fails, and sends nothing meanwhile", async () => {
    let fail: (e: Error) => void = () => undefined;
    const clearCoachConversation = jest.fn(() => new Promise((_, reject) => (fail = reject)));
    const api = await openCoach(withTurns([stored(1)], { clearCoachConversation }));
    answer(1);
    await press("Delete the conversation");
    await ask("hello");
    expect(api.chat).not.toHaveBeenCalled();
    await act(async () => fail(new ApiError(500, "internal_error", "Something went wrong on our side.")));
    expect(await screen.findByText("Something went wrong on our side.")).toBeTruthy();
    expect(messages()).toEqual(["question 1"]);
    expect(screen.getByLabelText("Your message").props.value).toBe("hello");
  });

  it("stays readable and deletable without the AI consent", async () => {
    await openCoach(withTurns([stored(1)], { getConsents: jest.fn().mockResolvedValue(consents(false)) }));
    expect(await screen.findByRole("header", { name: "Allow the AI coach?" })).toBeTruthy();
    expect(screen.getByText("answer 1")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete the conversation" })).toBeEnabled();
  });

  it("starts anew after the conversation was deleted in Settings", async () => {
    const coachConversation = jest.fn().mockResolvedValueOnce(page([stored(1)])).mockResolvedValue(page([]));
    await openCoach(fakeApi({ coachConversation }));
    await screen.findByText("answer 1");
    await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    await press("Settings");
    answer(1);
    await press("Delete the conversation with the coach");
    expect(await screen.findByText("The conversation is deleted.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("tab", { name: "Coach" }));
    expect(screen.queryByText("answer 1")).toBeNull();
  });

  it("neither loads earlier messages nor sends again while the conversation is being deleted", async () => {
    const api = await openCoach(
      fakeApi({
        coachConversation: jest.fn().mockResolvedValue(page([stored(1, { reply: null })], true)),
        clearCoachConversation: jest.fn(() => new Promise(() => undefined)),
      }),
    );
    answer(1);
    await press("Delete the conversation");
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
    await press("Load earlier messages");
    expect(api.coachConversation).toHaveBeenCalledTimes(1);
  });

  it("keeps what was typed while a message was refused, and sends the refused one after Allow", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const chat = jest
      .fn()
      .mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
      .mockResolvedValue(reply());
    await openCoach(fakeApi({ chat }));
    await ask("first");
    await fireEvent.changeText(screen.getByLabelText("Your message"), "x".repeat(2000));
    await act(async () => refuse(new ApiError(403, "consent_required", "This needs your consent.")));
    await screen.findByRole("header", { name: "Allow the AI coach?" });
    expect(screen.getByLabelText("Your message").props.value).toBe("x".repeat(2000));
    expect(messages()).toEqual(["first"]);
    await press("Allow");
    expect(await screen.findByText("Eat 30 g protein after training.")).toBeTruthy();
    expect(chat.mock.calls[1]).toEqual(chat.mock.calls[0]); // the same message under the same id
    expect(chat).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Your message").props.value).toBe("x".repeat(2000));
  });

  describe("the numbers to call", () => {
    it("come right under the title, above what the keyboard can cover", async () => {
      await openCoach(withTurns([stored(1)]));
      await screen.findByText("answer 1");
      const texts = screen.getAllByText(/./).map((text) => text.props.children);
      const title = texts.lastIndexOf("Coach", texts.indexOf("question 1"));
      expect(texts.slice(title, title + 3)).toEqual(["Coach", "Delete the conversation", NUMBERS]);
    });

    it("are there before anything is sent, when the server cannot be reached and without the consent", async () => {
      const chat = jest
        .fn()
        .mockRejectedValueOnce(new NetworkError(null))
        .mockRejectedValue(new ApiError(403, "consent_required", "This needs your consent."));
      await openCoach(fakeApi({ chat }));
      expect(screen.getByText(NUMBERS)).toBeTruthy();
      await ask("hello");
      expect(await screen.findByRole("alert")).toHaveTextContent(/Could not reach your coach/);
      expect(screen.getByText(NUMBERS)).toBeTruthy();
      await press("Try again");
      expect(await screen.findByRole("header", { name: "Allow the AI coach?" })).toBeTruthy();
      expect(screen.getAllByText(NUMBERS)).toHaveLength(1);
    });

    it("stay when the conversation cannot be loaded, and name the Macedonian ones in Macedonian", async () => {
      (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
      const api = fakeApi({ coachConversation: jest.fn().mockRejectedValue(new NetworkError(null)) });
      await render(<App {...appProps(api, true)} />);
      await fireEvent.press(await screen.findByRole("tab", { name: "Тренер" }));
      expect(await screen.findByText(/^Претходниот разговор не може да се вчита/)).toBeTruthy();
      expect(
        screen.getByText(
          "Во итен случај: 112 или 194 (Северна Македонија) или 144 (Швајцарија). За разговор во секое време: 143 (Швајцарија).",
        ),
      ).toBeTruthy();
    });

    it.each([
      ["en", "Coach", "Call", ["144", "112", "143"]],
      ["mk", "Тренер", "Повикај", ["112", "194", "144", "143"]],
    ])("start a call when tapped, each on its own (%s)", async (locale, tab, call, numbers) => {
      (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: locale, languageCode: locale }]);
      // As on a tablet, and as an iPhone reports a cancelled call: the numbers stay.
      const openURL = jest.spyOn(Linking, "openURL").mockRejectedValue(new Error("Unable to open URL"));
      await render(<App {...appProps(fakeApi(), true)} />);
      await fireEvent.press(await screen.findByRole("tab", { name: tab }));
      for (const number of numbers) {
        const button = screen.getByRole("button", { name: `${call} ${number}` });
        const { minHeight, minWidth } = StyleSheet.flatten(button.props.style);
        expect(Math.min(minHeight, minWidth)).toBeGreaterThanOrEqual(44);
        await fireEvent.press(button);
        expect(openURL).toHaveBeenLastCalledWith(`tel:${number}`);
      }
      expect(openURL).toHaveBeenCalledTimes(numbers.length);
      expect(screen.getAllByRole("button", { name: new RegExp(`^${call} \\d`) })).toHaveLength(numbers.length);
      openURL.mockRestore();
    });

    it.each([
      ["a red flag", { coachConversation: jest.fn().mockResolvedValue({ ...page([stored(1)]), flag: { turn_id: "turn-1", safety_category: "emergency" } }) }, "A doctor has checked this – continue"],
      ["the consent card", { getConsents: jest.fn().mockResolvedValue(consents(false)) }, "Allow"],
    ])("leave %s its room, whatever the text size", async (_, overrides, button) => {
      await openCoach(fakeApi(overrides));
      const release = await screen.findByRole("button", { name: button });
      /** The scroll view around something: what does not fit is reached by scrolling. */
      const around = (inside: typeof release, id: string) => {
        const view = screen.getByTestId(id);
        for (let up = inside.parent; up; up = up.parent) if (up === view) return StyleSheet.flatten(view.props.style);
        throw new Error(`not in ${id}`);
      };
      expect(around(release, "pause")).toMatchObject({ flexGrow: 0, flexShrink: 1, minHeight: 88 });
      // The sentence gives way and scrolls; the buttons to call are outside it.
      expect(around(screen.getByText(NUMBERS), "numbers")).toMatchObject({ flexGrow: 0, flexShrink: 1, maxHeight: "30%" });
      expect(within(screen.getByTestId("numbers")).queryByRole("button")).toBeNull();
      expect(screen.getByRole("button", { name: "Call 144" })).toBeTruthy();
      expect(screen.queryByText("Buddy Coach is not a doctor. For medical questions, see a professional.")).toBeNull();
    });

    describe("with the keyboard open on a small phone", () => {
      /** Call before rendering: the functions open and close the keyboard. */
      function keyboard() {
        const listeners: Record<string, Set<() => void>> = {};
        jest.spyOn(Keyboard, "addListener").mockImplementation((event, listener) => {
          (listeners[event] ??= new Set()).add(listener as () => void);
          return { remove: () => listeners[event]!.delete(listener as () => void) } as never;
        });
        const emit = (event: string) => act(async () => listeners[event]?.forEach((listener) => listener()));
        return { open: () => emit("keyboardDidShow"), close: () => emit("keyboardDidHide") };
      }
      const DISCLAIMER = "Buddy Coach is not a doctor. For medical questions, see a professional.";
      const flag = { turn_id: "turn-1", safety_category: "mental_health", also: ["emergency"] };
      afterEach(() => jest.restoreAllMocks());

      it("leave room for the conversation and the pause, and come back in full", async () => {
        const keys = keyboard();
        await openCoach(fakeApi({ coachConversation: jest.fn().mockResolvedValue({ ...page([stored(1)]), flag }) }));
        await screen.findByText("answer 1");
        const box = () => StyleSheet.flatten(screen.getByLabelText("Your message").props.style).maxHeight;
        expect(box()).toBe(60); // a long draft leaves the pause its room
        await keys.open();
        expect(screen.queryByText(DISCLAIMER)).toBeNull();
        expect(screen.queryByRole("button", { name: "Delete the conversation" })).toBeNull();
        // What the numbers are for goes on in the pause, in full, and the buttons stay above.
        const pause = within(screen.getByTestId("pause"));
        expect(pause.getByText(NUMBERS).props.numberOfLines).toBeUndefined();
        expect(pause.queryByRole("button", { name: "Call 143" })).toBeNull();
        expect(screen.getAllByText(NUMBERS)).toHaveLength(1);
        const row = screen.getByRole("button", { name: "Call 143" }).parent!;
        expect(StyleSheet.flatten(row.props.style).flexWrap).toBeUndefined(); // one row
        expect(screen.queryByText("Call")).toBeNull();
        expect(screen.getByRole("button", { name: "I am safe now" })).toBeTruthy();
        expect(box()).toBe(60);
        // The conversation keeps a height; a drag or a tap in it closes the keyboard.
        const list = screen.getByTestId("conversation");
        expect(StyleSheet.flatten(list.props.style).minHeight).toBe(56);
        expect(list.props.keyboardDismissMode).toBe("on-drag");
        expect(list.props.keyboardShouldPersistTaps).toBe("handled");

        await keys.close();
        expect(within(screen.getByTestId("numbers")).getByText(NUMBERS)).toBeTruthy();
      });

      it("take one line without a pause", async () => {
        const keys = keyboard();
        await openCoach(withTurns([stored(1)]));
        await screen.findByText("answer 1");
        expect(screen.getByText(DISCLAIMER)).toBeTruthy();
        await keys.open();
        expect(screen.queryByText(DISCLAIMER)).toBeNull();
        expect(screen.getByText(NUMBERS).props.numberOfLines).toBe(1);
        await keys.close();
        expect(screen.getByText(DISCLAIMER)).toBeTruthy();
        expect(screen.getByText(NUMBERS).props.numberOfLines).toBeUndefined();
      });

      it("are shown in full when a message raises an emergency, not again at each message after it", async () => {
        const dismiss = jest.spyOn(Keyboard, "dismiss").mockImplementation(() => undefined);
        await openCoach(fakeApi({ chat: jest.fn().mockResolvedValue(reply({ flag: flag as never })) }));
        await ask("first");
        await waitFor(() => expect(dismiss).toHaveBeenCalledTimes(1));
        await ask("second");
        await waitFor(() => expect(messages()).toHaveLength(2));
        expect(await screen.findByRole("button", { name: "I am safe now" })).toBeTruthy();
        expect(dismiss).toHaveBeenCalledTimes(1);
      });
    });

    it("stay beside a pause that shows no numbers or only those for an emergency", async () => {
      const injury = { turn_id: "turn-1", safety_category: "injury" };
      await openCoach(fakeApi({ coachConversation: jest.fn().mockResolvedValue({ ...page([]), flag: injury }) }));
      expect(await screen.findByText(/The coach pauses until a doctor/)).toBeTruthy();
      expect(screen.getByText(NUMBERS)).toBeTruthy();
    });
  });

  it("shows contextual follow-up chips after a normal reply and hides them when escalated", async () => {
    const normal = {
      id: "7b0c2f9e-0000-4000-8000-000000000010",
      message: "Plan my week",
      language: "en",
      asked_at: "2026-12-21T18:00:00Z",
      reply: {
        text: "Easy run tomorrow.",
        agent: "training" as const,
        language: "en",
        replied_at: "2026-12-21T18:00:01Z",
        safety_category: "none" as const,
        escalated: false,
        released_at: null,
      },
    };
    await openCoach(fakeApi({ coachConversation: jest.fn().mockResolvedValue(page([normal])) }));
    expect(await screen.findByRole("button", { name: "Adjust for today's readiness" })).toBeTruthy();

    await screen.unmount();
    const escalated = {
      ...normal,
      reply: { ...normal.reply, text: "Please rest.", escalated: true, safety_category: "injury" as const },
    };
    await openCoach(fakeApi({ coachConversation: jest.fn().mockResolvedValue(page([escalated])) }));
    expect(await screen.findByText("Please rest.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Adjust for today's readiness" })).toBeNull();
  });
});
