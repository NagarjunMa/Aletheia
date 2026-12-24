import { describe, expect, it } from "vitest";
import {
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
