import { describe, expect, it } from "vitest";
import { candidateEvidenceInputSchema } from "./schema";
import {
  evidenceFactFields,
  evidenceReviewSource,
  prepareFactReview,
  readFactReview,
  readV1FactReview,
} from "./fact-review";

const evidence = candidateEvidenceInputSchema.parse({
  kind: "technical_project",
  title: "Policy agent",
  context: "A training prototype, not production.",
  actions: "I built a policy-grounded prototype.",
  confirmed: true,
});
const fact = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "action",
  excerpt: evidence.actions,
  confirmed: true,
};

describe("one-time individual fact review", () => {
  it("retains individually confirmed types and exact source excerpts", () => {
    const review = prepareFactReview(evidence, [fact]);
    expect(
      readFactReview(evidence, JSON.parse(JSON.stringify(review))),
    ).toEqual([fact]);
  });
  it("binds a review to every source field, including cross-field qualifications", () => {
    const review = prepareFactReview(evidence, [fact]);
    expect(
      readFactReview({ ...evidence, context: "Production service." }, review),
    ).toEqual([]);
    expect(readFactReview({ ...evidence, confirmed: false }, review)).toEqual(
      [],
    );
    expect(evidenceReviewSource(evidence)).toContain("training prototype");
    expect(evidenceReviewSource(evidence)).not.toBe(
      evidenceReviewSource({ ...evidence, links: ["https://example.test"] }),
    );
  });
  it.each([
    [{ ...fact, confirmed: false }],
    [{ ...fact, excerpt: "I deployed a production policy agent." }],
    [{ ...fact, kind: "target_observation" }],
    [{ ...fact, excerpt: "x".repeat(601) }],
    [fact, fact],
    Array.from({ length: 9 }, (_, index) => ({
      ...fact,
      id: `11111111-1111-4111-8111-11111111111${index}`,
      excerpt: evidence.actions.slice(index),
    })),
  ])("rejects unsupported, unconfirmed or unbounded facts", (...facts) => {
    expect(() => prepareFactReview(evidence, facts)).toThrow(
      "Facts could not be verified",
    );
  });
  it("treats legacy, malformed and forged-source reviews as unreviewed", () => {
    expect(readFactReview(evidence, null)).toEqual([]);
    expect(
      readFactReview(evidence, {
        version: 1,
        source: evidenceReviewSource(evidence),
        facts: [{ ...fact, excerpt: "Invented claim" }],
      }),
    ).toEqual([]);
  });
  it("allows withdrawing all facts without changing the saved story", () => {
    expect(readFactReview(evidence, prepareFactReview(evidence, []))).toEqual(
      [],
    );
  });
  it("does not allow reviewing a project whose confirmation was withdrawn", () => {
    expect(() =>
      prepareFactReview({ ...evidence, confirmed: false }, [fact]),
    ).toThrow("Facts could not be verified");
  });
});

const claim = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  shortId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  statement: "I built a policy-grounded prototype.",
  shortStatement: "Built a policy prototype.",
  kind: "action" as const,
};
describe("approved claims (v2)", () => {
  it("returns claim statements and short forms instead of whole fields", () => {
    const withClaims = { ...evidence, approvedClaims: [claim] };
    expect(readFactReview(withClaims, undefined)).toEqual([
      {
        id: claim.id,
        kind: "action",
        excerpt: claim.statement,
        confirmed: true,
      },
      {
        id: claim.shortId,
        kind: "action",
        excerpt: claim.shortStatement,
        confirmed: true,
      },
    ]);
    // Raw fields stay visible to exclusion checks; duplicates appear once.
    expect(evidenceFactFields(withClaims)).toEqual([
      evidence.actions,
      evidence.context,
      evidence.title,
      claim.shortStatement,
    ]);
  });
  it("claims need no whole-field containment and ignore a stale v1 review", () => {
    const stale = prepareFactReview(evidence, [fact]);
    const rewritten = { ...claim, statement: "I designed a policy prototype." };
    const withClaims = {
      ...evidence,
      context: "Changed.",
      approvedClaims: [rewritten],
    };
    const ids = readFactReview(withClaims, stale).map((f) => f.id);
    expect(ids).toContain(claim.id);
    expect(ids).not.toContain(fact.id);
  });
  it("returns nothing for an unconfirmed project even with claims", () => {
    expect(
      readFactReview(
        { ...evidence, confirmed: false, approvedClaims: [claim] },
        null,
      ),
    ).toEqual([]);
  });
  it("is unchanged when there are no approved claims", () => {
    const review = prepareFactReview(evidence, [fact]);
    expect(readFactReview({ ...evidence, approvedClaims: [] }, review)).toEqual(
      [fact],
    );
    expect(evidenceFactFields({ ...evidence, approvedClaims: [] })).toEqual(
      evidenceFactFields(evidence),
    );
  });
  it("readV1FactReview ignores claims so the v1 editor sees its own facts", () => {
    const review = prepareFactReview(evidence, [fact]);
    const withClaims = { ...evidence, approvedClaims: [claim] };
    expect(readV1FactReview(withClaims, review)).toEqual([fact]);
    expect(readV1FactReview(evidence, review)).toEqual([fact]);
  });
});
