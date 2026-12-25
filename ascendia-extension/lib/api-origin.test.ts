import { describe, expect, it } from "vitest";
import {
  ALLOWED_API_HOSTS,
  DEFAULT_API_URL,
  isAllowedApiUrl,
  parseDevApiOrigin,
  resolveApiOrigin,
} from "./api-origin.js";

describe("the store build", () => {
  it("talks only to production", () => {
    expect(DEFAULT_API_URL).toBe("https://www.aletheia.live");
    expect(ALLOWED_API_HOSTS).toEqual(["aletheia.live", "www.aletheia.live"]);
    expect(resolveApiOrigin("")).toEqual({
      defaultApiUrl: "https://www.aletheia.live",
      allowedHosts: ["aletheia.live", "www.aletheia.live"],
    });
  });

  it.each([
    ["https://www.aletheia.live", true],
    ["https://aletheia.live/", true],
    ["https://preview-example.vercel.app", false],
    ["http://localhost:3000", false],
    ["https://www.aletheia.live.attacker.example", false],
    ["not a url", false],
    ["", false],
    [null, false],
  ])("accepts %j as a server: %j", (value, allowed) => {
    expect(isAllowedApiUrl(value)).toBe(allowed);
  });
});

describe("a development build", () => {
  it("defaults to its one extra address and still allows production", () => {
    expect(resolveApiOrigin("https://preview-example.vercel.app")).toEqual({
      defaultApiUrl: "https://preview-example.vercel.app",
      allowedHosts: [
        "aletheia.live",
        "www.aletheia.live",
        "preview-example.vercel.app",
      ],
    });
  });

  it("ignores an address it cannot trust and stays on production", () => {
    expect(resolveApiOrigin("http://preview-example.vercel.app")).toEqual(
      resolveApiOrigin(""),
    );
  });
});

describe("parseDevApiOrigin", () => {
  it("normalizes a plain https origin", () => {
    expect(parseDevApiOrigin("https://Preview-Example.vercel.app/")).toBe(
      "https://preview-example.vercel.app",
    );
  });

  it.each([
    "http://preview-example.vercel.app",
    "https://preview-example.vercel.app/path",
    "https://preview-example.vercel.app?x=1",
    "https://user:pass@preview-example.vercel.app",
    "https://preview-example.vercel.app:8443",
    "https://www.aletheia.live",
    "https://aletheia.live",
    "ftp://example.com",
    "preview-example.vercel.app",
    "",
  ])("rejects %j", (value) => {
    expect(parseDevApiOrigin(value)).toBeNull();
  });
});
