import { describe, expect, it } from "vitest";
import {
  approvedClaimFacts,
  approvedClaimStatements,
  claimDraftSchema,
  claimSourceFields,
  hasNumberOutsideSource,
  verifyClaimDraft,
  type ApprovedClaim,
} from "./claims";

const evidence = {
  title: "Cache layer",
  context: "Search was slow for repeat queries.",
  actions: "I built a Redis cache for cached reads and led 3 engineers.",
  outcome: "Cut p95 latency 40% for cached reads.",
  metrics: ["p95 latency 40% lower", "3 engineers"],
  skills: ["Redis"],
};
const fields = claimSourceFields(evidence);
const draft = {
  statement: "I cut p95 latency 40% for cached reads.",
  kind: "outcome" as const,
  sourceField: "outcome" as const,
  sourceSpan: "Cut p95 latency 40% for cached reads.",
};

describe("claim drafts", () => {
  it("enforces statement and short-statement bounds", () => {
    expect(claimDraftSchema.safeParse(draft).success).toBe(true);
    expect(
      claimDraftSchema.safeParse({ ...draft, statement: "x".repeat(201) })
        .success,
    ).toBe(false);
    expect(
      claimDraftSchema.safeParse({ ...draft, shortStatement: "x".repeat(91) })
        .success,
    ).toBe(false);
    expect(claimDraftSchema.safeParse({ ...draft, extra: 1 }).success).toBe(
      false,
    );
  });
  it("locates the exact source span and returns offsets", () => {
    expect(verifyClaimDraft(draft, fields)).toEqual({
      ok: true,
      start: 0,
      end: draft.sourceSpan.length,
    });
  });
  it("rejects a span that is not verbatim in the named field", () => {
    expect(
      verifyClaimDraft({ ...draft, sourceSpan: "Cut p95 latency 45%" }, fields),
    ).toEqual({ ok: false, reason: "SPAN_NOT_FOUND" });
    expect(
      verifyClaimDraft({ ...draft, sourceField: "context" }, fields),
    ).toEqual({ ok: false, reason: "SPAN_NOT_FOUND" });
  });
  it("rejects a span shorter than 12 characters unless it is the whole field", () => {
    expect(verifyClaimDraft({ ...draft, sourceSpan: "C" }, fields)).toEqual({
      ok: false,
      reason: "SPAN_TOO_SHORT",
    });
    expect(
      verifyClaimDraft({ ...draft, sourceSpan: "Cut p95 lat" }, fields),
    ).toEqual({ ok: false, reason: "SPAN_TOO_SHORT" });
    expect(
      verifyClaimDraft(
        {
          ...draft,
          statement: "I cut p95 latency for cached reads.",
          sourceSpan: "Cut p95 late",
        },
        fields,
      ).ok,
    ).toBe(true);
    // A field shorter than 12 characters may be cited whole.
    expect(
      verifyClaimDraft(
        {
          statement: "I used Redis for the cache layer.",
          kind: "technology",
          sourceField: "skills",
          sourceSpan: "Redis",
        },
        fields,
      ),
    ).toEqual({ ok: true, start: 0, end: 5 });
  });
  it("rejects a number that is not in the span, including in the short form", () => {
    expect(
      verifyClaimDraft({ ...draft, statement: "I cut latency 45%." }, fields),
    ).toEqual({ ok: false, reason: "NUMBER_NOT_IN_SPAN" });
    expect(
      verifyClaimDraft({ ...draft, shortStatement: "Cut latency 90%" }, fields),
    ).toEqual({ ok: false, reason: "NUMBER_NOT_IN_SPAN" });
  });
  it("compares numbers by value whether or not a percent sign is written", () => {
    const f = claimSourceFields({
      ...evidence,
      outcome: "Citation errors fell 14% over the quarter.",
    });
    const base = {
      kind: "outcome" as const,
      sourceField: "outcome" as const,
      sourceSpan: "Citation errors fell 14% over the quarter.",
    };
    expect(
      verifyClaimDraft(
        { ...base, statement: "I cut citation errors 14 percent." },
        f,
      ).ok,
    ).toBe(true);
    expect(
      verifyClaimDraft(
        {
          ...base,
          statement: "I cut citation errors 14%.",
          sourceSpan: "Citation errors fell 14 percent",
        },
        claimSourceFields({
          ...evidence,
          outcome: "Citation errors fell 14 percent.",
        }),
      ).ok,
    ).toBe(true);
    expect(
      verifyClaimDraft({ ...base, statement: "I cut citation errors 41%." }, f),
    ).toEqual({ ok: false, reason: "NUMBER_NOT_IN_SPAN" });
  });
  it("accepts thousands separators and percent signs consistently", () => {
    const f = claimSourceFields({
      ...evidence,
      outcome: "Served 1,200 users.",
    });
    expect(
      verifyClaimDraft(
        {
          statement: "I served 1200 users.",
          kind: "outcome",
          sourceField: "outcome" as const,
          sourceSpan: "Served 1,200 users.",
        },
        f,
      ).ok,
    ).toBe(true);
  });
});

describe("approved claims as facts", () => {
  const claim: ApprovedClaim = {
    id: "11111111-1111-4111-8111-111111111111",
    shortId: "22222222-2222-4222-8222-222222222222",
    statement: draft.statement,
    shortStatement: "Cut p95 latency 40%.",
    kind: "outcome",
  };
  it("returns the statement and the short form as separate confirmed facts", () => {
    expect(approvedClaimFacts([claim])).toEqual([
      {
        id: claim.id,
        kind: "outcome",
        excerpt: draft.statement,
        confirmed: true,
      },
      {
        id: claim.shortId,
        kind: "outcome",
        excerpt: "Cut p95 latency 40%.",
        confirmed: true,
      },
    ]);
    expect(approvedClaimStatements([claim])).toEqual([
      draft.statement,
      "Cut p95 latency 40%.",
    ]);
  });
  it("omits a missing short form", () => {
    const { shortStatement: _s, ...bare } = claim;
    expect(approvedClaimFacts([bare])).toHaveLength(1);
  });
});

describe("numbers checked against the whole source", () => {
  it("accepts a number from any field and rejects one in no field", () => {
    expect(
      hasNumberOutsideSource("I led 3 engineers and cut 40%.", fields),
    ).toBe(false);
    expect(hasNumberOutsideSource("I cut latency 45%.", fields)).toBe(true);
    expect(hasNumberOutsideSource("I built a cache.", fields)).toBe(false);
  });
});
