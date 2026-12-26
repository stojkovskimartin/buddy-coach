import { isReleaseBuild, isValidHttpsUrl, validateReleaseUrls } from "../src/lib/releaseConfig";

describe("isReleaseBuild", () => {
  it("recognises release builds without flagging local dev or EAS development profiles", () => {
    expect(isReleaseBuild({})).toBe(false);
    expect(isReleaseBuild({ NODE_ENV: "development" })).toBe(false);
    expect(isReleaseBuild({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "development" })).toBe(false);
    expect(isReleaseBuild({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "preview" })).toBe(true);
    expect(isReleaseBuild({ EAS_BUILD: "true", EAS_BUILD_PROFILE: "production" })).toBe(true);
    expect(isReleaseBuild({ NODE_ENV: "production" })).toBe(true);
    expect(isReleaseBuild({ BUDDY_RELEASE_BUILD: "1" })).toBe(true);
  });
});

describe("isValidHttpsUrl", () => {
  it("accepts only https URLs with a hostname", () => {
    expect(isValidHttpsUrl("https://api.buddycoach.ch")).toBe(true);
    expect(isValidHttpsUrl("https://api.buddycoach.ch/v1")).toBe(true);
    expect(isValidHttpsUrl("http://api.buddycoach.ch")).toBe(false);
    expect(isValidHttpsUrl("https://")).toBe(false);
    expect(isValidHttpsUrl("not-a-url")).toBe(false);
  });
});

describe("validateReleaseUrls", () => {
  it("allows missing or http URLs outside release builds", () => {
    expect(() => validateReleaseUrls({}, false)).not.toThrow();
    expect(() =>
      validateReleaseUrls({ EXPO_PUBLIC_API_BASE_URL: "http://localhost:8000" }, false),
    ).not.toThrow();
  });

  it("refuses missing, http or incomplete API URLs in release builds", () => {
    expect(() => validateReleaseUrls({ NODE_ENV: "production" })).toThrow(/EXPO_PUBLIC_API_BASE_URL/);
    expect(() =>
      validateReleaseUrls({ NODE_ENV: "production", EXPO_PUBLIC_API_BASE_URL: "http://api.buddycoach.ch" }),
    ).toThrow(/EXPO_PUBLIC_API_BASE_URL/);
    expect(() =>
      validateReleaseUrls({ NODE_ENV: "production", EXPO_PUBLIC_API_BASE_URL: "https://" }),
    ).toThrow(/EXPO_PUBLIC_API_BASE_URL/);
  });

  it("accepts valid https URLs and ignores whitespace-only optional web URL", () => {
    expect(() =>
      validateReleaseUrls({
        NODE_ENV: "production",
        EXPO_PUBLIC_API_BASE_URL: " https://api.buddycoach.ch ",
      }),
    ).not.toThrow();
    expect(() =>
      validateReleaseUrls({
        NODE_ENV: "production",
        EXPO_PUBLIC_API_BASE_URL: "https://api.buddycoach.ch",
        EXPO_PUBLIC_WEB_URL: "   ",
      }),
    ).not.toThrow();
    expect(() =>
      validateReleaseUrls({
        NODE_ENV: "production",
        EXPO_PUBLIC_API_BASE_URL: "https://api.buddycoach.ch",
        EXPO_PUBLIC_WEB_URL: "https://buddycoach.ch",
      }),
    ).not.toThrow();
  });

  it("refuses a non-https or malformed EXPO_PUBLIC_WEB_URL in release builds", () => {
    expect(() =>
      validateReleaseUrls({
        NODE_ENV: "production",
        EXPO_PUBLIC_API_BASE_URL: "https://api.buddycoach.ch",
        EXPO_PUBLIC_WEB_URL: "http://buddycoach.ch",
      }),
    ).toThrow(/EXPO_PUBLIC_WEB_URL/);
    expect(() =>
      validateReleaseUrls({
        NODE_ENV: "production",
        EXPO_PUBLIC_API_BASE_URL: "https://api.buddycoach.ch",
        EXPO_PUBLIC_WEB_URL: "https://",
      }),
    ).toThrow(/EXPO_PUBLIC_WEB_URL/);
  });
});
