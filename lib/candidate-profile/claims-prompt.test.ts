import { describe, expect, it } from "vitest";
import type { CandidateEvidenceRecord } from "./service";
import { claimsPromptState, evidenceNeedingClaims } from "./claims-prompt";

const claim = {
  id: "c1",
  statement: "Cut build time by half",
} as unknown as NonNullable<CandidateEvidenceRecord["approvedClaims"]>[number];

function record(
  id: string,
  extra: Partial<CandidateEvidenceRecord> = {},
): CandidateEvidenceRecord {
  return { id, confirmed: true, ...extra } as CandidateEvidenceRecord;
}

describe("evidenceNeedingClaims", () => {
  it("returns nothing when every confirmed record has claims", () => {
    expect(
      evidenceNeedingClaims([
        record("a", { approvedClaims: [claim] }),
        record("b", { approvedClaims: [claim] }),
      ]),
    ).toEqual([]);
  });

  it("returns confirmed records without approved claims, in order", () => {
    const list = [
      record("a"),
      record("b", { approvedClaims: [claim] }),
      record("c"),
    ];
    expect(evidenceNeedingClaims(list).map((item) => item.id)).toEqual([
      "a",
      "c",
    ]);
  });

  it("ignores unconfirmed evidence", () => {
    expect(
      evidenceNeedingClaims([
        record("a", { confirmed: false }),
        record("b"),
      ]).map((item) => item.id),
    ).toEqual(["b"]);
  });

  it("counts an empty approvedClaims array as needing claims", () => {
    expect(
      evidenceNeedingClaims([record("a", { approvedClaims: [] })]),
    ).toHaveLength(1);
  });

  it("does not mutate its input", () => {
    const list = Object.freeze([
      Object.freeze(record("a")),
    ]) as CandidateEvidenceRecord[];
    expect(() => evidenceNeedingClaims(list)).not.toThrow();
    expect(list).toHaveLength(1);
  });
});

describe("claimsPromptState", () => {
  it("hides the prompt when nothing needs claims", () => {
    expect(
      claimsPromptState([record("a", { approvedClaims: [claim] })]),
    ).toEqual({
      count: 0,
      firstId: null,
      show: false,
    });
  });

  it("shows the count and first id", () => {
    expect(claimsPromptState([record("a"), record("b")])).toEqual({
      count: 2,
      firstId: "a",
      show: true,
    });
  });

  it("stays hidden while the dismissed count covers the current count", () => {
    const list = [record("a"), record("b")];
    expect(claimsPromptState(list, 2).show).toBe(false);
    expect(claimsPromptState(list, 3).show).toBe(false);
  });

  it("reappears when more projects need claims than at dismissal", () => {
    expect(claimsPromptState([record("a"), record("b")], 1).show).toBe(true);
  });
});
