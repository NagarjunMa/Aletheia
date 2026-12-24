import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isCareerUnderstandingEnabled,
  isUnderstoodAnswersEnabled,
  understandingDailyLimit,
} from "./understanding-flags";

afterEach(() => vi.unstubAllEnvs());

describe("isCareerUnderstandingEnabled", () => {
  it("is off by default", () => {
    vi.stubEnv("CAREER_UNDERSTANDING_ENABLED", "");
    expect(isCareerUnderstandingEnabled()).toBe(false);
  });

  it("needs automatic claims and claim ingestion too", () => {
    vi.stubEnv("CAREER_UNDERSTANDING_ENABLED", "true");
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "true");
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "false");
    expect(isCareerUnderstandingEnabled()).toBe(false);
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    expect(isCareerUnderstandingEnabled()).toBe(true);
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "false");
    expect(isCareerUnderstandingEnabled()).toBe(false);
  });
});

describe("isUnderstoodAnswersEnabled", () => {
  it("is on only for the exact value true", () => {
    vi.stubEnv("UNDERSTOOD_ANSWERS_ENABLED", "TRUE");
    expect(isUnderstoodAnswersEnabled()).toBe(false);
    vi.stubEnv("UNDERSTOOD_ANSWERS_ENABLED", "true");
    expect(isUnderstoodAnswersEnabled()).toBe(true);
  });
});

describe("understandingDailyLimit", () => {
  it.each(["", "0", "abc", "500", "1.5"])("falls back to 30 for %j", (raw) => {
    vi.stubEnv("UNDERSTANDING_DAILY_LIMIT", raw);
    expect(understandingDailyLimit()).toBe(30);
  });

  it("reads a valid limit", () => {
    vi.stubEnv("UNDERSTANDING_DAILY_LIMIT", "12");
    expect(understandingDailyLimit()).toBe(12);
  });
});
