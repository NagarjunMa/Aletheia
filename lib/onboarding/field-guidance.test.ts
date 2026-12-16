import { describe, expect, it } from "vitest";
import { MAX_FACT_EXCERPT } from "@/lib/candidate-profile/fact-review";
import {
  candidateEvidenceInputSchema,
  candidateProfileInputSchema,
} from "@/lib/candidate-profile/schema";
import { counterState, FIELD_GUIDANCE } from "./field-guidance";

describe("counterState", () => {
  it("turns near at 90 percent and over above the limit", () => {
    const tone = (length: number) =>
      counterState("x".repeat(length), { max: 100 }).tone;
    expect(tone(89)).toBe("ok");
    expect(tone(90)).toBe("near");
    expect(tone(100)).toBe("near");
    expect(tone(101)).toBe("over");
  });

  it("counts list items and the longest item the way the editor splits them", () => {
    const limit = { items: 3, perItem: 10 };
    expect(counterState("one\ntwo, three\n\n", limit)).toEqual({
      count: 3,
      max: 3,
      longest: 5,
      perItem: 10,
      tone: "near",
    });
    expect(counterState("a\nb\nc\nd", limit).tone).toBe("over");
    expect(counterState("x".repeat(11), limit).tone).toBe("over");
    expect(counterState("", limit)).toMatchObject({ count: 0, tone: "ok" });
  });
});

describe("counterState and saved values", () => {
  it("counts repeated items once, as saving does", () => {
    expect(counterState("One\none\ntwo", { items: 2 })).toMatchObject({
      count: 2,
      tone: "near",
    });
  });

  it("states minimum lengths and that commas split lists", () => {
    expect(FIELD_GUIDANCE.title.why).toContain("At least 2 characters");
    expect(FIELD_GUIDANCE.actions.why).toContain("At least 12 characters");
    expect(FIELD_GUIDANCE.excludedClaims.why).toContain("Commas");
  });
});

describe("FIELD_GUIDANCE", () => {
  it("covers every guided field with a purpose and an example", () => {
    expect(Object.keys(FIELD_GUIDANCE).sort()).toEqual(
      [
        "title",
        "context",
        "actions",
        "outcome",
        "metrics",
        "skills",
        "links",
        "currentRole",
        "currentResponsibilities",
        "startupMotivation",
        "excludedClaims",
      ].sort(),
    );
    for (const guide of Object.values(FIELD_GUIDANCE)) {
      expect(guide.why.length).toBeGreaterThan(10);
      expect(guide.example.length).toBeGreaterThan(3);
    }
  });

  const evidence = {
    kind: "achievement" as const,
    title: "Refund agent",
    actions: "I built a refund review agent.",
  };
  const url = "https://example.com/x";

  // The counter must agree with what the server accepts.
  it.each(["title", "context", "actions", "outcome"] as const)(
    "uses the schema's length limit for %s",
    (field) => {
      const max = FIELD_GUIDANCE[field].limit.max!;
      const parse = (length: number) =>
        candidateEvidenceInputSchema.safeParse({
          ...evidence,
          [field]: "x".repeat(length),
        }).success;
      expect(parse(max)).toBe(true);
      expect(parse(max + 1)).toBe(false);
    },
  );

  it.each([
    "currentRole",
    "currentResponsibilities",
    "startupMotivation",
  ] as const)("uses the schema's length limit for %s", (field) => {
    const max = FIELD_GUIDANCE[field].limit.max!;
    const parse = (length: number) =>
      candidateProfileInputSchema.safeParse({ [field]: "x".repeat(length) })
        .success;
    expect(parse(max)).toBe(true);
    expect(parse(max + 1)).toBe(false);
  });

  it.each(["metrics", "skills", "links", "excludedClaims"] as const)(
    "uses the schema's list limits for %s",
    (field) => {
      const { items, perItem } = FIELD_GUIDANCE[field].limit;
      const item = (index: number, length = 0) =>
        (field === "links" ? `${url}${index}` : `${index}`).padEnd(
          length || 2,
          "x",
        );
      const parse = (list: string[]) =>
        field === "excludedClaims"
          ? candidateProfileInputSchema.safeParse({ [field]: list }).success
          : candidateEvidenceInputSchema.safeParse({
              ...evidence,
              [field]: list,
            }).success;
      const list = (length: number) =>
        Array.from({ length }, (_, index) => item(index));
      expect(parse(list(items!))).toBe(true);
      expect(parse(list(items! + 1))).toBe(false);
      if (perItem) {
        expect(parse([item(1, perItem)])).toBe(true);
        expect(parse([item(1, perItem + 1)])).toBe(false);
      }
    },
  );

  it("shares the fact limit for the fact fields", () => {
    for (const field of ["context", "actions", "outcome"] as const)
      expect(FIELD_GUIDANCE[field].limit.max).toBe(MAX_FACT_EXCERPT);
  });
});
