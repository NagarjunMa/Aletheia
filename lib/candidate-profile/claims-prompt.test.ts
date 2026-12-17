import { describe, expect, it } from "vitest";
import { evidenceReviewSource } from "./fact-review";
import type { CandidateEvidenceRecord } from "./service";
import {
  claimsPill,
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
      review: 0,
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

  it("does not repeat a run in progress on the same text", () => {
    const item = record("a", base);
    const working = {
      state: "working" as const,
      source: evidenceReviewSource(item),
    };
    expect(shouldGenerateClaimsAfterSave(item, item, working)).toBe(false);
    expect(
      shouldGenerateClaimsAfterSave(
        item,
        record("a", { ...base, actions: "I built a Redis cache." }),
        working,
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

describe("projects whose claims wait for review", () => {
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
  const source = evidenceReviewSource(record("a", base));
  const pendingRun = {
    state: "done",
    approved: 0,
    pending: 3,
    source,
  } as const;

  it("counts a project with pending claims for its current text as needing review", () => {
    const progress = claimsProgress(
      [
        record("a", base),
        record("b", base),
        record("c", { approvedClaims: [claim] }),
      ],
      0,
      { a: pendingRun },
    );
    expect(progress).toMatchObject({
      view: "banner",
      total: 3,
      withClaims: 1,
      needing: 1,
      review: 1,
      needingIds: ["b"],
      label: "1 of 3 projects have claims · 1 needs your review",
    });
  });

  it("shows a review state, not completion, when only reviews remain", () => {
    const progress = claimsProgress([record("a", base), record("b", base)], 0, {
      a: pendingRun,
      b: pendingRun,
    });
    expect(progress).toMatchObject({
      view: "review",
      needing: 0,
      review: 2,
      needingIds: [],
      label: "0 of 2 projects have claims · 2 need your review",
    });
  });

  it("ignores a run for older text, a run with nothing pending and a failed run", () => {
    const list = [record("a", { ...base, actions: "I built a Redis cache." })];
    for (const run of [
      pendingRun,
      {
        state: "done",
        approved: 0,
        pending: 0,
        source: evidenceReviewSource(list[0]!),
      },
      { state: "failed" },
      { state: "working" },
    ] as const)
      expect(claimsProgress(list, 0, { a: run })).toMatchObject({
        view: "banner",
        needing: 1,
        review: 0,
      });
  });

  it("does not start another run for text a run already completed on", () => {
    const saved = record("a", base);
    for (const run of [
      pendingRun,
      { state: "done", approved: 0, pending: 0, source },
      { state: "done", approved: 4, pending: 0, source },
    ] as const)
      expect(shouldGenerateClaimsAfterSave(saved, saved, run)).toBe(false);
  });

  it("starts a run after a failed run or when the text changed since the last run", () => {
    const saved = record("a", base);
    expect(
      shouldGenerateClaimsAfterSave(saved, saved, { state: "failed" }),
    ).toBe(true);
    expect(
      shouldGenerateClaimsAfterSave(
        saved,
        record("a", { ...base, outcome: "It was faster." }),
        pendingRun,
      ),
    ).toBe(true);
  });

  it("says how many approved claims a run replaced", () => {
    expect(
      claimsRunLabel({ state: "done", approved: 5, pending: 0, replaced: 3 }),
    ).toBe("5 claims ready, replacing 3 approved earlier");
    expect(
      claimsRunLabel({ state: "done", approved: 5, pending: 2, replaced: 1 }),
    ).toBe("5 claims ready, 2 to review, replacing 1 approved earlier");
    expect(
      claimsRunLabel({ state: "done", approved: 5, pending: 0, replaced: 0 }),
    ).toBe("5 claims ready");
  });
});

describe("claimsPill", () => {
  const item = record("a", {
    title: "T",
    actions: "Built it",
    context: "",
    outcome: "",
    metrics: [],
    skills: [],
    links: [],
  });
  const done = (approved: number, pending: number, source?: string) => ({
    state: "done" as const,
    approved,
    pending,
    source: source ?? evidenceReviewSource(item),
  });

  it("has nothing to say about an unconfirmed project", () => {
    expect(claimsPill({ ...item, confirmed: false })).toBeNull();
  });

  it("counts saved claims, whatever the last run did", () => {
    const saved = { ...item, approvedClaims: [claim] };
    const view = { state: "view", label: "1 claim", action: "View" };
    expect(claimsPill(saved)).toEqual(view);
    expect(claimsPill(saved, { state: "failed" })).toEqual(view);
    expect(claimsPill(saved, { state: "working" })?.state).toBe("working");
  });

  it("uses a finished run until the page reloads its claims", () => {
    expect(claimsPill(item, done(4, 1))).toMatchObject({
      state: "view",
      label: "4 claims",
    });
    expect(claimsPill(item, done(0, 2))?.state).toBe("review");
    expect(claimsPill(item, done(0, 0))).toMatchObject({
      state: "create",
      label: "No claims found",
    });
  });

  it("ignores a run on older text and offers to create claims", () => {
    expect(claimsPill(item, done(4, 0, "older text"))).toEqual({
      state: "create",
      label: "No claims yet",
      action: "Create",
    });
    expect(claimsPill(item, { state: "failed" })).toMatchObject({
      state: "create",
      action: "Try again",
    });
  });
});
