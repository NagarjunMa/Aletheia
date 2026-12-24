import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  outputWorkUnits,
  retryAfterSeconds,
  resolveWorkUnitLimit,
  applicationAnswerContract,
  reviewedDraftBudgetMs,
} from "./generation-admission";

describe("server-owned generation work policy", () => {
  it.each([
    [600, 1],
    [1_000, 1],
    [2_000, 2],
    [3_500, 4],
    [8_000, 8],
  ])("maps %i output tokens to %i weighted units", (tokens, expected) =>
    expect(outputWorkUnits(tokens)).toBe(expected),
  );
  it.each([0, -1, 1.5, NaN, Infinity])(
    "rejects invalid budget %s",
    (tokens) => {
      expect(() => outputWorkUnits(tokens)).toThrow();
    },
  );
  it("rounds retry guidance up and never reports zero", () => {
    expect(retryAfterSeconds(10_001, 10_000)).toBe(1);
    expect(retryAfterSeconds(11_001, 10_000)).toBe(2);
  });
  it("never configures a work limit below the five-answer YC batch cost", () => {
    expect(resolveWorkUnitLimit("8")).toBe(8);
    expect(resolveWorkUnitLimit("7")).toBe(60);
    expect(resolveWorkUnitLimit("1")).toBe(60);
    expect(resolveWorkUnitLimit("1001")).toBe(60);
  });
});

describe("application answer contract", () => {
  it("keeps the old range for extensions that reject anything else", () => {
    expect(applicationAnswerContract("1.0.40")).toEqual({
      words: { minimum: 50, maximum: 150 },
      specificGaps: false,
      perQuestionCredits: false,
      answerChecks: false,
    });
    expect(applicationAnswerContract("1.0.41")).toEqual({
      words: { minimum: 1, maximum: 200 },
      specificGaps: true,
      perQuestionCredits: false,
      answerChecks: false,
    });
  });

  it("prices each question only for an extension that shows that price", () => {
    expect(applicationAnswerContract("1.0.41").perQuestionCredits).toBe(false);
    expect(applicationAnswerContract("1.0.42").perQuestionCredits).toBe(true);
    expect(applicationAnswerContract("1.1.0").perQuestionCredits).toBe(true);
  });

  it("sends checks only to an extension that shows them", () => {
    expect(applicationAnswerContract("1.0.42").answerChecks).toBe(false);
    expect(applicationAnswerContract("1.0.43").answerChecks).toBe(true);
    expect(applicationAnswerContract("1.1.0").answerChecks).toBe(true);
  });
});

describe("reviewed draft deadline", () => {
  it.each([
    ["1.0.2", 24_000],
    ["1.0.39", 24_000],
    ["1.0.40", 45_000],
    ["1.1", 45_000],
  ])("gives extension %s a deadline of %i ms", (version, budget) => {
    expect(reviewedDraftBudgetMs(version)).toBe(budget);
  });

  it("always ends before the matching extension stops waiting", () => {
    const worker = readFileSync(
      "ascendia-extension/background/service-worker.js",
      "utf8",
    );
    const wait = Number(
      /"yc_application"\s*\? 120000\s*: (\d+)/u.exec(worker)?.[1],
    );
    const { version } = JSON.parse(
      readFileSync("ascendia-extension/manifest.json", "utf8"),
    );
    // Refunds and the network need time after the deadline.
    expect(wait - reviewedDraftBudgetMs(version)).toBeGreaterThanOrEqual(
      10_000,
    );
  });
});
