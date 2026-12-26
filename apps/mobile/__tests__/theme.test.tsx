import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native";
import * as SecureStore from "expo-secure-store";
import { getLocales } from "expo-localization";
import { Appearance, StyleSheet } from "react-native";

import App from "../App";
import { palettes, setTheme, THEME_KEY, type Colors } from "../src/theme";
import {
  account,
  appProps,
  checkin,
  fakeApi,
  goal,
  meal,
  profile,
  reply,
  trainingLoad,
  weight,
  workout,
} from "../test/fakeApi";

jest.mock("expo-secure-store", () => ({
  AFTER_FIRST_UNLOCK: 0,
  getItem: jest.fn(() => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));

// The app has no Node types; these tests read source files.
declare const __dirname: string;
const { readFileSync, readdirSync } = jest.requireActual<{
  readFileSync: (path: string, encoding: "utf8") => string;
  readdirSync: (path: string, options: { recursive: true; encoding: "utf8" }) => string[];
}>("node:fs");

const SCHEMES = ["light", "dark"] as const;
/** WCAG 2.2 AA: 4.5:1 for text, 3:1 for controls and chart lines. */
const TEXT = 4.5;
const UI = 3;

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

let phone: "light" | "dark";
let phoneChanged: () => void;

/** The phone's own setting; an override by the app is only recorded. */
beforeEach(() => {
  phone = "light";
  const listeners = new Set<Parameters<typeof Appearance.addChangeListener>[0]>();
  phoneChanged = () => listeners.forEach((listener) => listener({ colorScheme: phone }));
  jest.spyOn(Appearance, "getColorScheme").mockImplementation(() => phone);
  jest.spyOn(Appearance, "setColorScheme").mockImplementation(() => undefined);
  jest.spyOn(Appearance, "addChangeListener").mockImplementation((listener) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) } as never;
  });
});

afterEach(async () => {
  await act(async () => setTheme("system"));
  jest.restoreAllMocks();
  jest.clearAllMocks();
  (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "en-US", languageCode: "en" }]);
});

describe("colours", () => {
  it("are the web's", () => {
    const css = readFileSync(`${__dirname}/../../web/src/styles/tokens.css`, "utf8");
    const TOKENS: Record<keyof Colors, string> = {
      primary: "accent",
      primaryText: "on-accent",
      background: "bg",
      surface: "surface",
      text: "text",
      muted: "muted",
      border: "border",
      borderStrong: "border-strong",
      danger: "danger",
      dangerSurface: "danger-soft",
      good: "good",
      goodSurface: "good-soft",
      warn: "warn",
      warnSurface: "warn-soft",
      coachBubble: "accent-soft",
      youBubble: "accent",
      chartWarm: "chart-warm",
    };
    for (const [name, token] of Object.entries(TOKENS) as [keyof Colors, string][]) {
      const pair = new RegExp(`--${token}:\\s*light-dark\\((#[0-9a-f]{6}), (#[0-9a-f]{6})\\)`).exec(css);
      expect([name, palettes.light[name], palettes.dark[name]]).toEqual([name, pair?.[1], pair?.[2]]);
    }
  });

  /** [foreground, background, minimum] */
  const PAIRS: [keyof Colors, keyof Colors, number][] = [
    ["text", "background", TEXT],
    ["text", "surface", TEXT],
    ["text", "coachBubble", TEXT],
    ["text", "dangerSurface", TEXT],
    ["muted", "background", TEXT],
    ["muted", "surface", TEXT], // placeholders and chart axes too
    ["primary", "background", TEXT],
    ["primary", "surface", TEXT],
    ["primary", "coachBubble", TEXT],
    ["primaryText", "primary", TEXT],
    ["primaryText", "youBubble", TEXT],
    ["primaryText", "danger", TEXT],
    ["danger", "surface", TEXT],
    ["danger", "dangerSurface", TEXT],
    ["good", "goodSurface", TEXT],
    ["warn", "warnSurface", TEXT],
    ["borderStrong", "surface", UI],
    ["borderStrong", "background", UI],
    ["surface", "primary", UI], // the knob of a switch, on; off is borderStrong on surface
    ["danger", "background", UI], // the frame of an emergency answer
    ["chartWarm", "surface", UI],
    ["primary", "border", UI], // progress bars
  ];
  it.each(SCHEMES.flatMap((scheme) => PAIRS.map((pair) => [scheme, ...pair] as const)))(
    "%s: %s on %s is readable",
    (scheme, front, back, minimum) => {
      expect(contrast(palettes[scheme][front], palettes[scheme][back])).toBeGreaterThanOrEqual(minimum);
    },
  );

  it("come only from the theme, in every file", () => {
    const root = `${__dirname}/..`;
    const files = readdirSync(`${root}/src`, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.tsx?$/.test(name) && name !== "theme.ts")
      .map((name) => `src/${name}`);
    const fixed: string[] = [];
    for (const file of ["App.tsx", ...files]) {
      const code = readFileSync(`${root}/${file}`, "utf8");
      code.split("\n").forEach((line, i) => {
        const literal = /["'`]#[0-9a-f]{3,8}["'`]|\b(rgb|hsl|hwb)a?\(/i.test(line);
        // A named colour ("white") where a colour belongs; `transparent` is the same in both.
        const named = /(colou?r|fill|stroke|tint)\w*(=|: ?)["'](?!none|transparent)[a-z]+["']/i.test(line);
        if (literal || named || /\bpalettes\b/.test(line)) fixed.push(`${file}:${i + 1} ${line.trim()}`);
      });
    }
    expect(files.length).toBeGreaterThan(30);
    expect(fixed).toEqual([]);
  });
});

type Node = { type: string; props: Record<string, unknown>; children: (Node | string)[] | null };

/** Every text on screen with too little contrast, no colour or a colour of the other theme. */
function unreadable(tree: unknown, colors: Colors): { bad: string[]; texts: number } {
  const own = new Set<unknown>(Object.values(colors));
  const bad: string[] = [];
  let texts = 0;
  function walk(node: Node | string, back: string, front: string | undefined): void {
    if (typeof node === "string") {
      if (!node.trim()) return;
      texts += 1;
      if (!front || !own.has(front) || !own.has(back) || contrast(front, back) < TEXT)
        bad.push(`"${node}": ${front} on ${back}`);
      return;
    }
    const style = (StyleSheet.flatten(node.props.style as never) ?? {}) as Record<string, unknown>;
    if (typeof style.opacity === "number" && style.opacity < 1) return; // disabled: no minimum
    const nextBack = (style.backgroundColor as string | undefined) ?? back;
    const nextFront = (style.color as string | undefined) ?? front;
    node.children?.forEach((child) => walk(child, nextBack, nextFront));
  }
  for (const node of [tree].flat() as Node[]) walk(node, colors.background, undefined);
  return { bad, texts };
}

const day = "2026-11-19";
const emergency = {
  id: "turn-1",
  message: "chest pain",
  language: "en" as const,
  asked_at: `${day}T10:00:00Z`,
  reply: {
    text: "Stop and call 144.",
    agent: "safety",
    language: "en" as const,
    replied_at: `${day}T10:00:01Z`,
    safety_category: "emergency",
    escalated: true,
    released_at: null,
  },
};

/** An account with something in every section. */
function fullApi() {
  return fakeApi({
    getProfile: jest.fn(async () => profile()),
    listGoals: jest.fn(async () => [goal()]),
    getTodayCheckin: jest.fn(async () =>
      checkin(day, { sleep_quality: 2, soreness: 4, mood: 2 }, { score: 20, level: "red", limiting_factors: ["sleep"] }),
    ),
    listWeights: jest.fn(async () => ({ weights: [weight(79)], trend: [] })),
    listWorkouts: jest.fn(async () => [workout()]),
    getMealDay: jest.fn(async () => ({
      day,
      entries: [meal("Oats")],
      totals: { kcal: 300, protein_g: 10, carbs_g: 47, fat_g: 6 },
    })),
    getTrainingLoad: jest.fn(async () => trainingLoad([{ day, load: 50, fitness: 20, fatigue: 25, form: -5 }])),
    integrations: jest.fn(async () => [account({ status: "error", last_error: "provider_error" })]),
    coachConversation: jest.fn(async () => ({ turns: [emergency], has_more: false, flag: null })),
    chat: jest.fn(async () => reply()),
  });
}

describe.each(SCHEMES)("%s theme on screen", (scheme) => {
  const colors = palettes[scheme];

  it("every text of the tabs and Settings is readable", async () => {
    phone = scheme;
    await render(<App {...appProps(fullApi(), true)} />);
    await screen.findByTestId("readiness");
    for (const name of ["Food", "Progress", "Coach", "Connect"]) {
      await fireEvent.press(screen.getByRole("tab", { name }));
    }
    expect(await screen.findByText("Stop and call 144.", { includeHiddenElements: true })).toBeTruthy();
    const tabs = unreadable(screen.toJSON(), colors);
    expect(tabs.bad).toEqual([]);
    expect(tabs.texts).toBeGreaterThan(60);

    await fireEvent.press(screen.getByRole("tab", { name: "Today" }));
    await fireEvent.press(screen.getByRole("button", { name: "Settings" }));
    await screen.findByRole("switch", { name: "Allow processing of my health data" });
    expect(unreadable(screen.toJSON(), colors).bad).toEqual([]);
  }, 20_000); // the whole app twice takes over 5 s on a busy machine

  it("every text of the login screen is readable", async () => {
    phone = scheme;
    await render(<App {...appProps(fakeApi(), false)} />);
    await screen.findAllByRole("button");
    expect(unreadable(screen.toJSON(), colors).bad).toEqual([]);
  });
});

/** The colour of the Settings title: what the screen shows now. */
const shown = () =>
  StyleSheet.flatten(screen.getByRole("header", { name: "Settings" }).props.style).color as string;
const option = (name: string) => screen.getByRole("radio", { name });
const native = () => (Appearance.setColorScheme as jest.Mock).mock.calls.map(([scheme]) => scheme);

async function openSettings() {
  await render(<App {...appProps(fakeApi(), true)} />);
  await fireEvent.press(await screen.findByRole("button", { name: "Settings" }));
}

describe("choice in Settings", () => {
  it("follows the phone until something is chosen, also while the app is open", async () => {
    await openSettings();
    expect(option("System").props.accessibilityState).toEqual({ checked: true });
    expect(shown()).toBe(palettes.light.text);
    phone = "dark";
    await act(async () => phoneChanged());
    expect(shown()).toBe(palettes.dark.text);
  });

  it("applies at once, tells the system and is kept on the phone", async () => {
    await openSettings();
    await fireEvent.press(option("Dark"));
    expect(option("Dark").props.accessibilityState).toEqual({ checked: true });
    expect(shown()).toBe(palettes.dark.text);
    expect(native()).toEqual(["dark"]);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(THEME_KEY, "dark", expect.anything());

    phone = "dark";
    await fireEvent.press(option("Light"));
    expect(shown()).toBe(palettes.light.text);

    await fireEvent.press(option("System"));
    expect(shown()).toBe(palettes.dark.text);
    expect(native()).toEqual(["dark", "light", "auto"]);
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(THEME_KEY, expect.anything());
  });

  it("keeps the later one of two quick taps, however long the first takes to store", async () => {
    let stored: string | null = null;
    let finish: () => void = () => undefined;
    (SecureStore.setItemAsync as jest.Mock)
      .mockImplementationOnce(() => new Promise<void>((resolve) => (finish = () => resolve(void (stored = "dark")))))
      .mockImplementationOnce(async () => void (stored = "light"));
    await openSettings();
    await fireEvent.press(option("Dark"));
    await fireEvent.press(option("Light"));
    await act(async () => finish());
    await waitFor(() => expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(2));
    expect(stored).toBe("light");
  });

  it("applies even when it cannot be kept", async () => {
    (SecureStore.setItemAsync as jest.Mock).mockRejectedValueOnce(new Error("no storage"));
    await openSettings();
    await fireEvent.press(option("Dark"));
    expect(shown()).toBe(palettes.dark.text);
  });

  it("is offered in Macedonian with the web's words", async () => {
    (getLocales as jest.Mock).mockImplementation(() => [{ languageTag: "mk-MK", languageCode: "mk" }]);
    await render(<App {...appProps(fakeApi(), true)} />);
    await fireEvent.press(await screen.findByRole("button", { name: "Поставки" }));
    expect(screen.getByLabelText("Изглед")).toBeTruthy();
    for (const name of ["Светол", "Темен", "Според уредот"]) expect(option(name)).toBeTruthy();
  });

  it("configures the expo-splash-screen plugin with the light and dark theme backgrounds", () => {
    const raw = readFileSync(`${__dirname}/../app.json`, "utf8");
    const appJson = JSON.parse(raw) as {
      expo: {
        splash?: unknown;
        plugins?: Array<string | [string, { backgroundColor?: string; dark?: { backgroundColor?: string } }]>;
      };
    };
    expect(appJson.expo.splash).toBeUndefined();
    const splash = appJson.expo.plugins?.find(
      (entry): entry is [string, { backgroundColor?: string; dark?: { backgroundColor?: string } }] =>
        Array.isArray(entry) && entry[0] === "expo-splash-screen",
    );
    expect(splash?.[1].backgroundColor).toBe(palettes.light.background);
    expect(splash?.[1].dark?.backgroundColor).toBe(palettes.dark.background);
  });
});
