import { afterEach, describe, expect, it, vi } from "vitest";
import {
  claimExtractionDailyLimit,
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
  it("defaults the daily cap to 20 and rejects invalid values", () => {
    expect(claimExtractionDailyLimit()).toBe(20);
    vi.stubEnv("CLAIM_EXTRACTION_DAILY_LIMIT", "5");
    expect(claimExtractionDailyLimit()).toBe(5);
    for (const bad of ["0", "-1", "abc", "1.5", "1000"]) {
      vi.stubEnv("CLAIM_EXTRACTION_DAILY_LIMIT", bad);
      expect(claimExtractionDailyLimit()).toBe(20);
    }
  });
});
