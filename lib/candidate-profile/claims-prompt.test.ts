import { describe, expect, it } from "vitest";
import type { CandidateEvidenceRecord } from "./service";
import {
  claimsProgress,
  claimsPromptState,
  claimsRunLabel,
  evidenceNeedingClaims,
  shouldGenerateClaimsAfterSave,
} from "./claims-prompt";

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

describe("claimsProgress", () => {
  const withClaims = (id: string) => record(id, { approvedClaims: [claim] });

  it("is hidden when there is no confirmed project", () => {
    expect(claimsProgress([]).view).toBe("hidden");
    expect(claimsProgress([record("a", { confirmed: false })])).toMatchObject({
      view: "hidden",
      total: 0,
    });
  });

  it("counts confirmed projects with and without claims", () => {
    const progress = claimsProgress([
      withClaims("a"),
      record("b"),
      record("c", { confirmed: false }),
      record("d"),
      withClaims("e"),
      withClaims("f"),
    ]);
    expect(progress).toEqual({
      view: "banner",
      total: 5,
      withClaims: 3,
      needing: 2,
      needingIds: ["b", "d"],
      percent: 60,
      label: "3 of 5 projects have claims",
    });
  });

  it("uses the singular for one project", () => {
    expect(claimsProgress([record("a")]).label).toBe(
      "0 of 1 project has claims",
    );
    expect(claimsProgress([withClaims("a")]).label).toBe(
      "1 of 1 project has claims",
    );
  });

  it("collapses to a chip that keeps the count after Not now", () => {
    const list = [withClaims("a"), record("b"), record("c")];
    const chip = claimsProgress(list, 2);
    expect(chip.view).toBe("chip");
    expect(chip.label).toBe("1 of 3 projects have claims");
    expect(chip.needing).toBe(2);
    expect(claimsProgress(list, 5).view).toBe("chip");
  });

  it("returns to the banner when more projects need claims than at dismissal", () => {
    expect(claimsProgress([record("a"), record("b")], 1).view).toBe("banner");
  });

  it("never hides while a project needs claims", () => {
    for (const dismissed of [0, 1, 2, 99])
      expect(claimsProgress([record("a")], dismissed).view).not.toBe("hidden");
  });

  it("is complete when every confirmed project has claims", () => {
    expect(claimsProgress([withClaims("a"), withClaims("b")], 3)).toMatchObject(
      { view: "complete", needing: 0, percent: 100, needingIds: [] },
    );
  });
});

describe("shouldGenerateClaimsAfterSave", () => {
  const base = {
    kind: "achievement",
    title: "Cache layer",
    context: "",
    actions: "I built a cache.",
    outcome: "",
    metrics: [],
    skills: [],
    links: [],
  } as Partial<CandidateEvidenceRecord>;

  it("does not generate for an unconfirmed project", () => {
    expect(
      shouldGenerateClaimsAfterSave(
        undefined,
        record("a", { ...base, confirmed: false }),
      ),
    ).toBe(false);
  });

  it("generates for a new or newly confirmed project", () => {
    expect(shouldGenerateClaimsAfterSave(undefined, record("a", base))).toBe(
      true,
    );
    expect(
      shouldGenerateClaimsAfterSave(
        record("a", { ...base, confirmed: false }),
        record("a", base),
      ),
    ).toBe(true);
  });

  it("generates when a confirmed project has no claims yet", () => {
    expect(
      shouldGenerateClaimsAfterSave(record("a", base), record("a", base)),
    ).toBe(true);
  });

  it("regenerates when the saved text changed", () => {
    expect(
      shouldGenerateClaimsAfterSave(
        record("a", { ...base, approvedClaims: [claim] }),
        record("a", { ...base, actions: "I built a Redis cache." }),
      ),
    ).toBe(true);
  });

  it("does not regenerate when nothing changed and claims exist", () => {
    expect(
      shouldGenerateClaimsAfterSave(
        record("a", { ...base, approvedClaims: [claim] }),
        record("a", { ...base, sortOrder: 4 }),
      ),
    ).toBe(false);
  });
});

describe("claimsRunLabel", () => {
  it("describes each state of a run", () => {
    expect(claimsRunLabel({ state: "working" })).toBe("Creating claims…");
    expect(claimsRunLabel({ state: "done", approved: 1, pending: 0 })).toBe(
      "1 claim ready",
    );
    expect(claimsRunLabel({ state: "done", approved: 5, pending: 0 })).toBe(
      "5 claims ready",
    );
    expect(claimsRunLabel({ state: "done", approved: 5, pending: 2 })).toBe(
      "5 claims ready, 2 to review",
    );
    expect(claimsRunLabel({ state: "done", approved: 0, pending: 3 })).toBe(
      "3 claims need your review",
    );
    expect(claimsRunLabel({ state: "done", approved: 0, pending: 0 })).toBe(
      "No claims could be created from this text",
    );
    expect(claimsRunLabel({ state: "failed" })).toBe("Could not create claims");
  });
});
