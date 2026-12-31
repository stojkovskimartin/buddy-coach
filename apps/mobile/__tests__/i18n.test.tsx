import { ApiError, NetworkError } from "@buddy/api-client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import { getLocales } from "expo-localization";

import App from "../App";
import { MESSAGES } from "../src/i18n/messages";
import { errorMessage } from "../src/lib/session";
import { appProps, consents, fakeApi, goal, weight } from "../test/fakeApi";

const deviceLocales = getLocales as jest.Mock;

function isoInDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

afterEach(async () => {
  jest.restoreAllMocks();
  await AsyncStorage.clear();
  deviceLocales.mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("Macedonian", () => {
  it("is chosen on Today, translates the tabs and the screen, and is remembered", async () => {
    const first = await render(<App {...appProps(fakeApi(), true)} />);
    await screen.findByRole("tab", { name: "Food" });

    await fireEvent.press(screen.getByRole("radio", { name: "Македонски" }));

    expect(screen.getByRole("tab", { name: "Исхрана" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Поврзувања" })).toBeTruthy();
    expect(screen.getByRole("header", { name: "Денес" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Одјави се" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Македонски", checked: true })).toBeTruthy();
    expect(await AsyncStorage.getItem("buddy-locale")).toBe("mk");

    await first.unmount();
    await render(<App {...appProps(fakeApi(), true)} />);
    expect(await screen.findByRole("tab", { name: "Напредок" })).toBeTruthy();
  });

  it("follows the device language when nothing is saved", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await render(<App {...appProps(fakeApi(), false)} />);
    expect(await screen.findByRole("button", { name: "Најави се" })).toBeTruthy();
    expect(screen.getByLabelText("Лозинка")).toBeTruthy();
  });

  it("can be chosen on the login screen", async () => {
    await render(<App {...appProps(fakeApi(), false)} />);
    await fireEvent.press(await screen.findByRole("radio", { name: "Македонски" }));
    expect(screen.getByRole("button", { name: "Најави се" })).toBeTruthy();
    expect(await AsyncStorage.getItem("buddy-locale")).toBe("mk");
  });

  it("shows nothing until the saved choice is read, so the phone's language never flashes", async () => {
    let read: (saved: string | null) => void = () => undefined;
    jest.spyOn(AsyncStorage, "getItem").mockImplementationOnce(() => new Promise((resolve) => (read = resolve)));
    await render(<App {...appProps(fakeApi(), false)} />);
    expect(screen.queryByRole("button", { name: "Log in" })).toBeNull();

    await act(async () => read("mk"));
    expect(await screen.findByRole("button", { name: "Најави се" })).toBeTruthy();
  });

  it("falls back to the phone's language when the saved choice cannot be read", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    jest.spyOn(AsyncStorage, "getItem").mockRejectedValueOnce(new Error("storage unavailable"));
    await render(<App {...appProps(fakeApi(), false)} />);
    expect(await screen.findByRole("button", { name: "Најави се" })).toBeTruthy();
  });

  it("keeps a saved English choice on a Macedonian phone", async () => {
    await AsyncStorage.setItem("buddy-locale", "en");
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await render(<App {...appProps(fakeApi(), false)} />);
    expect(await screen.findByRole("button", { name: "Log in" })).toBeTruthy();
  });

  it("shows a server error by its code, never the English text", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const login = jest.fn().mockRejectedValue(new ApiError(401, "unauthenticated", "Email or password is incorrect."));
    await render(<App {...appProps(fakeApi({ login }), false)} />);
    await fireEvent.changeText(await screen.findByLabelText("Е-пошта"), "ana@example.com");
    await fireEvent.changeText(screen.getByLabelText("Лозинка"), "a long password");
    await fireEvent.press(screen.getByRole("button", { name: "Најави се" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Е-поштата или лозинката не се точни, или најавата истече. Најави се повторно.",
    );
    expect(screen.queryByText(/incorrect/)).toBeNull();
  });

  it("resets a forgotten password in Macedonian and counts the wait with Macedonian plurals", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const forgotPassword = jest
      .fn()
      .mockRejectedValue(new ApiError(429, "too_many_attempts", "Too many attempts.", undefined, 1260));
    await render(<App {...appProps(fakeApi({ forgotPassword }), false)} />);
    await fireEvent.changeText(await screen.findByLabelText("Е-пошта"), "a@b.mk");
    await fireEvent.press(screen.getByRole("button", { name: "Ја заборави лозинката?" }));
    expect(screen.getByRole("header", { name: "Обнови ја лозинката" })).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Испрати код" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/^Премногу обиди\./);
    expect(screen.getByRole("button", { name: "Обиди се повторно за 21 минута" })).toBeDisabled();
    expect(forgotPassword).toHaveBeenCalledWith("a@b.mk", "mk");
    expect(screen.queryByText(/Too many/)).toBeNull();
    expect(MESSAGES.mk.verify.resendIn(60)).toBe("Испрати нов код за 1 минута");
    expect(MESSAGES.mk.verify.retryIn(45)).toBe("Обиди се повторно за 45 секунди");
    expect(MESSAGES.mk.verify.retryIn(1500)).toBe("Обиди се повторно за 25 минути");
    expect(MESSAGES.mk.reset.sent("a@b.mk")).toContain("код од 6 цифри");
    expect(MESSAGES.en.verify.retryIn(61)).toBe("Try again in 2 minutes");
    expect(MESSAGES.en.verify.retryIn(82_800)).toBe("Try again in 23 hours");
    expect(MESSAGES.mk.verify.retryIn(3600)).toBe("Обиди се повторно за 1 час");
    expect(MESSAGES.mk.verify.retryIn(7201)).toBe("Обиди се повторно за 3 часа");
  });

  it("asks for the AI coach consent in Macedonian", async () => {
    deviceLocales.mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    const api = fakeApi({ getConsents: jest.fn().mockResolvedValue(consents(false)) });
    await render(<App {...appProps(api, true)} />);
    await fireEvent.press(await screen.findByRole("tab", { name: "Тренер" }));
    expect(await screen.findByRole("header", { name: "Да го вклучиш AI-тренерот?" })).toBeTruthy();
    expect(screen.getByText(/до: Anthropic \(САД\)\./)).toBeTruthy();
    expect(errorMessage(new ApiError(403, "consent_required", "Needs consent."), "mk")).toBe(
      "За ова е потребна твоја согласност.",
    );
  });

  it("translates network and unknown failures, and keeps English server texts in English", () => {
    expect(errorMessage(new NetworkError(new TypeError("Network request failed")), "mk")).toBe(
      "Серверот не е достапен. Провери ја врската и обиди се повторно.",
    );
    expect(errorMessage(new NetworkError(new TypeError("Network request failed")), "en")).toBe(
      "The server cannot be reached. Check your connection and try again.",
    );
    expect(errorMessage(new ApiError(422, "target_not_above_weight", "To gain weight…"), "mk")).toBe(
      "За зголемување на тежината, целната тежина мора да е над сегашната.",
    );
    const refused = new ApiError(422, "validation_failed", "Too much energy.", undefined, undefined, "energy_over_portion");
    expect(errorMessage(refused, "mk")).toMatch(/kJ наместо ккал/);
    expect(errorMessage(refused, "en")).toBe("Too much energy.");
    expect(errorMessage(new ApiError(500, "something_new", "Boom"), "mk")).toBe("Нешто тргна наопаку. Обиди се повторно.");
    expect(errorMessage(new ApiError(422, "invalid_request", "Bad"), "mk")).toMatch(/Некои податоци не се точни/);
    expect(errorMessage(new ApiError(409, "workout_synced", "Only workouts logged by hand…"), "mk")).toMatch(/^Тренинг од часовник/);
    expect(errorMessage(new ApiError(409, "conflict", "Email already registered."), "en")).toBe("Email already registered.");
  });

  it("says how long a limit lasts, when the server says so", () => {
    const limit = (seconds?: number) =>
      new ApiError(429, "too_many_attempts", "Please wait a few minutes.", undefined, seconds);
    expect(errorMessage(limit(3000), "en")).toBe("Too many attempts. Try again in 50 minutes.");
    expect(errorMessage(limit(3000), "mk")).toBe("Премногу обиди. Обиди се повторно за 50 минути.");
    expect(errorMessage(limit(), "en")).toBe("Please wait a few minutes.");
    expect(errorMessage(limit(), "mk")).toBe("Премногу обиди. Почекај неколку минути и обиди се повторно.");
  });

  it("explains a reached photo limit in both languages", () => {
    const limit = new ApiError(429, "photo_quota_exceeded", "At most 5 progress photos per day. Try again tomorrow.");
    expect(errorMessage(limit, "en")).toBe("At most 5 progress photos per day. Try again tomorrow.");
    expect(errorMessage(limit, "mk")).toMatch(/^Го достигна ограничувањето за фотографии/);
  });

  it("uses Macedonian plurals and decimal commas", async () => {
    await AsyncStorage.setItem("buddy-locale", "mk");
    const api = fakeApi({
      listGoals: jest.fn().mockResolvedValue([goal({ target_date: isoInDays(21) })]),
      listWeights: jest.fn().mockResolvedValue({ weights: [weight(77.4)], trend: [] }),
    });
    await render(<App {...appProps(api, true)} />);

    expect(await screen.findByText("Уште 21 ден")).toBeTruthy();
    expect(screen.getByText("Издржливост (трка)")).toBeTruthy();
    expect(screen.getAllByText(/^77,4 кг/)).toHaveLength(2); // the latest weight and its list entry
    expect(screen.getByRole("button", { name: "Избриши 77,4 кг од 19 ное 2026" })).toBeTruthy();
    expect(MESSAGES.mk.home.daysToGo(11)).toBe("Уште 11 дена");
    expect(MESSAGES.mk.connections.workouts(1, "")).toMatch(/^1 тренинг,/);
    expect(MESSAGES.mk.connections.workouts(5, "")).toMatch(/^5 тренинзи,/);
  });

  it("uses German catalog parity and German refusal texts without leaking Macedonian", () => {
    const refused = new ApiError(422, "validation_failed", "Too much energy.", undefined, undefined, "energy_over_portion");
    expect(errorMessage(refused, "de")).toMatch(/kJ statt kcal/);
    expect(errorMessage(refused, "de")).not.toMatch(/наместо/);
    expect(MESSAGES.de.home.daysToGo(1)).toBe("Noch 1 Tag");
    expect(MESSAGES.de.home.daysToGo(5)).toBe("Noch 5 Tage");
    expect(Object.keys(MESSAGES.de).sort()).toEqual(Object.keys(MESSAGES.en).sort());
  });
});
