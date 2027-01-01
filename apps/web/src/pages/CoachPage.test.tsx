import { ApiError, NetworkError, type ChatReply, type CoachTurn, type Consents } from "@buddy/api-client";
import { formatDate } from "@buddy/shared";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { I18nProvider, type Locale } from "../i18n";
import { LanguageSwitcher } from "../i18n/LanguageSwitcher";
import { SessionProvider, type CoachApi } from "../lib/session";
import { ClearConversation } from "./ClearConversation";
import { CoachPage } from "./CoachPage";

/** The tab is shown again. First lets the page finish drawing, so that it listens. */
async function showTab(): Promise<void> {
  await act(async () => undefined);
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
}

function turn(n: number, changes: Partial<CoachTurn> = {}): CoachTurn {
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

function replyTo(message: string, changes: Partial<ChatReply> = {}): ChatReply {
  return {
    reply: `Reply to ${message}`,
    agent: "training",
    tools_used: [],
    escalated: false,
    safety_category: "none",
    degraded: false,
    language: "en",
    turn_id: null,
    flag: null,
    ...changes,
  };
}

function consents(ai = true): Consents {
  const state = (current: boolean) => ({ granted: current, current, changed_at: null });
  return {
    consents: [
      { purpose: "health_data", ...state(true) },
      { purpose: "ai_coach", ...state(ai) },
    ],
    ai_recipient: "Anthropic (USA)",
  };
}

function fakeApi(turns: CoachTurn[] = [], overrides: Partial<CoachApi> = {}) {
  return {
    getConsents: vi.fn(async () => consents()),
    setConsent: vi.fn(),
    getProfile: vi.fn(async () => null),
    coachConversation: vi.fn(async () => ({ turns, has_more: false, flag: null })),
    clearCoachConversation: vi.fn(async () => undefined),
    chat: vi.fn(async (message: string) => replyTo(message)),
    ...overrides,
  } as unknown as CoachApi;
}

const ALL_NUMBERS = "In an emergency: 144 (Switzerland) or 112 (Europe). To talk at any time: 143 (Switzerland).";

function show(api: CoachApi, locale: Locale = "en", page = <CoachPage />) {
  return render(
    <I18nProvider locale={locale}>
      <SessionProvider api={api} initiallyLoggedIn>
        <MemoryRouter>
          <LanguageSwitcher />
          {page}
        </MemoryRouter>
      </SessionProvider>
    </I18nProvider>,
  );
}

async function ask(text: string) {
  await userEvent.type(screen.getByLabelText("Your message"), text);
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
}

const messages = () => screen.getAllByTestId("turn-you").map((bubble) => bubble.textContent);

describe("the coach page", () => {
  it("shows the stored conversation without announcing it", async () => {
    const flagged = turn(2);
    flagged.reply = { ...flagged.reply!, text: "Please stop now.", escalated: true, safety_category: "emergency" };
    show(fakeApi([turn(1), flagged]));
    expect(await screen.findByText("answer 1")).toBeInTheDocument();
    expect(messages()).toEqual(["question 1", "question 2"]);
    expect(screen.getByText("Please stop now.").closest(".bubble")).toHaveClass("escalated");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByRole("log")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button", { name: "Should I take creatine?" })).not.toBeInTheDocument();
  });

  it("announces only what is sent now", async () => {
    show(fakeApi([turn(1)]));
    await screen.findByText("answer 1");
    await ask("hello");
    await screen.findByText("Reply to hello");
    expect(screen.getByRole("log")).toHaveTextContent(/^helloTrainingReply to hello$/);
    expect(messages()).toEqual(["question 1", "hello"]);
  });

  it("does not call yesterday Today in a tab left open overnight", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 19, 21, 0) });
    try {
      show(fakeApi([turn(1)]));
      expect(await screen.findByRole("heading", { name: "Today" })).toBeInTheDocument();
      vi.setSystemTime(new Date(2026, 10, 20, 7, 30));
      await showTab();
      expect(screen.getByRole("heading", { name: "Yesterday" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts back a message refused twice as failed, with its error", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const no = new ApiError(403, "consent_required", "This needs your consent.");
    const chat = vi.fn().mockImplementationOnce(() => new Promise((_, r) => (refuse = r))).mockRejectedValue(no);
    const setConsent = vi.fn(async () => ({ purpose: "ai_coach" as const, granted: true, current: true, changed_at: null }));
    show(fakeApi([], { chat, setConsent }));
    await screen.findByRole("button", { name: "Should I take creatine?" });
    await ask("first");
    await userEvent.type(screen.getByLabelText("Your message"), "second");
    await act(async () => refuse(no));
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    await waitFor(() => expect(chat).toHaveBeenCalledTimes(2));
    expect(await screen.findByTestId("turn-unanswered")).toHaveTextContent("This needs your consent.");
    expect(messages()).toEqual(["first"]);
  });

  it("puts a separator before each day", async () => {
    const at = (daysAgo: number) => {
      const date = new Date();
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() - daysAgo);
      return date;
    };
    const old = at(40);
    show(
      fakeApi([
        turn(1, { asked_at: old.toISOString() }),
        turn(2, { asked_at: at(1).toISOString() }),
        turn(3, { asked_at: at(1).toISOString() }),
        turn(4),
      ]),
    );
    await screen.findByText("answer 4");
    const days = within(screen.getByRole("region", { name: "Conversation with your coach" })).getAllByRole("heading");
    expect(days.map((day) => day.textContent)).toEqual([
      formatDate(old, "en", "long"),
      "Yesterday",
      "Today",
    ]);
  });

  it("loads earlier messages above the ones shown", async () => {
    const coachConversation = vi
      .fn()
      .mockResolvedValueOnce({ turns: [turn(3), turn(4)], has_more: true, flag: null })
      .mockResolvedValueOnce({ turns: [turn(1), turn(2)], has_more: false, flag: null });
    show(fakeApi([], { coachConversation }));
    await userEvent.click(await screen.findByRole("button", { name: "Load earlier messages" }));
    await screen.findByText("answer 1");
    expect(messages()).toEqual(["question 1", "question 2", "question 3", "question 4"]);
    expect(coachConversation).toHaveBeenLastCalledWith({ limit: 20, before: "turn-3" });
    expect(screen.queryByRole("button", { name: "Load earlier messages" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Conversation with your coach" })).toHaveFocus();
  });

  it("follows the newest message, but not while the user reads further up", async () => {
    show(fakeApi([turn(1)]));
    await screen.findByText("answer 1");
    const list = screen.getByRole("region", { name: "Conversation with your coach" });
    let top = 0;
    Object.defineProperties(list, {
      scrollHeight: { configurable: true, get: () => 1000 },
      clientHeight: { configurable: true, get: () => 300 },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => (top = value) },
    });
    await ask("hello");
    await screen.findByText("Reply to hello");
    expect(top).toBe(1000);

    top = 100;
    list.dispatchEvent(new Event("scroll", { bubbles: true }));
    // Something else changes the list: the place stays.
    await userEvent.type(screen.getByLabelText("Your message"), "x");
    expect(top).toBe(100);
  });

  it("offers to load again when the conversation could not be loaded", async () => {
    const coachConversation = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(500, "internal_error", "Something went wrong on our side."))
      .mockResolvedValue({ turns: [turn(1)], has_more: false, flag: null });
    show(fakeApi([], { coachConversation }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your conversation could not be loaded. Something went wrong on our side.");
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("answer 1")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends a failed message again under the same id, without a second copy", async () => {
    const chat = vi
      .fn()
      .mockRejectedValueOnce(new NetworkError(new TypeError("Failed to fetch")))
      .mockImplementation(async (message: string) => replyTo(message));
    show(fakeApi([], { chat }));
    await screen.findByRole("button", { name: "Should I take creatine?" });
    await ask("hello");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not reach your coach");
    expect(alert).not.toHaveTextContent("Failed to fetch");
    await userEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Reply to hello")).toBeInTheDocument();
    expect(messages()).toEqual(["hello"]);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    const [first, second] = chat.mock.calls;
    expect(first![1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toEqual(first);
  });

  it("keeps a message the AI could not answer, also after a reload, with a retry", async () => {
    const api = fakeApi([turn(1, { reply: null }), turn(2)]);
    show(api);
    const open = await screen.findByTestId("turn-unanswered");
    expect(open).toHaveTextContent("The coach has not answered this message.");
    expect(open).not.toHaveAttribute("role", "alert");
    await userEvent.click(within(open).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Reply to question 1")).toBeInTheDocument();
    expect(api.chat).toHaveBeenCalledWith("question 1", "turn-1");
    expect(messages()).toEqual(["question 2", "question 1"]); // answered now, at the end
  });

  it("does not show the fallback text of a failed model call as an answer", async () => {
    const chat = vi.fn(async () => replyTo("", { degraded: true, reply: "I cannot reach my coaching brain" }));
    show(fakeApi([], { chat }));
    await screen.findByRole("button", { name: "Should I take creatine?" });
    await ask("hello");
    expect(await screen.findByRole("alert")).toHaveTextContent("The coach has not answered this message.");
    expect(screen.queryByTestId("turn-coach")).not.toBeInTheDocument();
  });

  it("switches the texts and errors on screen with the language", async () => {
    const chat = vi.fn(async () => {
      throw new ApiError(429, "too_many_attempts", "Too many attempts. Please wait a few minutes and try again.");
    });
    show(fakeApi([turn(1)], { chat }));
    await screen.findByText("answer 1");
    await ask("hello");
    expect(await screen.findByRole("alert")).toHaveTextContent("Too many attempts.");
    await userEvent.click(screen.getByRole("radio", { name: /Македонски/ }));
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Достигнато е ограничувањето за пораки"); // the coach is there
    expect(alert).not.toHaveTextContent("Too many");
    expect(alert).not.toHaveTextContent("Тренерот не е достапен");
    expect(screen.getByRole("heading", { name: "Денес" })).toBeInTheDocument();
    expect(screen.getByText("Исхрана")).toBeInTheDocument();
    expect(screen.getByText("answer 1")).toHaveAttribute("lang", "en"); // the message itself stays
  });

  it("deletes the conversation after a confirmation", async () => {
    const api = fakeApi([turn(1)]);
    show(api);
    const open = await screen.findByRole("button", { name: "Delete the conversation" });
    await userEvent.click(open);
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.clearCoachConversation).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete the conversation" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Delete the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("question 1")).not.toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("The conversation is deleted.");
    expect(screen.getByLabelText("Your message")).toHaveFocus();
    expect(screen.getByRole("button", { name: "Should I take creatine?" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete the conversation" })).not.toBeInTheDocument();
  });

  it("keeps the conversation when deleting it fails", async () => {
    const clearCoachConversation = vi.fn(async () => {
      throw new ApiError(500, "internal_error", "Something went wrong on our side.");
    });
    show(fakeApi([turn(1)], { clearCoachConversation }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("Something went wrong on our side.")).toBeInTheDocument();
    expect(messages()).toEqual(["question 1"]);
  });

  it("neither loads earlier messages nor sends while the conversation is being deleted", async () => {
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: true, flag: null }));
    const clearCoachConversation = vi.fn(() => new Promise<undefined>(() => undefined));
    show(fakeApi([], { coachConversation, clearCoachConversation }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Load earlier messages" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Your message"), "hello");
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  });

  it("does not delete while earlier messages are loading (they would come back)", async () => {
    const coachConversation = vi
      .fn()
      .mockResolvedValueOnce({ turns: [turn(3)], has_more: true, flag: null })
      .mockImplementation(() => new Promise(() => undefined));
    show(fakeApi([], { coachConversation }));
    await userEvent.click(await screen.findByRole("button", { name: "Delete the conversation" }));
    await userEvent.click(screen.getByRole("button", { name: "Load earlier messages" }));
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("keeps what was typed while a message was refused, and sends the refused one after Allow", async () => {
    let refuse: (e: Error) => void = () => undefined;
    const chat = vi
      .fn()
      .mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)))
      .mockImplementation(async (message: string) => replyTo(message));
    const setConsent = vi.fn(async () => ({ purpose: "ai_coach" as const, granted: true, current: true, changed_at: null }));
    show(fakeApi([], { chat, setConsent }));
    await screen.findByRole("button", { name: "Should I take creatine?" });
    await ask("first");
    await userEvent.type(screen.getByLabelText("Your message"), "second");
    await act(async () => refuse(new ApiError(403, "consent_required", "This needs your consent.")));
    expect(screen.getByLabelText("Your message")).toHaveValue("second");
    expect(messages()).toEqual(["first"]);
    await userEvent.click(await screen.findByRole("button", { name: "Allow" }));
    expect(await screen.findByText("Reply to first")).toBeInTheDocument();
    expect(chat.mock.calls[1]).toEqual(chat.mock.calls[0]); // the same message under the same id
    expect(chat).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText("Your message")).toHaveValue("second");
  });

  it("stays readable and deletable without the AI consent, and asks for it", async () => {
    show(fakeApi([turn(1), turn(2, { reply: null })], { getConsents: vi.fn(async () => consents(false)) }));
    expect(await screen.findByRole("heading", { name: "Allow the AI coach?" })).toBeInTheDocument();
    expect(await screen.findByText("answer 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Delete the conversation" })).toBeEnabled();
    expect(screen.getByRole("main")).not.toHaveClass("fill");
  });

  const EMERGENCY = { turn_id: "turn-1", safety_category: "emergency" as const };
  const RELEASE = "A doctor has checked this – continue";
  /** A tap more than a second after the bar appeared or changed: one before that counts for nothing. */
  const tap = async (button: HTMLElement) => {
    await act(() => new Promise((resolve) => setTimeout(resolve, 1050)));
    await userEvent.click(button);
  };

  it("keeps the release button of a red flag after a reload, and asks once more after an emergency", async () => {
    const releaseRedFlag = vi.fn(async () => null);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag: EMERGENCY }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    const numbers = "In an emergency call 144 (Switzerland) or 112 (Europe).";
    expect(await screen.findByText(numbers)).toBeInTheDocument();
    await tap(screen.getByRole("button", { name: RELEASE }));
    expect(screen.getByText(numbers)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Yes, a doctor has examined me" })).toHaveAccessibleDescription(
      /^Continue only if a doctor has really examined you/,
    );
    expect(screen.getByText(/Continue only if a doctor has really examined you/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(releaseRedFlag).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "A doctor has checked this – continue" })).toHaveFocus();

    await tap(screen.getByRole("button", { name: RELEASE }));
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(releaseRedFlag).toHaveBeenCalledWith(EMERGENCY);
    await waitFor(() => expect(screen.queryByText(/The coach pauses/)).not.toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("The coach continues.");
    expect(screen.getByLabelText("Your message")).toHaveFocus();
  });

  it("shows the numbers to call at any time, also when the coach cannot be reached", async () => {
    const chat = vi.fn(async () => Promise.reject(new NetworkError(new TypeError("Failed to fetch"))));
    show(fakeApi([], { chat }));
    expect(await screen.findByText(ALL_NUMBERS)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Your message"), "anything at all");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Could not reach your coach")).toBeInTheDocument();
    expect(screen.getByText(ALL_NUMBERS)).toBeInTheDocument();
  });

  it("shows the numbers before the AI consent is given, above the consent text", async () => {
    show(fakeApi([], { getConsents: vi.fn(async () => consents(false)) }));
    const card = await screen.findByRole("heading", { name: "Allow the AI coach?" });
    const numbers = screen.getByText(ALL_NUMBERS);
    expect(numbers.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the numbers in Macedonian in the same order as the bar", async () => {
    show(fakeApi(), "mk");
    const numbers = await screen.findByText(/^Во итен случај: /);
    expect(numbers.textContent!.match(/\d+/g)).toEqual(["112", "194", "144", "143"]);
  });

  it("shows the numbers to call after a crisis, and one tap releases it", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" as const };
    const releaseRedFlag = vi.fn(async () => null);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    expect(
      await screen.findByText(/^In immediate danger call 144 .* 112 .* at any time: 143/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^In an emergency call/)).not.toBeInTheDocument();
    await tap(screen.getByRole("button", { name: "I am safe now" }));
    await tap(screen.getByRole("button", { name: "Yes, I am safe" }));
    expect(releaseRedFlag).toHaveBeenCalledWith(flag);
    // A warm word instead of "The coach continues", gone with the next message.
    const warm = "Thank you for telling me. I am glad you are safe. Take all the time you need; I am here.";
    expect(await screen.findByText(warm)).toBeVisible();
    expect(screen.queryByText("The coach continues.")).not.toBeInTheDocument();
    await ask("hello");
    await waitFor(() => expect(screen.queryByText(warm)).not.toBeInTheDocument());
  });

  it("offers no topic while the coach pauses", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" as const };
    show(fakeApi([], { coachConversation: vi.fn(async () => ({ turns: [], has_more: false, flag })) }));
    expect(await screen.findByRole("button", { name: "I am safe now" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Should I take creatine?" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your message" })).not.toHaveAttribute("placeholder");
  });

  it("releases a crisis and an emergency of the same message one by one, with one line of numbers", async () => {
    const crisis = { turn_id: "turn-1", safety_category: "mental_health" as const, also: ["emergency" as const] };
    const releaseRedFlag = vi.fn().mockResolvedValueOnce(EMERGENCY).mockResolvedValue(null);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag: crisis }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    const bar = await screen.findByRole("region", { name: /^The coach pauses while/ });
    expect(within(bar).getByText(ALL_NUMBERS)).toBeInTheDocument();
    expect(screen.getAllByText(/144/)).toHaveLength(1); // said once, here and nowhere else

    await tap(screen.getByRole("button", { name: "I am safe now" }));
    await tap(screen.getByRole("button", { name: "Yes, I am safe" }));
    expect(releaseRedFlag).toHaveBeenLastCalledWith(crisis);
    const doctor = await screen.findByRole("button", { name: RELEASE });
    expect(doctor).toBeEnabled();
    expect(screen.getByText(/^In an emergency call 144/)).toBeInTheDocument();
    await tap(doctor);
    expect(releaseRedFlag).toHaveBeenCalledTimes(1); // asks first
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    expect(releaseRedFlag).toHaveBeenLastCalledWith(EMERGENCY);
    await waitFor(() => expect(screen.queryByText(/^In an emergency call/)).not.toBeInTheDocument());
  });

  it("announces an injury left after an emergency, although the words are the same", async () => {
    const injury = { turn_id: "turn-0", safety_category: "injury" as const };
    const older = { turn_id: "turn-0", safety_category: "emergency" as const };
    const releaseRedFlag = vi.fn().mockResolvedValueOnce(older).mockResolvedValueOnce(injury);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag: EMERGENCY }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    const said = "The coach pauses until a doctor has checked this.";
    const release = async () => {
      await tap(await screen.findByRole("button", { name: RELEASE }));
      await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
      await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(said));
      return screen.getByRole("status").firstElementChild;
    };
    const first = await release();
    await waitFor(() => expect(screen.getByRole("button", { name: RELEASE })).toBeEnabled());
    const second = await release();
    expect(releaseRedFlag).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
  });

  it("shows the button once a message raises a flag, and the next flag after a release", async () => {
    const chat = vi.fn(async (message: string) =>
      replyTo(message, { escalated: true, safety_category: "emergency", flag: EMERGENCY }),
    );
    const releaseRedFlag = vi.fn(async () => ({ turn_id: "turn-0", safety_category: "eating_disorder" as const }));
    show(fakeApi([], { chat, releaseRedFlag }));
    await screen.findByRole("button", { name: "Should I take creatine?" });
    expect(screen.queryByRole("button", { name: RELEASE })).not.toBeInTheDocument();
    await ask("my chest hurts");
    await tap(await screen.findByRole("button", { name: RELEASE }));
    await tap(screen.getByRole("button", { name: "Yes, a doctor has examined me" }));
    const sorted = await screen.findByRole("button", { name: "This is sorted – continue" });
    expect(screen.queryByText(/In an emergency call/)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("The coach pauses some topics until this is sorted.");
    await tap(sorted);
    expect(releaseRedFlag).toHaveBeenLastCalledWith({ turn_id: "turn-0", safety_category: "eating_disorder" }); // no second question
  });

  it("keeps the button when the release fails", async () => {
    const flag = { turn_id: "turn-1", safety_category: "injury" as const };
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag }));
    const releaseRedFlag = vi.fn(async () => {
      throw new ApiError(500, "internal_error", "Something went wrong on our side.");
    });
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    await tap(await screen.findByRole("button", { name: RELEASE }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong on our side.");
    expect(screen.getByRole("button", { name: RELEASE })).toBeEnabled();
  });

  it("asks once more after a crisis, and ignores a tap meant for what was there before", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" as const };
    const releaseRedFlag = vi.fn(async () => null);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    const safe = await screen.findByRole("button", { name: "I am safe now" });
    await userEvent.click(safe); // the bar has just appeared
    expect(safe).toBeInTheDocument();
    await tap(safe);
    expect(screen.getByText(/^Are you really safe now\?/)).toBeInTheDocument();
    expect(screen.getByText(/^In immediate danger call 144/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Yes, I am safe" })); // a double tap
    expect(releaseRedFlag).not.toHaveBeenCalled();
    await tap(screen.getByRole("button", { name: "Yes, I am safe" }));
    expect(releaseRedFlag).toHaveBeenCalledWith(flag);
  });

  it("never makes a keyboard or a screen reader wait", async () => {
    const flag = { turn_id: "turn-1", safety_category: "mental_health" as const };
    const releaseRedFlag = vi.fn(async () => null);
    const coachConversation = vi.fn(async () => ({ turns: [turn(1)], has_more: false, flag }));
    show(fakeApi([], { coachConversation, releaseRedFlag }));
    fireEvent.click(await screen.findByRole("button", { name: "I am safe now" }), { detail: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Yes, I am safe" }), { detail: 0 });
    expect(releaseRedFlag).toHaveBeenCalledWith(flag);
  });

  it("says in the language shown when the consent text is outdated", async () => {
    const setConsent = vi.fn(async () => {
      throw new ApiError(409, "consent_text_outdated", "The text of this consent has changed.");
    });
    show(fakeApi([], { getConsents: vi.fn(async () => consents(false)), setConsent }), "mk");
    await userEvent.click(await screen.findByRole("button", { name: "Дозволи" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Текстот на оваа согласност е променет.");
  });

  it("asks for the consent when a retry is refused, and keeps the message where it is", async () => {
    const chat = vi.fn(async () => {
      throw new ApiError(403, "consent_required", "This needs your consent.");
    });
    show(fakeApi([turn(1, { reply: null })], { chat }));
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Allow the AI coach?" })).toBeInTheDocument();
    expect(messages()).toEqual(["question 1"]);
    expect(screen.getByLabelText("Your message")).toHaveValue("");
  });
});

describe("deleting the conversation in Settings", () => {
  it("confirms and says so in the language shown", async () => {
    const api = fakeApi();
    show(api, "mk", <ClearConversation label="Избриши" />);
    await userEvent.click(screen.getByRole("button", { name: "Избриши" }));
    await userEvent.click(within(screen.getByRole("group", { name: "Избриши" })).getByRole("button", { name: "Избриши" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Разговорот е избришан.");
    expect(api.clearCoachConversation).toHaveBeenCalledOnce();
  });
});

describe("contextual follow-up chips", () => {
  it("shows follow-up chips outside role=log after a normal reply and hides them on escalation", async () => {
    const api = fakeApi([turn(1)]);
    show(api);
    await screen.findByText("answer 1");
    const chip = screen.getByRole("button", { name: "What should I eat after training?" });
    expect(screen.getByRole("log")).not.toContainElement(chip);

    cleanup();
    const flagged = turn(2);
    flagged.reply = { ...flagged.reply!, text: "Call 144.", escalated: true, safety_category: "emergency" };
    show(fakeApi([turn(1), flagged]));
    await screen.findByText("Call 144.");
    expect(screen.queryByRole("button", { name: "What should I eat after training?" })).not.toBeInTheDocument();
  });
});
