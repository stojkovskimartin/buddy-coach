import { describe, expect, it, vi } from "vitest";

import {
  ApiError,
  BuddyClient,
  ConsentRequiredError,
  NetworkError,
  SERVER_OUTDATED,
  isHealthConsentRequired,
  memoryTokenStore, newMessageId,
  watchHealthConsent,
  type TokenPair,
} from "./index";

const BASE = "http://api.test";
const tokens = (n: number): TokenPair => ({
  access_token: `access-${n}`,
  refresh_token: `refresh-${n}`,
  token_type: "bearer",
  expires_in: 900,
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A fake API: routes by method + path, records calls. */
function fakeApi(handlers: Record<string, (req: Request) => Response | Promise<Response>>) {
  const calls: Request[] = [];
  const fetch = vi.fn(async (input: Request) => {
    calls.push(input.clone());
    const key = `${input.method} ${new URL(input.url).pathname}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`unexpected ${key}`);
    return handler(input);
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

describe("BuddyClient", () => {
  it("logs in and stores tokens", async () => {
    const api = fakeApi({ "POST /api/v1/auth/login": () => json(200, tokens(1)) });
    const store = memoryTokenStore();
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await client.login("a@b.ch", "long-password");

    expect(await store.get()).toEqual(tokens(1));
    expect(api.calls[0]?.headers.get("Authorization")).toBeNull();
  });

  it("sends the bearer token on protected calls", async () => {
    const api = fakeApi({ "GET /api/v1/goals": () => json(200, []) });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    await client.listGoals();

    expect(api.calls[0]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("refreshes once on 401 and retries the request", async () => {
    let goalCalls = 0;
    const api = fakeApi({
      "GET /api/v1/goals": (req) => {
        goalCalls += 1;
        return req.headers.get("Authorization") === "Bearer access-2"
          ? json(200, [])
          : json(401, { code: "unauthenticated", detail: "expired" });
      },
      "POST /api/v1/auth/refresh": () => json(200, tokens(2)),
    });
    const store = memoryTokenStore(tokens(1));
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await expect(client.listGoals()).resolves.toEqual([]);
    expect(goalCalls).toBe(2);
    expect((await store.get())?.access_token).toBe("access-2");
  });

  it("shares one refresh between parallel 401s", async () => {
    let refreshCalls = 0;
    const api = fakeApi({
      "GET /api/v1/goals": (req) =>
        req.headers.get("Authorization") === "Bearer access-2"
          ? json(200, [])
          : json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return json(200, tokens(2));
      },
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    await Promise.all([client.listGoals(), client.listGoals(), client.listGoals()]);

    expect(refreshCalls).toBe(1);
  });

  it("shares one refresh between two clients of one token store", async () => {
    let refreshCalls = 0;
    const api = fakeApi({
      "GET /api/v1/goals": (req) =>
        req.headers.get("Authorization") === "Bearer access-2"
          ? json(200, [])
          : json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": async () => {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return json(200, tokens(2));
      },
    });
    const store = memoryTokenStore(tokens(1));
    const client = () => new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await Promise.all([client().listGoals(), client().listGoals()]);

    expect(refreshCalls).toBe(1);
    expect(await store.get()).toEqual(tokens(2));
  });

  it.each([
    ["renewed", () => json(200, tokens(2)), ["refresh-1", "refresh-2"]],
    ["refused", () => json(401, { code: "unauthenticated", detail: "revoked" }), ["refresh-1"]],
  ])("stays logged out when a refresh is %s after the logout, and leaves no session behind", async (_, answer, revoked) => {
    let respond: () => void = () => undefined;
    const api = fakeApi({
      "GET /api/v1/goals": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": () => new Promise<Response>((resolve) => (respond = () => resolve(answer()))),
      "POST /api/v1/auth/logout": () => new Response(null, { status: 204 }),
    });
    const store = memoryTokenStore(tokens(1));
    const onSessionExpired = vi.fn();
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch, onSessionExpired });

    const call = client.listGoals().catch((e: unknown) => e);
    await vi.waitFor(() => expect(api.calls).toHaveLength(2));
    await client.logout();
    respond();

    expect(await call).toBeInstanceOf(ApiError);
    expect(await store.get()).toBeNull();
    expect(onSessionExpired).not.toHaveBeenCalled();
    const logouts = api.calls.filter((c) => c.url.endsWith("/logout"));
    expect(await Promise.all(logouts.map(async (c) => (await c.json()).refresh_token))).toEqual(revoked);
  });

  it("clears tokens and reports expiry when refresh fails", async () => {
    const api = fakeApi({
      "GET /api/v1/users/me": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": () => json(401, { code: "unauthenticated", detail: "revoked" }),
    });
    const store = memoryTokenStore(tokens(1));
    const onSessionExpired = vi.fn();
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: store,
      fetch: api.fetch,
      onSessionExpired,
    });

    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).toHaveBeenCalledOnce();
    expect(await store.get()).toBeNull();
  });

  it("changes a goal's status", async () => {
    const api = fakeApi({
      "PATCH /api/v1/goals/g-1": async (req) => json(200, { id: "g-1", ...(await req.json()) }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    expect((await client.updateGoalStatus("g-1", "achieved")).status).toBe("achieved");
    expect(await api.calls[0]?.json()).toEqual({ status: "achieved" });
  });

  it("edits a goal's fields and reports a goal that is not active", async () => {
    const api = fakeApi({
      "PATCH /api/v1/goals/g-1": async (req) => json(200, { id: "g-1", ...(await req.json()) }),
      "PATCH /api/v1/goals/done": () =>
        json(409, { code: "goal_not_active", detail: "Reactivate the goal before changing it." }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    const changes = { title: "Marathon", target_date: "2027-10-10", event_distance_km: null };
    expect((await client.updateGoal("g-1", changes)).title).toBe("Marathon");
    expect(await api.calls[0]?.json()).toEqual(changes);
    await expect(client.updateGoal("done", { title: "x" })).rejects.toMatchObject({
      status: 409,
      code: "goal_not_active",
    });
  });

  it("returns null profile before onboarding", async () => {
    const api = fakeApi({
      "GET /api/v1/profile": () => json(404, { code: "not_found", detail: "Profile not found." }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    expect(await client.getProfile()).toBeNull();
  });

  it("changes only the given profile fields, and nothing before onboarding", async () => {
    let known = true;
    const api = fakeApi({
      "PATCH /api/v1/profile": async (req) =>
        known
          ? json(200, { weight_kg: 79, ...(await req.json()) })
          : json(404, { code: "not_found", detail: "Profile not found." }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    expect(await client.updateProfile({ locale: "mk" })).toEqual({ weight_kg: 79, locale: "mk" });
    expect(await api.calls[0]?.json()).toEqual({ locale: "mk" });
    known = false;
    expect(await client.updateProfile({ locale: "mk" })).toBeNull();
  });

  it("returns today's nutrition targets, or null before onboarding", async () => {
    const targets = {
      day: "2026-11-19",
      goal: "maintain",
      kcal: 2700,
      protein_g: 130,
      carbs_g: 360,
      fat_g: 80,
      maintenance_kcal: 2700,
      floor_applied: false,
      training_kcal_estimated: true,
      reasons: [],
    };
    let onboarded = false;
    let paused = false;
    const api = fakeApi({
      "GET /api/v1/nutrition/targets/today": () =>
        paused
          ? json(404, { code: "targets_paused", detail: "There are no targets for now." })
          : onboarded
            ? json(200, targets)
            : json(404, { code: "not_found", detail: "No profile." }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    expect(await client.getTodayTargets()).toBeNull();
    onboarded = true;
    expect(await client.getTodayTargets()).toMatchObject({ kcal: 2700 });
    paused = true;
    expect(await client.getTodayTargets()).toBe("paused");
  });

  it("imports workouts in one batch", async () => {
    const api = fakeApi({
      "POST /api/v1/workouts/import": () => json(200, { created: 1, updated: 0, skipped: 0 }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });
    const run = {
      source: "apple_health" as const,
      external_id: "A1",
      activity: "running" as const,
      started_at: "2026-11-18T07:00:00.000Z",
      duration_min: 50,
    };

    expect(await client.importWorkouts([run])).toEqual({ created: 1, updated: 0, skipped: 0 });
    expect(await api.calls[0]?.json()).toEqual({ workouts: [run] });
  });

  describe("workouts", () => {
    const run = {
      id: "r1",
      source: "manual",
      activity: "running",
      started_at: "2026-11-19T07:00:00+01:00",
      day: "2026-11-19",
      duration_min: 45,
      rpe: 6,
      pain: false,
      load: 270,
      load_source: "rpe",
    };
    const authed = (routes: Parameters<typeof fakeApi>[0]) => {
      const api = fakeApi(routes);
      return { api, client: new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch }) };
    };

    it("logs a workout and lists a range", async () => {
      const { api, client } = authed({
        "POST /api/v1/workouts": () => json(201, run),
        "GET /api/v1/workouts": () => json(200, [run]),
      });
      const workout = {
        activity: "running" as const,
        started_at: "2026-11-19T07:00:00+01:00",
        duration_min: 45,
        rpe: 6,
      };
      expect(await client.logWorkout(workout)).toEqual(run);
      expect(await api.calls[0]?.json()).toEqual(workout);
      expect(await client.listWorkouts({ from: "2026-11-01", to: "2026-11-30" })).toEqual([run]);
      const query = new URL(api.calls[1]!.url).searchParams;
      expect([query.get("from"), query.get("to")]).toEqual(["2026-11-01", "2026-11-30"]);
    });

    it("sends only the feedback fields given", async () => {
      const { api, client } = authed({
        "PATCH /api/v1/workouts/r1/feedback": () => json(200, { ...run, feeling: 4 }),
      });
      expect((await client.workoutFeedback("r1", { feeling: 4, pain: true })).feeling).toBe(4);
      expect(await api.calls[0]?.json()).toEqual({ feeling: 4, pain: true });
    });

    it("edits only the fields given, and reports a synced workout", async () => {
      const { api, client } = authed({
        "PATCH /api/v1/workouts/r1": () => json(200, { ...run, duration_min: 50 }),
        "PATCH /api/v1/workouts/g1": () =>
          json(409, { code: "workout_synced", detail: "Only workouts logged by hand can be edited." }),
      });
      expect((await client.editWorkout("r1", { duration_min: 50, distance_km: null })).duration_min).toBe(50);
      expect(await api.calls[0]?.json()).toEqual({ duration_min: 50, distance_km: null });
      await expect(client.editWorkout("g1", { duration_min: 50 })).rejects.toMatchObject({
        status: 409,
        code: "workout_synced",
      });
    });

    it("deletes, and reports a missing workout", async () => {
      const { client } = authed({
        "DELETE /api/v1/workouts/r1": () => new Response(null, { status: 204 }),
        "DELETE /api/v1/workouts/gone": () =>
          json(404, { code: "not_found", detail: "Workout not found." }),
      });
      await expect(client.deleteWorkout("r1")).resolves.toBeUndefined();
      await expect(client.deleteWorkout("gone")).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("weights", () => {
    const authed = (routes: Parameters<typeof fakeApi>[0]) => {
      const api = fakeApi(routes);
      const client = new BuddyClient({
        baseUrl: BASE,
        tokens: memoryTokenStore(tokens(1)),
        fetch: api.fetch,
      });
      return { api, client };
    };

    it("logs and lists with a range", async () => {
      const weight = {
        id: "w1",
        source: "manual",
        measured_at: "2026-11-19T06:30:00Z",
        day: "2026-11-19",
        weight_kg: 77.4,
      };
      const { api, client } = authed({
        "POST /api/v1/body/weights": () => json(201, weight),
        "GET /api/v1/body/weights": () => json(200, { weights: [weight], trend: [] }),
      });
      expect(await client.logWeight({ weight_kg: 77.4 })).toEqual(weight);
      expect(await api.calls[0]?.json()).toEqual({ weight_kg: 77.4 });

      expect((await client.listWeights({ from: "2026-08-22" })).weights).toHaveLength(1);
      expect(new URL(api.calls[1]!.url).searchParams.get("from")).toBe("2026-08-22");
    });

    it("imports smart-scale weights in one batch", async () => {
      const { api, client } = authed({
        "POST /api/v1/body/weights/import": () => json(200, { created: 1, updated: 0, skipped: 0 }),
      });
      const reading = {
        source: "health_connect" as const,
        external_id: "hc-1",
        measured_at: "2026-11-19T06:30:00Z",
        weight_kg: 77.6,
      };
      expect(await client.importWeights([reading])).toEqual({ created: 1, updated: 0, skipped: 0 });
      expect(await api.calls[0]?.json()).toEqual({ weights: [reading] });
    });

    it("sends the phone's nights and deletes them again", async () => {
      const { client, api } = authed({
        "POST /api/v1/recovery/import": () => json(200, { created: 1, updated: 0, skipped: 0 }),
        "DELETE /api/v1/recovery/apple_health": () => new Response(null, { status: 204 }),
        "DELETE /api/v1/recovery/health_connect": () => json(500, { code: "internal", detail: "Down." }),
      });
      const night = { ended_at: "2026-11-19T06:00:00Z", sleep_min: 420 };
      expect(await client.importNights("apple_health", [night])).toEqual({ created: 1, updated: 0, skipped: 0 });
      expect(await api.calls[0]?.json()).toEqual({ source: "apple_health", nights: [night] });
      await client.deleteNights("apple_health");
      await expect(client.deleteNights("health_connect")).rejects.toThrow("Down.");
    });

    it("deletes, and reports a missing weight", async () => {
      const { client } = authed({
        "DELETE /api/v1/body/weights/w1": () => new Response(null, { status: 204 }),
        "DELETE /api/v1/body/weights/gone": () =>
          json(404, { code: "not_found", detail: "Weight not found." }),
      });
      await expect(client.deleteWeight("w1")).resolves.toBeUndefined();
      await expect(client.deleteWeight("gone")).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("food diary", () => {
    it("adds, reads a day and deletes", async () => {
      const day = { day: "2026-11-19", entries: [], totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 } };
      const api = fakeApi({
        "POST /api/v1/meals/entries": () => json(201, { id: "m1" }),
        "GET /api/v1/meals/entries": () => json(200, day),
        "DELETE /api/v1/meals/entries/m1": () => new Response(null, { status: 204 }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      const entry = { meal: "lunch" as const, name: "Rice", grams: 150, kcal: 195, protein_g: 4, carbs_g: 42, fat_g: 0.5 };
      await client.logMeal(entry);
      expect(await api.calls[0]?.json()).toEqual(entry);
      expect(await client.getMealDay("2026-11-18")).toEqual(day);
      expect(new URL(api.calls[1]!.url).searchParams.get("day")).toBe("2026-11-18");
      await client.getMealDay();
      expect(new URL(api.calls[2]!.url).searchParams.has("day")).toBe(false);
      await expect(client.deleteMeal("m1")).resolves.toBeUndefined();
    });

    it("copies a meal, removes several entries, and reads the day before", async () => {
      const api = fakeApi({
        "POST /api/v1/meals/copies": () => json(201, [{ id: "c1" }, { id: "c2" }]),
        "DELETE /api/v1/meals/entries": () => new Response(null, { status: 204 }),
        "GET /api/v1/meals/entries": () => json(200, { day: "2026-02-28", entries: [] }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      const copy = { id: "r1", entries: ["m1", "m2"], day: "2026-11-19", only_if_empty: true };
      expect((await client.copyMeal(copy)).map((e) => e.id)).toEqual(["c1", "c2"]);
      expect(await api.calls[0]?.json()).toEqual(copy);
      await expect(client.deleteMeals(["c1", "c2"])).resolves.toBeUndefined();
      expect(new URL(api.calls[1]!.url).searchParams.getAll("id")).toEqual(["c1", "c2"]);
      await client.getMealDayBefore("2026-03-01");
      expect(new URL(api.calls[2]!.url).searchParams.get("day")).toBe("2026-02-28");
    });

    it("corrects an entry, reports one that is not yours, and reads the recent foods", async () => {
      const api = fakeApi({
        "PATCH /api/v1/meals/entries/m1": () => json(200, { id: "m1", grams: 120 }),
        "PATCH /api/v1/meals/entries/x": () => json(404, { code: "not_found", detail: "Diary entry not found." }),
        "GET /api/v1/meals/recent": () => json(200, [{ id: "m1", name: "Rice" }]),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      expect((await client.editMeal("m1", { grams: 120 })).grams).toBe(120);
      expect(await api.calls[0]?.json()).toEqual({ grams: 120 });
      await expect(client.editMeal("x", { grams: 120 })).rejects.toMatchObject({ status: 404 });
      expect((await client.recentFoods()).map((f) => f.name)).toEqual(["Rice"]);
    });
  });

  it("reads daily food totals and the training load with their ranges", async () => {
    const api = fakeApi({
      "GET /api/v1/meals/daily": () => json(200, []),
      "GET /api/v1/training/load": () => json(200, { days: [] }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await client.listDailyTotals({ from: "2026-10-23", to: "2026-11-19" });
    expect(new URL(api.calls[0]!.url).searchParams.get("from")).toBe("2026-10-23");
    await client.getTrainingLoad(90);
    expect(new URL(api.calls[1]!.url).searchParams.get("days")).toBe("90");
  });

  it("uploads a photo as its raw bytes and reads its image as a blob", async () => {
    const photo = { id: "p1", kind: "meal", day: "2026-11-19", width: 1280, height: 960, created_at: "x" };
    const api = fakeApi({
      "POST /api/v1/photos": () => json(201, photo),
      "GET /api/v1/photos/p1/image": () => new Response(new Blob(["jpeg"], { type: "image/jpeg" })),
      "DELETE /api/v1/photos/p1": () => new Response(null, { status: 204 }),
      "GET /api/v1/photos": () => json(200, [photo]),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    const image = new Blob(["raw-png"], { type: "image/png" });

    expect(await client.uploadPhoto("meal", image)).toEqual(photo);
    const sent = api.calls[0]!;
    expect(new URL(sent.url).searchParams.get("kind")).toBe("meal");
    expect(sent.headers.get("Content-Type")).toBe("image/png");
    expect(await sent.text()).toBe("raw-png");

    expect(await (await client.photoImage("p1")).text()).toBe("jpeg");
    expect(new URL(api.calls[1]!.url).searchParams.get("size")).toBe("thumb");
    expect(await client.listPhotos({ kind: "meal" })).toHaveLength(1);
    await expect(client.deletePhoto("p1")).resolves.toBeUndefined();
  });

  it("sends the optional upload id query parameter on uploadPhoto", async () => {
    const photo = { id: "p1", kind: "meal", day: "2026-11-19", width: 1280, height: 960, created_at: "x" };
    const api = fakeApi({ "POST /api/v1/photos": () => json(201, photo) });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    const uploadId = "11111111-1111-4111-8111-111111111111";

    await client.uploadPhoto("meal", new Blob(["raw"], { type: "image/jpeg" }), uploadId);
    expect(new URL(api.calls[0]!.url).searchParams.get("id")).toBe(uploadId);
  });

  it("loads the current planned week and returns null on 404", async () => {
    const week = {
      week_start: "2026-11-16",
      today: "2026-11-18",
      goal: "general_fitness",
      phase: "base",
      target_load: 300,
      max_allowed_load: 330,
      ramp_verdict: "ok",
      adapted_for_readiness: null,
      pain_reported: false,
      today_session: { day: "2026-11-18", kind: "easy", duration_min: 45, target_rpe: 4, estimated_load: 180 },
      sessions: [],
    };
    const ok = fakeApi({ "GET /api/v1/planning/week": () => json(200, week) });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: ok.fetch });
    expect(await client.getPlannedWeek()).toEqual(week);

    const missing = fakeApi({ "GET /api/v1/planning/week": () => json(404, { code: "not_found", detail: "No profile." }) });
    const client404 = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: missing.fetch });
    expect(await client404.getPlannedWeek()).toBeNull();
  });

  it("carries the purpose of a consent_required refusal", async () => {
    const api = fakeApi({
      "POST /api/v1/photos/p1/recognition": () =>
        json(403, { code: "consent_required", detail: "Needs consent.", purpose: "food_photos_ai" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.recognisePhoto("p1")).rejects.toMatchObject({
      status: 403,
      code: "consent_required",
      purpose: "food_photos_ai",
    });
  });

  it("throws a typed error when the health-data consent is missing", async () => {
    const api = fakeApi({
      "GET /api/v1/meals/entries": () =>
        json(403, { code: "consent_required", detail: "Needs consent.", purpose: "health_data" }),
      "GET /api/v1/goals": () => json(403, { code: "forbidden", detail: "No." }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    const error = await client.getMealDay().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConsentRequiredError);
    expect(error).toBeInstanceOf(ApiError);
    expect(isHealthConsentRequired(error)).toBe(true);
    const other = await client.listGoals().catch((e: unknown) => e);
    expect(other).not.toBeInstanceOf(ConsentRequiredError);
    expect(isHealthConsentRequired(other)).toBe(false);
    expect(api.calls).toHaveLength(2); // a 403 is never refreshed or retried
  });

  it("reports a health-data refusal from any call, and only that one", async () => {
    const onRequired = vi.fn();
    const api = watchHealthConsent(
      {
        label: "fake",
        meals: async () => {
          throw new ConsentRequiredError("Needs consent.", "health_data");
        },
        recognise: async () => {
          throw new ConsentRequiredError("Needs consent.", "food_photos_ai");
        },
        goals: async () => ["g1"],
        sync: () => 3,
      },
      onRequired,
    );
    await expect(api.meals()).rejects.toBeInstanceOf(ConsentRequiredError);
    expect(onRequired).toHaveBeenCalledTimes(1);
    await expect(api.recognise()).rejects.toMatchObject({ purpose: "food_photos_ai" });
    await expect(api.goals()).resolves.toEqual(["g1"]);
    expect(api.sync()).toBe(3);
    expect(api.label).toBe("fake");
    expect(onRequired).toHaveBeenCalledTimes(1);
  });

  it("reads the recognition status and recognises a meal photo, cancellable", async () => {
    const recognition = { dish: "Rice", items: [{ name: "rice", grams: 150 }], provider: "dev" };
    const api = fakeApi({
      "GET /api/v1/food-recognition/status": () => json(200, { enabled: true, provider_label: "x" }),
      "POST /api/v1/photos/p1/recognition": () => json(200, recognition),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    expect(await client.recognitionStatus()).toEqual({ enabled: true, provider_label: "x" });
    expect(await client.recognisePhoto("p1")).toEqual(recognition);

    const controller = new AbortController();
    await client.recognisePhoto("p1", controller.signal);
    controller.abort();
    expect(api.calls[2]!.signal.aborted).toBe(true); // the request carries the caller's signal
  });

  it("uploads a FIT file and reads where data comes from", async () => {
    const api = fakeApi({
      "POST /api/v1/workouts/fit": () => json(200, { created: 1, updated: 0 }),
      "GET /api/v1/workouts/sources": () => json(200, [{ source: "fit_file", workouts: 1, last_at: "x" }]),
      "GET /api/v1/body/weights/sources": () => json(200, []),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    expect(await client.uploadFit(new Blob(["fit-bytes"]))).toEqual({ created: 1, updated: 0 });
    expect(api.calls[0]!.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(await api.calls[0]!.text()).toBe("fit-bytes");
    expect(await client.workoutSources()).toHaveLength(1);
    expect(await client.weightSources()).toEqual([]);
  });

  it("sets an account's import choices and reads its sync history", async () => {
    const run = { started_at: "x", trigger: "manual", outcome: "ok", created: 1, updated: 0, skipped: 0, error_code: null };
    const api = fakeApi({
      "PUT /api/v1/integrations/withings/imports": () => json(200, { provider: "withings", imports: [] }),
      "GET /api/v1/integrations/withings/runs": () => json(200, [run]),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    expect((await client.setIntegrationImports("withings", [])).imports).toEqual([]);
    expect(await api.calls[0]!.json()).toEqual({ imports: [] });
    expect(await client.integrationRuns("withings")).toEqual([run]);
  });

  describe("check-ins", () => {
    const checkin = {
      day: "2026-11-18",
      sleep_quality: 4,
      soreness: 3,
      mood: 5,
      sleep_hours: null,
      hrv_ms: null,
      resting_hr: null,
      pain: false,
      readiness: { score: 72, level: "green", limiting_factors: [] },
    };

    it("returns null when today's check-in is missing", async () => {
      const api = fakeApi({
        "GET /api/v1/checkins/today": () => json(404, { code: "not_found", detail: "None yet." }),
      });
      const client = new BuddyClient({
        baseUrl: BASE,
        tokens: memoryTokenStore(tokens(1)),
        fetch: api.fetch,
      });
      expect(await client.getTodayCheckin()).toBeNull();
    });

    it("saves a new check-in (201) and returns its readiness", async () => {
      const api = fakeApi({ "PUT /api/v1/checkins/2026-11-18": () => json(201, checkin) });
      const client = new BuddyClient({
        baseUrl: BASE,
        tokens: memoryTokenStore(tokens(1)),
        fetch: api.fetch,
      });

      const saved = await client.saveCheckin("2026-11-18", { sleep_quality: 4, soreness: 3, mood: 5 });

      expect(saved.readiness.score).toBe(72);
      expect(await api.calls[0]?.json()).toEqual({ sleep_quality: 4, soreness: 3, mood: 5 });
    });

    it("saves today's check-in without sending a date", async () => {
      const api = fakeApi({ "PUT /api/v1/checkins/today": () => json(201, checkin) });
      const client = new BuddyClient({
        baseUrl: BASE,
        tokens: memoryTokenStore(tokens(1)),
        fetch: api.fetch,
      });

      expect((await client.saveTodayCheckin({ sleep_quality: 4, soreness: 3, mood: 5 })).day).toBe(
        "2026-11-18",
      );
    });

    it("lists check-ins with the from/to range", async () => {
      const api = fakeApi({ "GET /api/v1/checkins": () => json(200, [checkin]) });
      const client = new BuddyClient({
        baseUrl: BASE,
        tokens: memoryTokenStore(tokens(1)),
        fetch: api.fetch,
      });

      expect(await client.listCheckins({ from: "2026-11-01", to: "2026-11-18" })).toHaveLength(1);
      const url = new URL(api.calls[0]!.url);
      expect(url.searchParams.get("from")).toBe("2026-11-01");
      expect(url.searchParams.get("to")).toBe("2026-11-18");
    });
  });

  it("says the server is outdated when an endpoint does not exist there", async () => {
    const api = fakeApi({ "GET /api/v1/meals/daily": () => json(404, { detail: "Not Found" }) });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.listDailyTotals()).rejects.toMatchObject({
      status: 404,
      code: "server_outdated",
      message: SERVER_OUTDATED,
    });
  });

  it("turns problem details into ApiError", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/register": () =>
        json(403, { code: "registration_closed", detail: "This server does not take new accounts." }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });

    const error = await client.register("a@b.ch", "long-password", true).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: "registration_closed" });
  });

  it("sends the health-data consent and the mail language with the sign-up", async () => {
    const api = fakeApi({ "POST /api/v1/auth/register": () => json(202, { status: "check_email" }) });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });

    expect(await client.register("a@b.ch", "long-password", true, "mk")).toEqual({ status: "check_email" });

    expect(await api.calls[0]?.json()).toEqual({
      email: "a@b.ch",
      password: "long-password",
      health_data_consent: true,
      health_data_consent_version: 3,
      locale: "mk",
    });
  });

  it("verifies the address with the code and stores the tokens", async () => {
    const api = fakeApi({ "POST /api/v1/auth/verify": () => json(200, tokens(2)) });
    const store = memoryTokenStore();
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await client.verify("a@b.ch", "042317", "long-password");

    expect(await api.calls[0]?.json()).toEqual({ email: "a@b.ch", code: "042317", password: "long-password" });
    expect(api.calls[0]?.headers.get("Authorization")).toBeNull();
    expect(await store.get()).toEqual(tokens(2));
  });

  it("asks for codes and resets the password without a session", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/verify/resend": () => json(202, { status: "check_email" }),
      "POST /api/v1/auth/password/forgot": () => json(202, { status: "check_email" }),
      "POST /api/v1/auth/password/reset": () => json(200, { status: "ok" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });

    await client.resendVerification("a@b.ch", "en");
    await client.forgotPassword("a@b.ch");
    await client.resetPassword("a@b.ch", "123456", "new-long-password");

    expect(await api.calls[0]?.json()).toEqual({ email: "a@b.ch", locale: "en" });
    expect(await api.calls[1]?.json()).toEqual({ email: "a@b.ch" });
    expect(await api.calls[2]?.json()).toEqual({
      email: "a@b.ch",
      code: "123456",
      new_password: "new-long-password",
    });
  });

  it("keeps the session on a 401 from a code endpoint (no refresh loop)", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/verify": () => json(401, { code: "unauthenticated", detail: "x" }),
    });
    const onSessionExpired = vi.fn();
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch, onSessionExpired });

    await expect(client.verify("a@b.ch", "123456", "pw")).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(api.calls).toHaveLength(1);
  });

  it("reports too many attempts with its code", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/login": () =>
        json(429, {
          code: "too_many_attempts",
          detail: "Too many attempts. Please wait a few minutes and try again.",
          retry_after: 840,
        }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });

    await expect(client.login("a@b.ch", "pw")).rejects.toMatchObject({
      status: 429,
      code: "too_many_attempts",
      retryAfter: 840,
    });
  });

  it("passes on which rule refused an entry", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/login": () => json(422, { code: "validation_failed", detail: "No.", reason: "under_age" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });
    await expect(client.login("a@b.ch", "pw")).rejects.toMatchObject({ code: "validation_failed", reason: "under_age" });
  });

  it("reads consents and sets one by purpose", async () => {
    const api = fakeApi({
      "GET /api/v1/privacy/consents": () => json(200, { consents: [], ai_recipient: "Anthropic (USA)" }),
      "PUT /api/v1/privacy/consents/ai_coach": () =>
        json(200, { purpose: "ai_coach", granted: true, current: true, changed_at: "2026-11-24T09:00:00Z" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    expect((await client.getConsents()).ai_recipient).toBe("Anthropic (USA)");
    expect((await client.setConsent("ai_coach", true)).current).toBe(true);
    expect(await api.calls[1]?.json()).toEqual({ granted: true, version: 2 });
  });

  it("retries a POST with its body after refreshing", async () => {
    const bodies: unknown[] = [];
    const api = fakeApi({
      "POST /api/v1/coach/chat": async (req) => {
        bodies.push(await req.json());
        return req.headers.get("Authorization") === "Bearer access-2"
          ? json(200, { reply: "ok" })
          : json(401, { code: "unauthenticated", detail: "expired" });
      },
      "POST /api/v1/auth/refresh": () => json(200, tokens(2)),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    await expect(client.chat("hello")).resolves.toMatchObject({ reply: "ok" });
    expect(bodies).toEqual([{ message: "hello" }, { message: "hello" }]);
  });

  it("reads, continues and clears the coach conversation", async () => {
    const seen: string[] = [];
    const bodies: unknown[] = [];
    const page = { turns: [], has_more: false };
    const api = fakeApi({
      "GET /api/v1/coach/conversation": (req) => {
        seen.push(new URL(req.url).search);
        return json(200, page);
      },
      "POST /api/v1/coach/chat": async (req) => {
        bodies.push(await req.json());
        return json(200, { reply: "ok" });
      },
      "POST /api/v1/coach/turns/3f1c/release": async (req) => {
        bodies.push(await req.json());
        return json(200, { flag: null });
      },
      "DELETE /api/v1/coach/conversation": () => new Response(null, { status: 204 }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    await expect(client.coachConversation()).resolves.toEqual(page);
    await client.coachConversation({ limit: 5, before: "abc" });
    expect(seen).toEqual(["", "?limit=5&before=abc"]);
    await client.chat("hello", "3f1c");
    expect(bodies).toEqual([{ message: "hello", id: "3f1c" }]);
    await expect(client.releaseRedFlag({ turn_id: "3f1c", safety_category: "injury" })).resolves.toBeNull();
    expect(bodies[1]).toEqual({ safety_category: "injury" });
    await expect(client.clearCoachConversation()).resolves.toBeUndefined();
  });

  it("makes message ids without crypto.randomUUID too", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/;
    vi.stubGlobal("crypto", {});
    const ids = [newMessageId(), newMessageId()];
    vi.unstubAllGlobals();
    for (const id of ids) expect(id).toMatch(uuid);
    expect(ids[0]).not.toBe(ids[1]);
    expect(newMessageId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("reports a conversation that could not be cleared", async () => {
    const api = fakeApi({
      "DELETE /api/v1/coach/conversation": () => json(500, { code: "internal_error", detail: "down" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.clearCoachConversation()).rejects.toBeInstanceOf(ApiError);
  });

  it("does not loop when the retried request is also rejected", async () => {
    let chatCalls = 0;
    const api = fakeApi({
      "POST /api/v1/coach/chat": () => {
        chatCalls += 1;
        return json(401, { code: "unauthenticated", detail: "still no" });
      },
      "POST /api/v1/auth/refresh": () => json(200, tokens(2)),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    await expect(client.chat("hello")).rejects.toBeInstanceOf(ApiError);
    expect(chatCalls).toBe(2);
  });

  it.each([429, 500, 503])("keeps the session when refresh answers %i", async (status) => {
    const api = fakeApi({
      "GET /api/v1/users/me": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": () => json(status, { code: "x", detail: "busy" }),
    });
    const store = memoryTokenStore(tokens(1));
    const onSessionExpired = vi.fn();
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch, onSessionExpired });

    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(await store.get()).toEqual(tokens(1));
  });

  it("reports a request that reached no server with its own error, also on the retry after a refresh", async () => {
    const down = fakeApi({
      "GET /api/v1/users/me": () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: down.fetch });
    await expect(client.me()).rejects.toBeInstanceOf(NetworkError);

    let calls = 0;
    const lost = fakeApi({
      "GET /api/v1/users/me": () => {
        if (calls++) throw new TypeError("Failed to fetch");
        return json(401, { code: "unauthenticated", detail: "expired" });
      },
      "POST /api/v1/auth/refresh": () => json(200, tokens(2)),
    });
    const retrying = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: lost.fetch });
    await expect(retrying.me()).rejects.toBeInstanceOf(NetworkError);
  });

  it("reports a connection lost while the answer is read the same way, for JSON, errors and files", async () => {
    const cut = (status: number) =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new TypeError("terminated"));
          },
        }),
        { status, headers: { "Content-Type": "application/json" } },
      );
    const api = fakeApi({
      "GET /api/v1/users/me": () => cut(200),
      "GET /api/v1/goals": () => cut(500),
      "GET /api/v1/photos/p1/image": () => cut(200),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.me()).rejects.toBeInstanceOf(NetworkError);
    await expect(client.listGoals()).rejects.toBeInstanceOf(NetworkError);
    await expect(client.photoImage("p1", "thumb")).rejects.toBeInstanceOf(NetworkError);
  });

  it("leaves reading an answer the app cancelled an abort", async () => {
    const controller = new AbortController();
    const api = fakeApi({
      "POST /api/v1/photos/p1/recognition": () =>
        new Response(
          new ReadableStream({
            pull(stream) {
              controller.abort();
              stream.error(new DOMException("Aborted", "AbortError"));
            },
          }),
          { status: 200 },
        ),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.recognisePhoto("p1", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("leaves a request the app cancelled an abort, not a network failure", async () => {
    const controller = new AbortController();
    const api = fakeApi({
      "POST /api/v1/photos/p1/recognition": () => {
        controller.abort();
        throw new DOMException("Aborted", "AbortError");
      },
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
    await expect(client.recognisePhoto("p1", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("keeps the session when the network fails during refresh", async () => {
    const api = fakeApi({
      "GET /api/v1/users/me": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/refresh": () => {
        throw new TypeError("network down");
      },
    });
    const store = memoryTokenStore(tokens(1));
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await expect(client.me()).rejects.toBeInstanceOf(ApiError);
    expect(await store.get()).toEqual(tokens(1));
  });

  it("logout clears tokens and revokes the refresh token", async () => {
    const api = fakeApi({ "POST /api/v1/auth/logout": () => new Response(null, { status: 204 }) });
    const store = memoryTokenStore(tokens(1));
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await client.logout();

    expect(await store.get()).toBeNull();
    expect(await api.calls[0]?.json()).toEqual({ refresh_token: "refresh-1" });
  });

  it("downloads the data export as a blob", async () => {
    const api = fakeApi({ "GET /api/v1/privacy/export": () => json(200, { account: {} }) });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    const file = await client.exportData();

    expect(JSON.parse(await file.text())).toEqual({ account: {} });
    expect(api.calls[0]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("downloads the ZIP export as a blob", async () => {
    const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3]);
    const api = fakeApi({
      "GET /api/v1/privacy/export.zip": () =>
        new Response(zip, { status: 200, headers: { "Content-Type": "application/zip" } }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    const file = await client.exportArchive();

    expect(new Uint8Array(await file.arrayBuffer())).toEqual(zip);
    expect(file.type).toBe("application/zip");
    expect(api.calls[0]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("downloads the planned week and a planned workout as files", async () => {
    const file = (text: string, type: string) => () =>
      new Response(text, { status: 200, headers: { "Content-Type": type } });
    const api = fakeApi({
      "GET /api/v1/planning/week/export.ics": file("BEGIN:VCALENDAR", "text/calendar"),
      "GET /api/v1/planning/days/2026-12-30/export.zwo": file("<workout_file/>", "application/xml"),
      "GET /api/v1/planning/days/2026-12-31/export.zwo": () =>
        json(422, { code: "validation_failed", detail: "Rest days have no workout.", reason: "rest_day" }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    expect(await (await client.exportPlannedWeek()).text()).toBe("BEGIN:VCALENDAR");
    expect(await (await client.exportPlannedWorkout("2026-12-30")).text()).toBe("<workout_file/>");
    await expect(client.exportPlannedWorkout("2026-12-31")).rejects.toMatchObject({
      status: 422,
      reason: "rest_day",
    });
  });

  it("refuses a fourth ZIP export in an hour with too_many_attempts", async () => {
    const api = fakeApi({
      "GET /api/v1/privacy/export.zip": () =>
        json(429, { code: "too_many_attempts", detail: "Too many attempts." }),
    });
    const client = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: api.fetch,
    });

    await expect(client.exportArchive()).rejects.toMatchObject({ status: 429, code: "too_many_attempts" });
  });

  it("prepares a download whose address holds no secret", async () => {
    const api = fakeApi({
      "POST /api/v1/privacy/export/ticket": () => new Response(null, { status: 204 }),
    });
    const client = new BuddyClient({ baseUrl: `${BASE}/`, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    expect(await client.exportDownload()).toBe(`${BASE}/api/v1/privacy/export/download`);
    expect(api.calls[0]?.credentials).toBe("include"); // the answer's cookie is kept
  });

  it("prepares no download while another one runs", async () => {
    const api = fakeApi({
      "POST /api/v1/privacy/export/ticket": () => json(429, { code: "export_running", detail: "Still running." }),
    });
    const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

    await expect(client.exportDownload()).rejects.toMatchObject({ status: 429, code: "export_running" });
  });

  it("deletes the account with the password and clears the tokens", async () => {
    const api = fakeApi({ "POST /api/v1/account/delete": () => new Response(null, { status: 204 }) });
    const store = memoryTokenStore(tokens(1));
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await client.deleteAccount("long-password");

    expect(await api.calls[0]?.json()).toEqual({ password: "long-password" });
    expect(await store.get()).toBeNull();
  });

  it("keeps the session when the password is wrong (403, no refresh)", async () => {
    const api = fakeApi({
      "POST /api/v1/account/delete": () =>
        json(403, { code: "invalid_password", detail: "The password is incorrect." }),
    });
    const store = memoryTokenStore(tokens(1));
    const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

    await expect(client.deleteAccount("wrong")).rejects.toMatchObject({
      status: 403,
      code: "invalid_password",
    });
    expect(api.calls).toHaveLength(1);
    expect(await store.get()).toEqual(tokens(1));
  });

  describe("two-step login", () => {
    const required = { status: "mfa_required", mfa_token: "mfa-1", methods: ["totp", "recovery_code"], expires_in: 300 };

    it("stores nothing until the second step, then the tokens of /auth/mfa", async () => {
      const api = fakeApi({
        "POST /api/v1/auth/login": () => json(200, required),
        "POST /api/v1/auth/mfa": () => json(200, tokens(3)),
      });
      const store = memoryTokenStore();
      const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

      const step = await client.login("a@b.ch", "long-password");

      expect(step).toEqual(required);
      expect(await store.get()).toBeNull();
      await client.completeMfa("mfa-1", "totp", "123456");
      expect(await api.calls[1]?.json()).toEqual({ mfa_token: "mfa-1", method: "totp", code: "123456" });
      expect(api.calls[1]?.headers.get("Authorization")).toBeNull();
      expect(await store.get()).toEqual(tokens(3));
    });

    it("stores the tokens of a login without 2FA without its status", async () => {
      const api = fakeApi({ "POST /api/v1/auth/login": () => json(200, { ...tokens(1), status: "ok" }) });
      const store = memoryTokenStore();
      const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch });

      expect(await client.login("a@b.ch", "long-password")).toEqual({ status: "ok" });
      expect(await store.get()).toEqual(tokens(1));
    });

    it("keeps the session on mfa_expired (401 from an auth step, no refresh)", async () => {
      const api = fakeApi({
        "POST /api/v1/auth/mfa": () => json(401, { code: "mfa_expired", detail: "Log in again." }),
      });
      const onSessionExpired = vi.fn();
      const store = memoryTokenStore(tokens(1));
      const client = new BuddyClient({ baseUrl: BASE, tokens: store, fetch: api.fetch, onSessionExpired });

      await expect(client.completeMfa("old", "recovery_code", "abcde-fghij")).rejects.toMatchObject({
        status: 401,
        code: "mfa_expired",
      });
      expect(onSessionExpired).not.toHaveBeenCalled();
      expect(api.calls).toHaveLength(1);
      expect(await store.get()).toEqual(tokens(1));
    });

    it("finishes a password reset with the second factor", async () => {
      const api = fakeApi({
        "POST /api/v1/auth/password/reset": () => json(200, required),
        "POST /api/v1/auth/password/reset/mfa": () => json(200, { status: "ok" }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(), fetch: api.fetch });

      expect(await client.resetPassword("a@b.ch", "123456", "a-new-password")).toEqual(required);
      await client.resetPasswordMfa("mfa-1", "totp", "654321");

      expect(await api.calls[1]?.json()).toEqual({ mfa_token: "mfa-1", method: "totp", code: "654321" });
      expect(api.calls[1]?.credentials).toBe("include");
    });

    it("manages two-step login with the session", async () => {
      const api = fakeApi({
        "GET /api/v1/users/me/mfa": () => json(200, { totp: false, recovery_codes_left: 0 }),
        "POST /api/v1/users/me/mfa/totp": () => json(200, { secret: "JBSWY3DP", otpauth_uri: "otpauth://totp/x" }),
        "POST /api/v1/users/me/mfa/totp/confirm": () => json(200, { recovery_codes: ["abcde-fghij"] }),
        "POST /api/v1/users/me/mfa/recovery-codes": () => json(200, { recovery_codes: ["bcdef-ghijk"] }),
        "POST /api/v1/users/me/mfa/totp/disable": () => new Response(null, { status: 204 }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

      expect(await client.mfaStatus()).toEqual({ totp: false, recovery_codes_left: 0 });
      expect((await client.startTotp("long-password")).secret).toBe("JBSWY3DP");
      expect(await client.confirmTotp("123456")).toEqual(["abcde-fghij"]);
      expect(await client.renewRecoveryCodes("long-password", "234567")).toEqual(["bcdef-ghijk"]);
      await client.disableTotp("long-password", "345678");

      expect(api.calls.every((call) => call.headers.get("Authorization") === "Bearer access-1")).toBe(true);
      expect(await api.calls[4]?.json()).toEqual({ password: "long-password", code: "345678" });
    });

    it("manages the backup address and cancels a recovery with the session", async () => {
      const api = fakeApi({
        "PUT /api/v1/users/me/backup-email": () => json(202, { status: "check_email" }),
        "POST /api/v1/users/me/backup-email/verify": () => new Response(null, { status: 204 }),
        "POST /api/v1/users/me/backup-email/remove": () => new Response(null, { status: 204 }),
        "POST /api/v1/users/me/mfa/recovery/cancel": () => new Response(null, { status: 204 }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

      await client.setBackupEmail("b@example.org", "long-password");
      await client.setBackupEmail("b@example.org", "long-password", "123456");
      await client.verifyBackupEmail("234567");
      await client.removeBackupEmail("long-password", "abcde-fghij");
      await client.cancelMfaRecovery();

      expect(api.calls.every((call) => call.headers.get("Authorization") === "Bearer access-1")).toBe(true);
      expect(await api.calls[0]?.json()).toEqual({ email: "b@example.org", password: "long-password" });
      expect(await api.calls[1]?.json()).toEqual({ email: "b@example.org", password: "long-password", code: "123456" });
      expect(await api.calls[2]?.json()).toEqual({ code: "234567" });
      expect(await api.calls[3]?.json()).toEqual({ password: "long-password", code: "abcde-fghij" });
    });

    it("asks for another address and confirms it with the session", async () => {
      const api = fakeApi({
        "PUT /api/v1/users/me/email": () => json(202, { status: "check_email" }),
        "POST /api/v1/users/me/email/verify": () => new Response(null, { status: 204 }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });

      await client.requestEmailChange("n@example.org", "long-password");
      await client.requestEmailChange("n@example.org", "long-password", "123456");
      await client.confirmEmailChange("234567");

      expect(api.calls.every((call) => call.headers.get("Authorization") === "Bearer access-1")).toBe(true);
      expect(await api.calls[0]?.json()).toEqual({ email: "n@example.org", password: "long-password" });
      expect(await api.calls[1]?.json()).toEqual({ email: "n@example.org", password: "long-password", code: "123456" });
      expect(await api.calls[2]?.json()).toEqual({ code: "234567" });
    });

    it("refuses a wrong code for the new address", async () => {
      const api = fakeApi({
        "POST /api/v1/users/me/email/verify": () => json(400, { code: "invalid_code", detail: "x" }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      await expect(client.confirmEmailChange("000000")).rejects.toMatchObject({ code: "invalid_code" });
    });

    it("reports a wrong backup code", async () => {
      const api = fakeApi({
        "POST /api/v1/users/me/backup-email/verify": () => json(400, { code: "invalid_code", detail: "x" }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      await expect(client.verifyBackupEmail("000000")).rejects.toMatchObject({ code: "invalid_code" });
    });

    it("starts a recovery from the waiting step without a session or a refresh", async () => {
      const api = fakeApi({
        "POST /api/v1/auth/mfa/recovery": () =>
          json(202, { status: "recovery_pending", eligible_at: "2099-12-21T09:30:00Z" }),
      });
      const onSessionExpired = vi.fn();
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch, onSessionExpired });

      expect(await client.startMfaRecovery("mfa-1")).toBe("2099-12-21T09:30:00Z");

      expect(api.calls[0]?.headers.get("Authorization")).toBeNull();
      expect(await api.calls[0]?.json()).toEqual({ mfa_token: "mfa-1" });
    });

    it("does not refresh when a recovery's step expired", async () => {
      const api = fakeApi({
        "POST /api/v1/auth/mfa/recovery": () => json(401, { code: "mfa_expired", detail: "Log in again." }),
      });
      const onSessionExpired = vi.fn();
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch, onSessionExpired });

      await expect(client.startMfaRecovery("old")).rejects.toMatchObject({ status: 401, code: "mfa_expired" });
      expect(api.calls).toHaveLength(1);
      expect(onSessionExpired).not.toHaveBeenCalled();
    });

    it("reports a wrong password when disabling", async () => {
      const api = fakeApi({
        "POST /api/v1/users/me/mfa/totp/disable": () => json(403, { code: "invalid_password", detail: "x" }),
      });
      const client = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: api.fetch });
      await expect(client.disableTotp("nope", "123456")).rejects.toMatchObject({ code: "invalid_password" });
    });
  });
});

describe("BuddyClient with the web cookie session", () => {
  const access = (n: number) => ({ access_token: `access-${n}`, token_type: "bearer", expires_in: 900 });
  const cookieClient = (api: ReturnType<typeof fakeApi>, onSessionExpired?: () => void) =>
    new BuddyClient({
      baseUrl: BASE,
      transport: "cookie",
      fetch: api.fetch,
      ...(onSessionExpired ? { onSessionExpired } : {}),
    });

  it("logs in on the web endpoint with the cookie and keeps only the access token, in memory", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/login": () => json(200, access(1)),
      "GET /api/v1/goals": () => json(200, []),
    });
    const client = cookieClient(api);

    await client.login("a@b.ch", "long-password");
    await client.listGoals();

    expect(api.calls[0]?.credentials).toBe("include");
    expect(await api.calls[0]?.json()).toEqual({ email: "a@b.ch", password: "long-password" });
    expect(api.calls[1]?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("confirms a sign-up on the web endpoint", async () => {
    const api = fakeApi({ "POST /api/v1/auth/web/verify": () => json(200, access(1)) });
    await cookieClient(api).verify("a@b.ch", "123456", "long-password");
    expect(api.calls[0]?.credentials).toBe("include");
  });

  it("restores a session from the cookie on load, without a body", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/session/refresh": () => json(200, access(2)),
      "GET /api/v1/goals": () => json(200, []),
    });
    const client = cookieClient(api);

    await expect(client.restoreSession()).resolves.toBe("active");
    await client.listGoals();

    expect(api.calls[0]?.credentials).toBe("include");
    expect(await api.calls[0]?.text()).toBe("");
    expect(api.calls[1]?.headers.get("Authorization")).toBe("Bearer access-2");
  });

  it("has no session when the cookie is missing or rejected", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/session/refresh": () => json(401, { code: "unauthenticated", detail: "No session." }),
    });
    await expect(cookieClient(api).restoreSession()).resolves.toBe("none");
  });

  it("does not know the session when the server cannot be reached, without ending it", async () => {
    const onSessionExpired = vi.fn();
    const api = fakeApi({
      "POST /api/v1/auth/web/session/refresh": () => {
        throw new TypeError("network down");
      },
    });
    await expect(cookieClient(api, onSessionExpired).restoreSession()).resolves.toBe("unavailable");
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it("does not know the session when the server fails", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/session/refresh": () => json(503, { code: "unavailable", detail: "Down." }),
    });
    await expect(cookieClient(api).restoreSession()).resolves.toBe("unavailable");
  });

  it("refreshes with the cookie once for parallel 401s and retries them", async () => {
    let refreshes = 0;
    const api = fakeApi({
      "GET /api/v1/goals": (req) =>
        req.headers.get("Authorization") === "Bearer access-2"
          ? json(200, [])
          : json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/web/session/refresh": () => {
        refreshes += 1;
        return json(200, access(2));
      },
    });
    const client = cookieClient(api);

    await expect(Promise.all([client.listGoals(), client.listGoals()])).resolves.toEqual([[], []]);
    expect(refreshes).toBe(1);
  });

  it("ends the session when the cookie is rejected on a 401", async () => {
    const onSessionExpired = vi.fn();
    const api = fakeApi({
      "GET /api/v1/goals": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/web/session/refresh": () => json(401, { code: "unauthenticated", detail: "revoked" }),
    });

    await expect(cookieClient(api, onSessionExpired).listGoals()).rejects.toMatchObject({ status: 401 });
    expect(onSessionExpired).toHaveBeenCalledOnce();
  });

  it("keeps the session when the refresh is refused with 403, without ending it", async () => {
    const onSessionExpired = vi.fn();
    const api = fakeApi({
      "POST /api/v1/auth/web/login": () => json(200, access(1)),
      "GET /api/v1/goals": () => json(401, { code: "unauthenticated", detail: "expired" }),
      "POST /api/v1/auth/web/session/refresh": () =>
        json(403, { code: "origin_not_allowed", detail: "This request must come from the web app." }),
    });
    const client = cookieClient(api, onSessionExpired);
    await client.login("a@b.ch", "long-password");

    await expect(client.restoreSession()).resolves.toBe("unavailable");
    await expect(client.listGoals()).rejects.toMatchObject({ status: 401 });

    expect(onSessionExpired).not.toHaveBeenCalled();
    // The access token was kept: the request after the refused refresh still carried it.
    const goals = api.calls.find((call) => call.url.endsWith("/api/v1/goals"));
    expect(goals?.headers.get("Authorization")).toBe("Bearer access-1");
  });

  it("forgets the access token when told to, without calling the server", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/login": () => json(200, access(1)),
      "GET /api/v1/goals": (req) =>
        req.headers.get("Authorization") ? json(200, []) : json(401, { code: "unauthenticated", detail: "none" }),
      "POST /api/v1/auth/web/session/refresh": () => json(401, { code: "unauthenticated", detail: "No session." }),
    });
    const client = cookieClient(api);
    await client.login("a@b.ch", "long-password");

    client.forgetAccessToken();
    await expect(client.listGoals()).rejects.toMatchObject({ status: 401 });

    expect(api.calls[1]?.headers.get("Authorization")).toBeNull();
  });

  it("takes the browser-wide lock for a refresh, so tabs never rotate the cookie at once", async () => {
    const request = vi.fn((_name: string, task: () => Promise<unknown>) => task());
    vi.stubGlobal("navigator", { locks: { request } });
    try {
      const api = fakeApi({ "POST /api/v1/auth/web/session/refresh": () => json(200, access(2)) });
      await expect(cookieClient(api).restoreSession()).resolves.toBe("active");
      expect(request).toHaveBeenCalledWith("buddy-coach-session", expect.any(Function));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("logs out on the web endpoint and forgets the access token", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/login": () => json(200, access(1)),
      "POST /api/v1/auth/web/session/logout": () => new Response(null, { status: 204 }),
      "GET /api/v1/goals": () => json(401, { code: "unauthenticated", detail: "no token" }),
      "POST /api/v1/auth/web/session/refresh": () => json(401, { code: "unauthenticated", detail: "No session." }),
    });
    const client = cookieClient(api);
    await client.login("a@b.ch", "long-password");

    await client.logout();
    await expect(client.listGoals()).rejects.toMatchObject({ status: 401 });

    expect(api.calls[1]?.credentials).toBe("include");
    expect(api.calls[2]?.headers.get("Authorization")).toBeNull();
  });

  it("sends the cookie with a password reset and an account deletion, which clear it", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/password/reset": () => json(200, { status: "ok" }),
      "POST /api/v1/account/delete": () => new Response(null, { status: 204 }),
    });
    const client = cookieClient(api);

    await client.resetPassword("a@b.ch", "123456", "a-new-password");
    await client.deleteAccount("long-password");

    expect(api.calls.map((call) => call.credentials)).toEqual(["include", "include"]);
  });

  it("starts the web session only after the second step, on the web endpoint", async () => {
    const api = fakeApi({
      "POST /api/v1/auth/web/login": () =>
        json(200, { status: "mfa_required", mfa_token: "mfa-1", methods: ["totp", "recovery_code"], expires_in: 300 }),
      "POST /api/v1/auth/web/mfa": () => json(200, access(2)),
      "GET /api/v1/goals": () => json(200, []),
    });
    const client = cookieClient(api);

    const step = await client.login("a@b.ch", "long-password");
    expect(step.status).toBe("mfa_required");
    await client.completeMfa("mfa-1", "recovery_code", "abcde-fghij");
    await client.listGoals();

    expect(api.calls[1]?.credentials).toBe("include");
    expect(api.calls[2]?.headers.get("Authorization")).toBe("Bearer access-2");
  });
});

describe("micronutrients", () => {
  it("returns null on 404 before onboarding and returns reference items on 200", async () => {
    const missingApi = fakeApi({
      "GET /api/v1/nutrition/micronutrients": () => json(404, { code: "not_found", detail: "Complete onboarding" }),
    });
    const missingClient = new BuddyClient({
      baseUrl: BASE,
      tokens: memoryTokenStore(tokens(1)),
      fetch: missingApi.fetch,
    });
    expect(await missingClient.getMicronutrients()).toBeNull();

    const payload = {
      sex: "female",
      items: [
        {
          nutrient: "iron",
          daily_reference: 16,
          unit: "mg",
          upper_limit: null,
          upper_limit_scope: null,
        },
        {
          nutrient: "magnesium",
          daily_reference: 300,
          unit: "mg",
          upper_limit: 250,
          upper_limit_scope: "supplements_only",
        },
      ],
    };
    const okApi = fakeApi({ "GET /api/v1/nutrition/micronutrients": () => json(200, payload) });
    const okClient = new BuddyClient({ baseUrl: BASE, tokens: memoryTokenStore(tokens(1)), fetch: okApi.fetch });
    expect(await okClient.getMicronutrients()).toEqual(payload);
  });
});
