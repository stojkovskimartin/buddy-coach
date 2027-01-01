import { ApiError, NetworkError } from "@buddy/api-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { App } from "../App";
import type { CoachApi } from "../lib/session";
import { errorText } from ".";
import { MESSAGES } from "./messages";

const PROFILE = {
  birth_year: 1990,
  sex: "male" as const,
  height_cm: 180,
  weight_kg: 78,
  experience: "intermediate" as const,
  coach_style: "friendly" as const,
  available_days_per_week: 5,
  minutes_per_session: 60,
  timezone: "Europe/Zurich",
  locale: "mk-MK",
};

/** Only what the pages under test call; everything else fails loudly. */
function api(overrides: Partial<CoachApi> = {}): CoachApi {
  const base: Partial<CoachApi> = {
    login: vi.fn(async () => {
      throw new ApiError(401, "unauthenticated", "Email or password is incorrect.");
    }),
    restoreSession: vi.fn(async () => "none" as const),
    mfaStatus: vi.fn(async () => ({ totp: false, recovery_codes_left: 0 })),
    me: async () => ({ id: "u1", email: "athlete@example.com", is_active: true, created_at: "2026-01-01T00:00:00Z" }),
    listSessions: vi.fn(async () => []),
    revokeSession: vi.fn(async () => undefined),
    revokeOtherSessions: vi.fn(async () => undefined),
    forgetAccessToken: vi.fn(),
    logout: vi.fn(async () => undefined),
    getProfile: vi.fn(async () => PROFILE as never),
    listGoals: vi.fn(async () => []),
    getTodayCheckin: vi.fn(async () => null),
    deviceValues: vi.fn(async () => ({ day: "2026-11-20", sleep_hours: null, hrv_ms: null, resting_hr: null })),
    getTodayTargets: vi.fn(async () => null),
    getPlannedWeek: vi.fn(async () => null),
    listWeights: vi.fn(async () => ({ weights: [], trend: [] })),
    listCheckins: vi.fn(async () => []),
    listWorkouts: vi.fn(async () => []),
    getTrainingLoad: vi.fn(async () => ({
      today: { day: "2026-11-20", load: 0, fitness: 0, fatigue: 0, form: 0 },
      acute_chronic_ratio: null,
      ramp: { last_week_load: 0, this_week_load: 0, max_allowed_load: 0, verdict: "ok" as const },
      days: [],
      excluded_activities: [],
    })),
    recentFoods: vi.fn(async () => []),
    getMealDayBefore: vi.fn(async (day: string) => ({
      day,
      entries: [],
      totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 },
    })),
    getMealDay: vi.fn(async () => ({
      day: "2026-11-20",
      entries: [
        {
          id: "e1",
          meal: "breakfast" as const,
          name: "Овес",
          grams: 60,
          kcal: 228,
          protein_g: 8,
          carbs_g: 36,
          fat_g: 4,
          source: "manual" as const,
          barcode: null,
          day: "2026-11-20",
          eaten_at: "2026-11-20T07:00:00Z",
        },
      ],
      totals: { kcal: 228, protein_g: 8, carbs_g: 36, fat_g: 4 },
    })),
    listPhotos: vi.fn(async () => []),
    recognitionStatus: vi.fn(async () => ({ enabled: false, provider_label: null })),
    getConsents: vi.fn(async () => ({
      consents: [
        { purpose: "health_data" as const, granted: true, current: true, changed_at: "2026-11-18T10:00:00Z" },
        { purpose: "ai_coach" as const, granted: false, current: false, changed_at: null },
      ],
      ai_recipient: "Anthropic (USA)",
    })),
  };
  return { ...base, ...overrides } as CoachApi;
}

function renderIn(path: string, client: CoachApi, loggedIn: boolean, locale?: "en" | "de" | "mk") {
  window.history.pushState({}, "", path);
  return render(<App api={client} initiallyLoggedIn={loggedIn} {...(locale ? { locale } : {})} />);
}

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.lang = "en";
});

describe("Macedonian", () => {
  it("is chosen from the menu, remembered and marks the page as Macedonian", async () => {
    const first = renderIn("/", api(), true);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Overview" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "Македонски" }));

    expect(await screen.findByRole("navigation", { name: "Главно мени" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Преглед" })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("mk");
    expect(window.localStorage.getItem("buddy-locale")).toBe("mk");
    first.unmount();

    renderIn("/", api(), true); // a reload keeps the choice
    expect(await screen.findByRole("link", { name: "Преглед" })).toBeInTheDocument();
  });

  it("offers the language switch before logging in and shows server errors in Macedonian", async () => {
    renderIn("/login", api(), false, "mk");
    expect(screen.getByRole("heading", { name: "Добредојде повторно" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Јазик" })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Е-пошта"), "a@b.mk");
    await userEvent.type(screen.getByLabelText("Лозинка"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Најави се" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Е-поштата или лозинката не се точни");
    expect(alert).not.toHaveTextContent("incorrect");
  });

  it("asks the check-in questions and greets in Macedonian", async () => {
    renderIn("/", api(), true, "mk");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      /^(Добро утро|Добар ден|Добра вечер)$/,
    );
    const form = await screen.findByRole("form", { name: "Дневна проверка" });
    const sleep = within(form).getByRole("group", { name: "Како спиеше?" });
    expect(within(sleep).getByRole("radio", { name: "1 од 5 (Многу лошо)" })).toBeInTheDocument();
    expect(screen.getByText("Твоите цели")).toBeInTheDocument();
  });

  it("fills in the devices' values in Macedonian, with a decimal comma", async () => {
    const values = {
      day: "2026-11-20",
      sleep_hours: { value: 7.3, source: "whoop" as const },
      hrv_ms: { value: 48, source: "apple_health" as const },
      resting_hr: null,
    };
    renderIn("/", api({ deviceValues: vi.fn(async () => values) }), true, "mk");
    const form = await screen.findByRole("form", { name: "Дневна проверка" });
    const sleep = within(form).getByLabelText("Часови сон (по желба)");
    await waitFor(() => expect(sleep).toHaveValue("7,3"));
    expect(sleep).toHaveAccessibleDescription("Од WHOOP");
    expect(within(form).getByLabelText("Варијабилност на срцевиот ритам (ms)")).toHaveAccessibleDescription(
      "Од Apple Health",
    );
    await userEvent.clear(sleep);
    expect(within(form).getByRole("button", { name: "Користи 7,3 од WHOOP" })).toBeInTheDocument();
  });

  it("shows the quick actions and today's training in Macedonian", async () => {
    renderIn("/", api(), true, "mk");
    const group = await screen.findByRole("group", { name: "Брзи акции" });
    expect(screen.getByText(/^(понеделник|вторник|среда|четврток|петок|сабота|недела), \d+ [а-шј]+$/)).toBeInTheDocument();
    expect(within(group).getByRole("link", { name: "Внеси оброк" })).toBeInTheDocument();
    expect(within(group).getByRole("link", { name: "Внеси тренинг" })).toBeInTheDocument();
    expect(await within(group).findByRole("button", { name: "Внеси тежина" })).toBeInTheDocument();
    const card = screen.getByRole("region", { name: "Денешен тренинг" });
    expect(await within(card).findByText("Денес сè уште нема внесен тренинг.")).toBeInTheDocument();
    expect(card).toHaveTextContent("Оваа недела сè уште нема тренажно оптоварување.");
  });

  it("saves a new profile in the language the app is shown in", async () => {
    const client = api({
      getProfile: vi.fn(async () => null),
      updateProfile: vi.fn(async () => null),
      saveProfile: vi.fn(async (p) => ({ ...PROFILE, ...p }) as never),
    });
    renderIn("/onboarding", client, true, "mk");
    const form = await screen.findByRole("form", { name: "Профил" });
    await userEvent.type(within(form).getByLabelText("Година на раѓање"), "1994");
    await userEvent.selectOptions(within(form).getByLabelText("Пол"), "female");
    await userEvent.type(within(form).getByLabelText("Висина (см)"), "168");
    await userEvent.type(within(form).getByLabelText("Тежина (кг)"), "62");
    await userEvent.click(within(form).getByRole("button", { name: "Зачувај и продолжи" }));

    await vi.waitFor(() => expect(client.saveProfile).toHaveBeenCalledTimes(1));
    expect(vi.mocked(client.saveProfile).mock.calls[0]?.[0]).toMatchObject({ locale: "mk" });
  });

  it("shows the food diary with Macedonian meals and units", async () => {
    renderIn("/food", api(), true, "mk");
    expect(await screen.findByRole("heading", { name: "Појадок" })).toBeInTheDocument();
    expect(screen.getByText(/60 г · 228 ккал/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Додади храна" })).toBeInTheDocument();
  });

  it("asks for the food-photo consent and shows the estimates in Macedonian", async () => {
    URL.createObjectURL = vi.fn(() => "blob:photo");
    URL.revokeObjectURL = vi.fn();
    const client = api({
      listPhotos: vi.fn(async () => [
        { id: "p1", kind: "meal" as const, day: "2026-11-20", width: 1280, height: 960, created_at: "x" },
      ]),
      photoImage: vi.fn(async () => new Blob(["jpeg"])),
      recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: "none: a model on this server" })),
      recognisePhoto: vi.fn(async () => ({
        dish: "Pasta with tomato sauce",
        items: [{ name: "pasta", grams: 180 }],
        provider: "dev" as const,
      })),
      setConsent: vi.fn(async (purpose, granted) => ({ purpose, granted, current: granted, changed_at: "x" })),
    });
    renderIn("/food", client, true, "mk");
    await userEvent.click(await screen.findByRole("button", { name: "Препознај ја храната на фотографијата од оброк 1" }));
    const card = await screen.findByRole("region", { name: "Да дозволиш препознавање храна од фотографии?" });
    expect(card).toHaveTextContent("до: никој: модел на овој сервер");
    await userEvent.click(within(card).getByRole("button", { name: "Дозволи" }));
    expect(await screen.findByLabelText("Грамови (проценка)")).toHaveValue("180");
    expect(screen.getByLabelText("Храна")).toHaveValue("Тестенини"); // the table's name, not the model's
    expect(screen.getByText("Околу 254 ккал · протеини 9 г · јаглехидрати 51,5 г · масти 1,3 г")).toBeInTheDocument();
    expect(screen.queryByText(/pasta/i)).not.toBeInTheDocument();
    // Another name typed: the food assumed is named, and logged, in Macedonian.
    const name = screen.getByLabelText("Храна");
    await userEvent.clear(name);
    await userEvent.type(name, "spaghetti");
    expect(screen.getByText(/^Како Тестенини: околу 254 ккал/)).toBeInTheDocument();
    await userEvent.clear(name);
    await userEvent.type(name, "Тестенини");
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ products: [] }) }));
    vi.stubGlobal("fetch", fetchMock);
    await userEvent.click(screen.getByRole("button", { name: "Најди Тестенини во Open Food Facts" }));
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("search_terms=Pasta");
    expect(await screen.findByRole("button", { name: "Избери Тестенини" })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("names the progress periods in Macedonian", async () => {
    renderIn(
      "/progress",
      api({
        listDailyTotals: vi.fn(async () => []),
        getTrainingLoad: vi.fn(async () => ({
          days: [],
          today: { fitness: 0, fatigue: 0, form: 0 },
          acute_chronic_ratio: null,
        })) as never,
      }),
      true,
      "mk",
    );
    const period = await screen.findByRole("group", { name: "Период" });
    expect(within(period).getByRole("button", { name: "4 недели" })).toBeInTheDocument();
    expect(within(period).getByRole("button", { name: "1 година" })).toBeInTheDocument();
  });
});

describe("Macedonian details", () => {
  it("has two-step login in Macedonian, with the codes left counted", async () => {
    renderIn("/settings", api({ mfaStatus: vi.fn(async () => ({ totp: true, recovery_codes_left: 1 })) }), true, "mk");
    expect(await screen.findByText(/Преостануваат 1 код за обнова\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Исклучи најава во два чекора" })).toBeInTheDocument();
    expect(MESSAGES.mk.security.codesLeft(5)).toBe("Преостануваат 5 кодови за обнова.");
    expect(MESSAGES.mk.security.codesLeft(21)).toBe("Преостануваат 21 код за обнова.");
    expect(MESSAGES.en.security.codesLeft(1)).toBe("1 recovery code left.");
  });


  it("has the settings page in Macedonian, with a wrong password explained", async () => {
    const client = api({
      deleteAccount: vi.fn(async () => {
        throw new ApiError(403, "invalid_password", "The password is incorrect.");
      }),
    });
    renderIn("/settings", client, true, "mk");
    expect(await screen.findByRole("heading", { level: 1, name: "Поставки" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Поставки" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Преземи ги моите податоци" })).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Лозинка"), "погрешна");
    await userEvent.click(screen.getByRole("checkbox", { name: /трајно избришани/ }));
    await userEvent.click(screen.getByRole("button", { name: "Избриши ја мојата сметка" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Лозинката не е точна.");
  });

  it("asks for the AI coach consent in Macedonian and shows the privacy notice", async () => {
    renderIn("/coach", api(), true, "mk");
    expect(await screen.findByRole("heading", { name: "Да го вклучиш AI-тренерот?" })).toBeInTheDocument();
    expect(screen.getByText(/до: Anthropic \(САД\)\./)).toBeInTheDocument();

    renderIn("/privacy", api(), false, "mk");
    expect(await screen.findByRole("heading", { level: 1, name: "Политика за приватност" })).toBeInTheDocument();
    expect(screen.getByText(/Бараме твоја изречна согласност за обработка на здравствени податоци/)).toBeInTheDocument();
  });

  it("explains a missing consent in Macedonian", () => {
    expect(errorText(new ApiError(403, "consent_required", "This needs your consent."), "mk")).toBe(
      "За ова е потребна твоја согласност.",
    );
  });

  it("says which rule refused an entry, and how long a limit lasts", () => {
    const refused = (reason?: string) =>
      new ApiError(422, "validation_failed", "More energy than fits.", undefined, undefined, reason);
    expect(errorText(refused("energy_over_portion"), "mk")).toMatch(/kJ наместо ккал/);
    expect(errorText(refused("photo_format"), "mk")).toMatch(/^Фотографијата не може да се прочита/);
    expect(errorText(refused("energy_over_portion"), "en")).toBe("More energy than fits.");
    for (const reason of [undefined, "a_later_rule", "constructor"]) {
      expect(errorText(refused(reason), "mk")).toBe("Некои податоци не се точни. Провери ги и обиди се повторно.");
    }
    const limited = new ApiError(429, "too_many_attempts", "Please wait a few minutes.", undefined, 3000);
    expect(errorText(limited, "mk")).toBe("Премногу обиди. Обиди се повторно за 50 минути.");
    expect(errorText(limited, "en")).toBe("Too many attempts. Try again in 50 minutes.");
  });

  it("shows numbers to edit with a decimal comma and reads them back", async () => {
    const goal = {
      id: "g1", goal_type: "endurance_event", title: "Трка", sport: "running", target_weight_kg: null,
      event_distance_km: 1242.195, target_date: "2027-06-20", priority: "primary", status: "active",
    };
    const client = api({ listGoals: vi.fn(async () => [goal]) as never, updateGoal: vi.fn(async () => goal) as never });
    renderIn("/", client, true, "mk");
    await userEvent.click(await screen.findByRole("button", { name: "Измени ја целта „Трка“" }));
    const distance = screen.getByLabelText("Растојание (км)");
    expect(distance).toHaveValue("1242,195"); // no separator between thousands
    await userEvent.click(screen.getByRole("button", { name: "Зачувај ги промените" }));
    expect(client.updateGoal).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole("button", { name: "Измени ја целта „Трка“" }));
    await userEvent.clear(screen.getByLabelText("Растојание (км)"));
    await userEvent.type(screen.getByLabelText("Растојание (км)"), "21,1");
    await userEvent.click(screen.getByRole("button", { name: "Зачувај ги промените" }));
    expect(client.updateGoal).toHaveBeenCalledWith("g1", { event_distance_km: 21.1 });
  });

  it("shows a diary entry's grams with a decimal comma, and keeps finer ones that are not touched", async () => {
    const entry = {
      id: "e1", eaten_at: "2026-11-19T07:30:00Z", day: "2026-11-19", meal: "lunch", name: "Супа", grams: 200.52,
      kcal: 100, protein_g: 1, carbs_g: 2, fat_g: 3, source: "manual", barcode: null,
    };
    const totals = { kcal: 100, protein_g: 1, carbs_g: 2, fat_g: 3 };
    const client = api({ getMealDay: vi.fn(async () => ({ day: "2026-11-19", entries: [entry], totals })) as never });
    renderIn("/food", client, true, "mk");
    await userEvent.click(await screen.findByRole("button", { name: "Измени Супа" }));
    expect(screen.getByLabelText("Изедени грамови", { selector: "form.edit-entry input" })).toHaveValue("200,5");
    await userEvent.click(screen.getByRole("button", { name: "Зачувај ги промените" }));
    expect(screen.getByRole("button", { name: "Измени Супа" })).toHaveFocus(); // unchanged: nothing to send
  });

  it("says in Macedonian when a barcode is unknown", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(JSON.stringify({ status: 0 }), { status: 200 }));
    try {
      renderIn("/food", api(), true, "mk");
      await userEvent.type(await screen.findByLabelText("Баркод"), "4001234567890");
      await userEvent.click(screen.getByRole("button", { name: "Најди" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Нема храна со овој баркод");
    } finally {
      fetchMock.mockRestore();
    }
  });

  it("resets a forgotten password in Macedonian and counts the wait with Macedonian plurals", async () => {
    const client = api({
      forgotPassword: vi.fn(async () => {
        throw new ApiError(429, "too_many_attempts", "Too many attempts.", undefined, 1260);
      }),
    });
    renderIn("/login", client, false, "mk");
    await userEvent.click(screen.getByRole("button", { name: "Ја заборави лозинката?" }));
    const form = screen.getByRole("form", { name: "Побарај код" });
    await userEvent.type(within(form).getByLabelText("Е-пошта"), "a@b.mk");
    await userEvent.click(within(form).getByRole("button", { name: "Испрати код" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Премногу обиди.");
    expect(within(form).getByRole("button", { name: "Обиди се повторно за 21 минута" })).toBeDisabled();
    expect(client.forgotPassword).toHaveBeenCalledWith("a@b.mk", "mk");
    expect(MESSAGES.mk.verify.resendIn(60)).toBe("Испрати нов код за 1 минута");
    expect(MESSAGES.mk.verify.retryIn(45)).toBe("Обиди се повторно за 45 секунди");
    expect(MESSAGES.mk.verify.retryIn(1500)).toBe("Обиди се повторно за 25 минути");
    expect(MESSAGES.en.verify.retryIn(61)).toBe("Try again in 2 minutes");
    expect(MESSAGES.en.verify.retryIn(82_800)).toBe("Try again in 23 hours");
    expect(MESSAGES.mk.verify.retryIn(3600)).toBe("Обиди се повторно за 1 час");
    expect(MESSAGES.mk.verify.retryIn(7201)).toBe("Обиди се повторно за 3 часа");
  });

  it("writes weights with a decimal comma", async () => {
    const weight = { id: "w1", day: "2026-11-20", weight_kg: 77.4, source: "manual" };
    renderIn("/", api({ listWeights: vi.fn(async () => ({ weights: [weight], trend: [] })) as never }), true, "mk");
    expect(await screen.findByText("77,4")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Избриши 77,4 кг од 20 ное 2026" })).toBeInTheDocument();
  });
});

describe("Macedonian training", () => {
  it("logs a workout and names activities, sources and the ramp in Macedonian", async () => {
    const workout = {
      id: "r1",
      source: "fit_file" as const,
      activity: "trail_running" as const,
      started_at: "2026-11-18T06:30:00Z",
      day: "2026-11-18",
      duration_min: 75,
      distance_km: 12.5,
      elevation_gain_m: null,
      avg_hr: null,
      max_hr: null,
      kcal: null,
      rpe: 6,
      feeling: null,
      pain: false,
      load: 450,
      load_source: "rpe" as const,
    };
    const load = {
      today: { day: "2026-11-20", load: 0, fitness: 30, fatigue: 50, form: -20 },
      acute_chronic_ratio: 1.7,
      ramp: { last_week_load: 1000, this_week_load: 1600, max_allowed_load: 1300, verdict: "too_steep" as const },
      days: [],
      excluded_activities: [],
    };
    renderIn(
      "/training",
      api({ listWorkouts: vi.fn(async () => [workout]), getTrainingLoad: vi.fn(async () => load) }),
      true,
      "mk",
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Тренинг" })).toBeInTheDocument();
    expect(await screen.findByText(/расте побрзо од безбедното \(до 1\.300\)/)).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Внеси тренинг" });
    expect(within(form).getByRole("radio", { name: "Нордиско скијање" })).toBeInTheDocument();
    expect(within(form).getByRole("radio", { name: "Напор 10 од 10 (максимум)" })).toBeInTheDocument();
    expect(await screen.findByText("Датотека од часовник · 75 мин · 12,5 км · оптоварување 450")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Избриши Планинско трчање на / })).toBeInTheDocument();
  });

  it("offers the goal tabs and actions in Macedonian", async () => {
    const goal = {
      id: "g1",
      goal_type: "strength" as const,
      title: "Склек",
      sport: null,
      target_weight_kg: null,
      event_distance_km: null,
      target_date: null,
      priority: "primary" as const,
      status: "active" as const,
      created_at: "2026-11-18T10:00:00Z",
    };
    renderIn("/", api({ listGoals: vi.fn(async () => [goal]) }), true, "mk");
    expect(await screen.findByRole("button", { name: "Означи ја „Склек“ како постигната" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Кои цели" })).toHaveTextContent("АктивниЗавршени");
  });
});

describe("error texts", () => {
  it("keep the server's English text in English", () => {
    expect(errorText(new ApiError(409, "conflict", "An account with this email already exists."), "en")).toBe(
      "An account with this email already exists.",
    );
  });

  it("translate by code in Macedonian and never show English", () => {
    expect(errorText(new ApiError(409, "conflict", "An account exists."), "mk")).toBe(MESSAGES.mk.errors.conflict);
    expect(errorText(new ApiError(500, "something_new", "Boom."), "mk")).toBe(MESSAGES.mk.errors.unknown);
    expect(errorText(new NetworkError(new TypeError("Failed to fetch")), "mk")).toBe(MESSAGES.mk.errors.network);
    expect(errorText(new NetworkError(new TypeError("Failed to fetch")), "en")).toBe(
      "The server cannot be reached. Check your connection and try again.",
    );
    // A mistake in the code is no network failure, and its text is not for the user.
    expect(errorText(new TypeError("x is undefined"), "en")).toBe(MESSAGES.en.errors.unknown);
    const target = new ApiError(422, "target_not_below_weight", "To lose weight, the target must be below…");
    expect(errorText(target, "mk")).toBe("За слабеење, целната тежина мора да е под сегашната.");
    expect(errorText(target, "en")).toBe("To lose weight, the target must be below…");
    expect(errorText(new ApiError(422, "fit_unreadable", "This is not a FIT file."), "mk")).toMatch(
      /не е FIT, GPX или TCX датотека/,
    );
    expect(errorText("odd", "mk")).toBe(MESSAGES.mk.errors.unknown);
  });

  it("explain a reached photo limit in both languages", () => {
    const limit = new ApiError(429, "photo_quota_exceeded", "At most 20 meal photos per day. Try again tomorrow.");
    expect(errorText(limit, "en")).toBe("At most 20 meal photos per day. Try again tomorrow.");
    expect(errorText(limit, "mk")).toBe(MESSAGES.mk.errors.photo_quota_exceeded);
    expect(MESSAGES.mk.errors.photo_quota_exceeded).toMatch(/фотографии/);
  });
});

describe("switching the language", () => {
  it("shows a login error already on screen in the new language", async () => {
    renderIn("/login", api(), false);
    await userEvent.type(screen.getByLabelText("Email"), "a@b.mk");
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.");

    await userEvent.click(screen.getByRole("radio", { name: "Македонски" }));

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Е-поштата или лозинката не се точни");
    expect(alert).not.toHaveTextContent("incorrect");
  });

  it("shows a failed card and a form message already on screen in the new language", async () => {
    const client = api({
      getTodayCheckin: vi.fn(async () => Promise.reject(new NetworkError(new TypeError("Failed to fetch")))),
    });
    renderIn("/", client, true);
    const checkin = await screen.findByRole("region", { name: /How do you feel this morning|How is your day going|How was your day/ });
    expect(await within(checkin).findByRole("alert")).toHaveTextContent(MESSAGES.en.errors.network);
    const weight = screen.getByRole("region", { name: "Weight" });
    await userEvent.type(within(weight).getByLabelText("Weight now (kg)"), "5");
    await userEvent.click(within(weight).getByRole("button", { name: "Save weight" }));
    expect(within(weight).getByRole("alert")).toHaveTextContent("Enter a weight between 30 and 300 kg.");

    await userEvent.click(screen.getAllByRole("radio", { name: "Македонски" })[0]!);

    expect(within(checkin).getByRole("alert")).toHaveTextContent(MESSAGES.mk.errors.network);
    expect(within(weight).getByRole("alert")).toHaveTextContent("Внеси тежина помеѓу 30 и 300 кг.");
  });

  it.each([
    ["provider_error", MESSAGES.en.recognition.failed, MESSAGES.mk.recognition.failed],
    ["recognition_busy", MESSAGES.en.recognition.busy, MESSAGES.mk.recognition.busy],
    ["recognition_unavailable", MESSAGES.en.recognition.unavailable, MESSAGES.mk.recognition.unavailable],
    ["internal_error", "Broken.", MESSAGES.mk.errors.unknown],
  ])("shows a failed food recognition (%s) in the new language, without asking again", async (code, en, mk) => {
    URL.createObjectURL = vi.fn(() => "blob:photo");
    URL.revokeObjectURL = vi.fn();
    const recognisePhoto = vi.fn(async () => Promise.reject(new ApiError(500, code, "Broken.")));
    const client = api({
      listPhotos: vi.fn(async () => [
        { id: "p1", kind: "meal" as const, day: "2026-11-20", width: 1280, height: 960, created_at: "x" },
      ]),
      photoImage: vi.fn(async () => new Blob(["jpeg"])),
      recognitionStatus: vi.fn(async () => ({ enabled: true, provider_label: "none: a model on this server" })),
      getConsents: vi.fn(async () => ({
        consents: (["health_data", "food_photos_ai"] as const).map((purpose) => ({
          purpose,
          granted: true,
          current: true,
          changed_at: null,
        })),
        ai_recipient: "",
      })),
      recognisePhoto,
    });
    renderIn("/food", client, true);
    await userEvent.click(await screen.findByRole("button", { name: "Recognise the food on meal photo 1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(en);
    await userEvent.click(screen.getAllByRole("radio", { name: "Македонски" })[0]!);
    expect(screen.getByRole("alert")).toHaveTextContent(mk);
    expect(recognisePhoto).toHaveBeenCalledTimes(1);
  });

  it("shows the unreachable server in Macedonian", async () => {
    window.history.pushState({}, "", "/");
    render(<App api={api({ restoreSession: vi.fn(async () => "unavailable" as const) })} locale="mk" />);
    expect(await screen.findByRole("heading", { name: "Buddy Coach не е достапен" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Можеби си офлајн");
    expect(screen.getByRole("button", { name: "Обиди се повторно" })).toBeInTheDocument();
  });
});

describe("catalogs", () => {
  const leaves = (value: unknown, path = ""): [string, unknown][] =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value).flatMap(([k, v]) => leaves(v, path ? `${path}.${k}` : k))
      : [[path, value]];

  it("have the same keys in all languages and no empty German or Macedonian text", () => {
    const en = leaves(MESSAGES.en);
    const de = leaves(MESSAGES.de);
    const mk = leaves(MESSAGES.mk);
    expect(de.map(([k]) => k)).toEqual(en.map(([k]) => k));
    expect(mk.map(([k]) => k)).toEqual(en.map(([k]) => k));
    for (const list of [de, mk]) {
      for (const [key, value] of list) {
        if (typeof value === "string") expect(value.trim(), key).not.toBe("");
        if (Array.isArray(value)) for (const item of value) expect(String(item).trim(), key).not.toBe("");
      }
    }
  });

  it("uses German refusal texts without leaking Macedonian", () => {
    const err = new ApiError(422, "validation_failed", "Food cannot be logged in the future.", undefined, undefined, "food_in_future");
    expect(errorText(err, "de")).toBe("Essen kann nicht für einen zukünftigen Tag eingetragen werden.");
    expect(errorText(err, "mk")).toBe("Храна не може да се внесе за иден ден.");
  });
});
