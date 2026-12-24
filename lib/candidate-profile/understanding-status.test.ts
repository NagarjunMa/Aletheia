import { describe, expect, it } from "vitest";
import {
  pendingSourceNames,
  understandingBannerView,
  understandingProgress,
  understandingState,
} from "./understanding-status";

const sources = [
  { key: "evidence:a", title: "A", hash: "h1" },
  { key: "evidence:b", title: "B", hash: "h2" },
  { key: "resume:r", title: "Résumé", hash: "h3" },
];

describe("understandingState", () => {
  it("is ready only when the stored hash matches the current text", () => {
    expect(
      understandingState({ hash: "h1" }, { status: "ready", sourceHash: "h1" }),
    ).toBe("ready");
    expect(
      understandingState(
        { hash: "h1" },
        { status: "ready", sourceHash: "old" },
      ),
    ).toBe("needs_update");
    expect(understandingState({ hash: "h1" }, undefined)).toBe("needs_update");
  });

  it("shows a failure only for the current text", () => {
    expect(
      understandingState(
        { hash: "h1" },
        { status: "failed", sourceHash: "h1" },
      ),
    ).toBe("failed");
    expect(
      understandingState(
        { hash: "h1" },
        { status: "failed", sourceHash: "old" },
      ),
    ).toBe("needs_update");
  });
});

describe("understandingProgress", () => {
  it("counts ready sources and names the rest", () => {
    expect(
      understandingProgress(sources, {
        "evidence:a": { status: "ready", sourceHash: "h1" },
        "evidence:b": { status: "failed", sourceHash: "h2" },
      }),
    ).toEqual({
      total: 3,
      ready: 1,
      percent: 33,
      pending: [
        { key: "evidence:b", title: "B", state: "failed" },
        { key: "resume:r", title: "Résumé", state: "needs_update" },
      ],
      label: "1 of 3 sources ready to use · 2 need updating",
    });
  });

  it("reports all ready", () => {
    expect(
      understandingProgress(sources.slice(0, 1), {
        "evidence:a": { status: "ready", sourceHash: "h1" },
      }).label,
    ).toBe("1 of 1 source ready to use");
  });

  it("reports nothing to prepare without sources", () => {
    expect(understandingProgress([], {})).toMatchObject({
      total: 0,
      ready: 0,
      percent: 0,
      pending: [],
    });
  });
});

describe("understandingBannerView", () => {
  const progress = (ready: number, total: number) =>
    understandingProgress(
      sources.slice(0, total),
      Object.fromEntries(
        sources
          .slice(0, ready)
          .map(({ key, hash }) => [key, { status: "ready", sourceHash: hash }]),
      ),
    );
  const view = (
    overrides: Partial<Parameters<typeof understandingBannerView>[0]> = {},
  ) =>
    understandingBannerView({
      claimsView: "complete",
      progress: progress(1, 3),
      running: false,
      justCompleted: false,
      dismissedCount: 0,
      ...overrides,
    });

  it.each(["banner", "chip", "review"] as const)(
    "leaves the banner to claims while claims are %s",
    (claimsView) => {
      expect(view({ claimsView })).toBe("claims");
      expect(view({ claimsView, running: true })).toBe("claims");
    },
  );

  it("leaves the banner to claims when there is nothing to prepare", () => {
    expect(view({ progress: progress(0, 0) })).toBe("claims");
    expect(view({ claimsView: "hidden", progress: progress(0, 0) })).toBe(
      "claims",
    );
  });

  it("asks the user to prepare pending sources", () => {
    expect(view()).toBe("prepare");
    expect(view({ claimsView: "hidden" })).toBe("prepare");
  });

  it("shows the run while it is working", () => {
    expect(view({ running: true })).toBe("running");
    expect(view({ running: true, dismissedCount: 5 })).toBe("running");
  });

  it("collapses after Not now until more sources need updating", () => {
    expect(view({ dismissedCount: 2 })).toBe("chip");
    expect(view({ dismissedCount: 1 })).toBe("prepare");
  });

  it("confirms completion once, then keeps one line", () => {
    expect(view({ progress: progress(3, 3), justCompleted: true })).toBe(
      "complete",
    );
    expect(view({ progress: progress(3, 3) })).toBe("chip");
  });
});

describe("pendingSourceNames", () => {
  it("names at most three sources and counts the rest", () => {
    const pending = ["A", "B", "C", "D", "E"].map((title) => ({
      key: title,
      title,
      state: "needs_update" as const,
    }));
    expect(pendingSourceNames(pending.slice(0, 2))).toBe("A, B");
    expect(pendingSourceNames(pending)).toBe("A, B, C and 2 more");
    expect(pendingSourceNames([])).toBe("");
  });
});
