import { afterEach, describe, expect, it, vi } from "vitest";
import { enforceMeaningRule } from "./meaning-rules";

const { info } = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("@/lib/logger", () => ({ createLogger: () => ({ info }) }));

describe("enforceMeaningRule", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    info.mockClear();
  });

  it("enforces every rule by default and records that it matched", () => {
    expect(enforceMeaningRule("number", "cited_note")).toBe(true);
    expect(info).toHaveBeenCalledWith(
      {
        event: "meaning_rule.fired",
        stage: "cited_note",
        rule: "number",
        reason: "enforced",
      },
      expect.any(String),
    );
  });

  it("flags only the rules named in the list", () => {
    vi.stubEnv("MEANING_RULES_FLAG_ONLY", " number ,letter_form");
    expect(enforceMeaningRule("number", "cited_answer")).toBe(false);
    expect(enforceMeaningRule("letter_form", "cited_answer")).toBe(false);
    expect(enforceMeaningRule("claim_reworded", "cited_answer")).toBe(true);
    expect(info.mock.calls.map(([fields]) => fields.reason)).toEqual([
      "flagged",
      "flagged",
      "enforced",
    ]);
  });

  it("flags every rule for `all`", () => {
    vi.stubEnv("MEANING_RULES_FLAG_ONLY", "all");
    expect(enforceMeaningRule("judge_override", "reviewed_workflow")).toBe(
      false,
    );
  });

  it("records a fixed sub-rule name and drops anything else", () => {
    enforceMeaningRule("letter_form", "cited_answer", "sign_off");
    enforceMeaningRule("letter_form", "cited_answer", "Kind regards, Sam");
    expect(info.mock.calls.map(([fields]) => fields.rule)).toEqual([
      "letter_form:sign_off",
      "letter_form",
    ]);
  });
});
