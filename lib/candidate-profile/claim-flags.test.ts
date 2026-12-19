import { afterEach, describe, expect, it, vi } from "vitest";
import {
  claimExtractionDailyLimit,
  isAutoClaimsEnabled,
  isClaimIngestionEnabled,
} from "./claim-flags";

afterEach(() => vi.unstubAllEnvs());

describe("claim ingestion flags", () => {
  it("is off unless the server flag is exactly true", () => {
    expect(isClaimIngestionEnabled()).toBe(false);
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "1");
    expect(isClaimIngestionEnabled()).toBe(false);
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    expect(isClaimIngestionEnabled()).toBe(true);
  });
  it("defaults the daily cap to 10 and rejects invalid values", () => {
    expect(claimExtractionDailyLimit()).toBe(10);
    vi.stubEnv("CLAIM_EXTRACTION_DAILY_LIMIT", "5");
    expect(claimExtractionDailyLimit()).toBe(5);
    for (const bad of ["0", "-1", "abc", "1.5", "1000"]) {
      vi.stubEnv("CLAIM_EXTRACTION_DAILY_LIMIT", bad);
      expect(claimExtractionDailyLimit()).toBe(10);
    }
  });
});

describe("automatic claims flag", () => {
  it("is off by default and needs claim ingestion as well", () => {
    expect(isAutoClaimsEnabled()).toBe(false);
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "true");
    expect(isAutoClaimsEnabled()).toBe(false);
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    expect(isAutoClaimsEnabled()).toBe(true);
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "1");
    expect(isAutoClaimsEnabled()).toBe(false);
  });
});
