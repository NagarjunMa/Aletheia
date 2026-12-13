// lib/candidate-profile/claims-repository.test.ts
import { describe, expect, it, vi } from "vitest";
import {
  claimSourceHash,
  reserveClaimExtraction,
  selectCurrentClaims,
  type ClaimRow,
} from "./claims-repository";

const row = (over: Partial<ClaimRow> = {}): ClaimRow => ({
  id: "11111111-1111-4111-8111-111111111111",
  short_id: "22222222-2222-4222-8222-222222222222",
  evidence_id: "e1",
  resume_id: null,
  statement: "I cut p95 latency 40% for cached reads.",
  short_statement: null,
  kind: "outcome",
  source_hash: claimSourceHash("rev-1"),
  approved_at: "2026-12-11T00:00:00Z",
  sort_order: 0,
  ...over,
});

describe("claim source hash", () => {
  it("is a stable 64-char sha256", () => {
    expect(claimSourceHash("a")).toBe(claimSourceHash("a"));
    expect(claimSourceHash("a")).toHaveLength(64);
    expect(claimSourceHash("a")).not.toBe(claimSourceHash("b"));
  });
});

describe("selectCurrentClaims", () => {
  const hashes = new Map([["e1", claimSourceHash("rev-1")]]);
  it("keeps approved claims whose hash matches the current source", () => {
    expect(
      selectCurrentClaims([row()], "evidence_id", hashes).get("e1"),
    ).toEqual([
      {
        id: row().id,
        shortId: row().short_id,
        statement: row().statement,
        kind: "outcome",
      },
    ]);
  });
  it("drops unapproved, stale and unknown-source claims", () => {
    const rows = [
      row({ approved_at: null }),
      row({
        id: "33333333-3333-4333-8333-333333333333",
        source_hash: claimSourceHash("rev-0"),
      }),
      row({ id: "44444444-4444-4444-8444-444444444444", evidence_id: "other" }),
    ];
    expect(selectCurrentClaims(rows, "evidence_id", hashes).size).toBe(0);
  });
  it("includes the short form only when present", () => {
    const out = selectCurrentClaims(
      [row({ short_statement: "Cut p95 40%." })],
      "evidence_id",
      hashes,
    );
    expect(out.get("e1")?.[0]?.shortStatement).toBe("Cut p95 40%.");
  });
});

describe("reserveClaimExtraction", () => {
  const client = (data: unknown, error: unknown = null) =>
    ({ rpc: vi.fn().mockResolvedValue({ data, error }) }) as never;
  it("returns allowed, exhausted, and fails closed on error", async () => {
    expect(await reserveClaimExtraction(client(true), 20)).toBe("allowed");
    expect(await reserveClaimExtraction(client(false), 20)).toBe("exhausted");
    expect(await reserveClaimExtraction(client(null, { code: "x" }), 20)).toBe(
      "unavailable",
    );
  });
});
