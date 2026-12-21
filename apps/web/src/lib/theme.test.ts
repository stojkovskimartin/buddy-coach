import { readFileSync } from "node:fs";
import { join } from "node:path";

import { applyTheme, savedTheme, THEME_COLORS, THEME_KEY } from "./theme";

/** The two browser bar colours of index.html, one per device scheme. */
function addThemeColorTags(): HTMLMetaElement[] {
  return (["light", "dark"] as const).map((scheme) => {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.media = `(prefers-color-scheme: ${scheme})`;
    meta.content = THEME_COLORS[scheme];
    document.head.append(meta);
    return meta;
  });
}

afterEach(() => {
  window.localStorage.clear();
  document.head.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.remove());
  document.documentElement.removeAttribute("data-theme");
  vi.restoreAllMocks();
});

it("follows the device until a choice is saved", () => {
  expect(savedTheme()).toBe("system");
  window.localStorage.setItem(THEME_KEY, "dark");
  expect(savedTheme()).toBe("dark");
  window.localStorage.setItem(THEME_KEY, "purple");
  expect(savedTheme()).toBe("system");
});

it("still applies the choice when storage is blocked", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  applyTheme("light");
  expect(document.documentElement).toHaveAttribute("data-theme", "light");
  expect(savedTheme()).toBe("system");
});

it("matches the key the first-paint script reads", () => {
  const script = readFileSync(join(__dirname, "../../public/theme-init.js"), "utf8");
  expect(script).toContain(`window.localStorage.getItem("${THEME_KEY}")`);
});

it("colours the browser bar for the chosen theme, and per device scheme for 'system'", () => {
  const [light, dark] = addThemeColorTags();
  applyTheme("dark");
  expect([light?.content, dark?.content]).toEqual([THEME_COLORS.dark, THEME_COLORS.dark]);
  applyTheme("light");
  expect([light?.content, dark?.content]).toEqual([THEME_COLORS.light, THEME_COLORS.light]);
  applyTheme("system");
  expect([light?.content, dark?.content]).toEqual([THEME_COLORS.light, THEME_COLORS.dark]);
});

it.each(["light", "dark"] as const)("colours the browser bar before the first paint with a saved %s theme", (theme) => {
  const [light, dark] = addThemeColorTags();
  window.localStorage.setItem(THEME_KEY, theme);
  const script = readFileSync(join(__dirname, "../../public/theme-init.js"), "utf8");
  new Function(script)();
  expect(document.documentElement).toHaveAttribute("data-theme", theme);
  expect([light?.content, dark?.content]).toEqual([THEME_COLORS[theme], THEME_COLORS[theme]]);
});

it("uses the page background colours in index.html", () => {
  const html = readFileSync(join(__dirname, "../../index.html"), "utf8");
  const tokens = readFileSync(join(__dirname, "../styles/tokens.css"), "utf8");
  for (const color of Object.values(THEME_COLORS)) {
    expect(html).toContain(`content="${color}"`);
    expect(tokens).toContain(color);
  }
});
