import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/lib/database/types";
import { claimSourceHash } from "./claims-repository";
import { evidenceReviewSource } from "./fact-review";
import { mapCandidateEvidenceRow } from "./service";
import {
  evidenceSourceText,
  listUnderstandingSources,
} from "./understanding-sources";

const row = (overrides: Record<string, unknown> = {}) => ({
  id: "e1",
  user_id: "owner",
  kind: "technical_project",
  title: "Policy agent",
  context: "Prototype for internal reviewers.",
  actions: "I built a policy agent.",
  outcome: "",
  metrics: ["40% faster review", "3 reviewers"],
  skills: ["TypeScript", "Postgres"],
  links: [],
  confirmed_at: "2026-12-11T10:00:00.000Z",
  updated_at: "2026-12-11T10:00:00.000Z",
  sort_order: 0,
  fact_review: null,
  created_at: "2026-12-11T10:00:00.000Z",
  ...overrides,
});

/** Records every filter so the test can prove the read is owner-scoped. */
function fakeDb(results: Record<string, { data: unknown; error: unknown }>) {
  const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
  const from = (table: string) => {
    const call = { table, ops: [] as Array<[string, unknown[]]> };
    calls.push(call);
    const builder: Record<string, unknown> = {
      then: (resolve: (_value: unknown) => unknown) =>
        Promise.resolve(results[table]).then(resolve),
    };
    for (const name of ["select", "eq", "not", "order", "maybeSingle"])
      builder[name] = (...args: unknown[]) => {
        call.ops.push([name, args]);
        return builder;
      };
    return builder;
  };
  return { client: { from } as unknown as SupabaseClient<Database>, calls };
}

const resume = {
  id: "r1",
  user_id: "owner",
  is_primary: true,
  review_source_verified: true,
  parsed_text: "  Led a team of 4 engineers.  ",
};

describe("evidenceSourceText", () => {
  it("keeps every filled field in a fixed order and skips empty ones", () => {
    expect(evidenceSourceText(mapCandidateEvidenceRow(row() as never))).toBe(
      [
        "Title: Policy agent",
        "Context: Prototype for internal reviewers.",
        "What I did: I built a policy agent.",
        "Metrics: 40% faster review; 3 reviewers",
        "Skills: TypeScript, Postgres",
      ].join("\n"),
    );
  });
});

describe("listUnderstandingSources", () => {
  it("returns confirmed projects then the résumé, hashed like claims", async () => {
    const db = fakeDb({
      candidate_evidence: { data: [row()], error: null },
      user_resume_review_sources: { data: resume, error: null },
    });
    const sources = await listUnderstandingSources(db.client, "owner");
    expect(
      sources.map(({ key, kind, title }) => ({ key, kind, title })),
    ).toEqual([
      { key: "evidence:e1", kind: "evidence", title: "Policy agent" },
      { key: "resume:r1", kind: "resume", title: "Résumé" },
    ]);
    expect(sources[0]!.hash).toBe(
      claimSourceHash(
        evidenceReviewSource(mapCandidateEvidenceRow(row() as never)),
      ),
    );
    expect(sources[1]).toMatchObject({
      text: "Led a team of 4 engineers.",
      hash: claimSourceHash("Led a team of 4 engineers."),
    });
    for (const call of db.calls)
      expect(call.ops).toContainEqual(["eq", ["user_id", "owner"]]);
    expect(db.calls[0]!.ops).toContainEqual([
      "not",
      ["confirmed_at", "is", null],
    ]);
    expect(db.calls[1]!.ops).toContainEqual(["eq", ["is_primary", true]]);
    expect(db.calls[1]!.ops).toContainEqual([
      "eq",
      ["review_source_verified", true],
    ]);
  });

  it("skips rows that are another user's, unconfirmed or unverified", async () => {
    const db = fakeDb({
      candidate_evidence: {
        data: [
          row({ user_id: "other" }),
          row({ id: "e2", confirmed_at: null }),
        ],
        error: null,
      },
      user_resume_review_sources: {
        data: { ...resume, review_source_verified: false },
        error: null,
      },
    });
    expect(await listUnderstandingSources(db.client, "owner")).toEqual([]);
  });

  it("throws when either read fails", async () => {
    const db = fakeDb({
      candidate_evidence: { data: null, error: { message: "x" } },
      user_resume_review_sources: { data: null, error: null },
    });
    await expect(listUnderstandingSources(db.client, "owner")).rejects.toThrow(
      "Could not load sources for understanding",
    );
  });
});
