import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { spyLogger } = vi.hoisted(() => {
  const spyLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  spyLogger.child.mockReturnValue(spyLogger);
  return { spyLogger };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/ai/claim-extraction", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/ai/claim-extraction")>();
  return {
    ...actual,
    extractClaims: vi.fn(),
    extractClaimsWithRepair: vi.fn(),
  };
});
vi.mock("@/lib/ai/claim-judge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/claim-judge")>();
  return { ...actual, judgeClaims: vi.fn() };
});
vi.mock("@/lib/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/logger")>();
  return { ...actual, createLogger: () => spyLogger };
});

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  ClaimExtractionError,
  extractClaims,
  extractClaimsWithRepair,
  type ClaimRepairCounts,
  type VerifiedClaim,
} from "@/lib/ai/claim-extraction";
import {
  ClaimJudgeError,
  judgeClaims,
  type ClaimJudgement,
} from "@/lib/ai/claim-judge";
import { claimSourceHash } from "@/lib/candidate-profile/claims-repository";
import { evidenceReviewSource } from "@/lib/candidate-profile/fact-review";
import { mapCandidateEvidenceRow } from "@/lib/candidate-profile/service";
import { claimSourceFields } from "@/lib/candidate-profile/claims";
import type { Tables } from "@/lib/database/types";
import {
  generateClaims,
  saveClaimReview,
  suggestClaims,
} from "./claim-actions";

const evidenceId = "11111111-1111-4111-8111-111111111111";
const resumeId = "22222222-2222-4222-8222-222222222222";
const revision = "2026-12-11T10:00:00.000Z";
const SECRET_TEXT = "I built a policy agent that cut review time by 40%.";

const evidenceRow = {
  id: evidenceId,
  user_id: "owner",
  kind: "technical_project",
  title: "Policy agent",
  context: "Prototype for internal reviewers.",
  actions: SECRET_TEXT,
  outcome: "",
  metrics: ["40% faster review"],
  skills: ["TypeScript"],
  links: [],
  confirmed_at: revision,
  updated_at: revision,
  sort_order: 0,
  fact_review: null,
  created_at: revision,
};
const evidenceRecord = mapCandidateEvidenceRow(
  evidenceRow as Tables<"candidate_evidence">,
);
const evidenceHash = claimSourceHash(evidenceReviewSource(evidenceRecord));
const resumeText = "Led a team of 4 engineers building billing APIs.";

type Op = [string, unknown[]];
type Call = { table: string; ops: Op[]; seq: number };

const uuid = (n: number) =>
  `99999999-9999-4999-8999-${String(n).padStart(12, "0")}`;

function claimRow(n: number, overrides: Record<string, unknown> = {}) {
  return {
    id: uuid(n),
    user_id: "owner",
    evidence_id: evidenceId,
    resume_id: null,
    statement: `Existing stored claim number ${n}.`,
    short_statement: null,
    kind: "action",
    source_field: "actions",
    source_start: 0,
    source_end: SECRET_TEXT.length,
    source_hash: evidenceHash,
    user_edited: false,
    approved_at: null,
    sort_order: n,
    ...overrides,
  };
}

const hasOp = (call: Call, name: string) =>
  call.ops.some(([op]) => op === name);
const opArgs = (call: Call, name: string) =>
  call.ops.filter(([op]) => op === name).map(([, args]) => args);

function fakeDb(
  options: {
    authenticated?: boolean;
    claims?: unknown[];
    rpc?: { data?: unknown; error?: unknown };
    insertError?: unknown;
    /** The insert succeeds but returns no row for this owner and source. */
    insertReturnsNothing?: boolean;
    /** Awaited before a query runs; lets a test hold one query back. */
    gate?: (_call: Call) => Promise<void> | void;
    /** Apply inserts and deletes to `claims`, as the table would. */
    stateful?: boolean;
  } = {},
) {
  const store = [...((options.claims ?? []) as Array<Record<string, unknown>>)];
  const matches = (row: Record<string, unknown>, call: Call) =>
    call.ops.every(([op, args]) => {
      if (op === "eq") return row[args[0] as string] === args[1];
      if (op === "is") return (row[args[0] as string] ?? null) === args[1];
      // Rows the test seeded have no timestamp and count as oldest.
      if (op === "lte")
        return String(row[args[0] as string] ?? "") <= String(args[1]);
      if (op === "in")
        return (args[1] as unknown[]).includes(row[args[0] as string]);
      if (op === "not" && args[1] === "in")
        return !String(args[2])
          .replace(/[()]/gu, "")
          .split(",")
          .includes(String(row[args[0] as string]));
      return true;
    });
  let seq = 0;
  let inserted = 0;
  let inserts = 0;
  const calls: Call[] = [];
  const respond = (call: Call): { data?: unknown; error?: unknown } => {
    if (call.table === "candidate_evidence") return { data: evidenceRow };
    if (call.table === "user_resume_review_sources")
      return {
        data: {
          id: resumeId,
          user_id: "owner",
          is_primary: true,
          review_source_verified: true,
          parsed_text: resumeText,
        },
      };
    if (call.table !== "candidate_claims")
      return { error: { message: "unexpected table" } };
    if (hasOp(call, "insert")) {
      if (options.insertError) return { error: options.insertError };
      const rows = opArgs(call, "insert")[0]![0] as Array<
        Record<string, unknown>
      >;
      // One timestamp per insert, later for each later insert.
      const createdAt = new Date(
        Date.UTC(2026, 11, 16, 12, 0, 0, inserts++),
      ).toISOString();
      const created = rows.map((row) => ({
        evidence_id: null,
        resume_id: null,
        ...row,
        id: uuid(900 + inserted++),
        created_at: createdAt,
      }));
      if (options.stateful) store.push(...created);
      return { data: options.insertReturnsNothing ? [] : created };
    }
    if (hasOp(call, "delete")) {
      if (options.stateful)
        for (const row of store.filter((entry) => matches(entry, call)))
          store.splice(store.indexOf(row), 1);
      return {};
    }
    if (hasOp(call, "update")) return { data: { id: uuid(1) } };
    return { data: options.stateful ? [...store] : (options.claims ?? []) };
  };
  const from = vi.fn((table: string) => {
    const call: Call = { table, ops: [], seq: seq++ };
    calls.push(call);
    const builder: Record<string | symbol, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then")
            return (
              resolve: (_value: unknown) => unknown,
              reject: (_reason: unknown) => unknown,
            ) => {
              return Promise.resolve(options.gate?.(call))
                .then(() => {
                  const result = respond(call);
                  return {
                    data: result.data ?? null,
                    error: result.error ?? null,
                  };
                })
                .then(resolve, reject);
            };
          return (...args: unknown[]) => {
            call.ops.push([String(prop), args]);
            return builder;
          };
        },
      },
    );
    return builder;
  });
  const rpc = vi.fn(async () => {
    seq++;
    const result = options.rpc ?? { data: true };
    return { data: result.data ?? null, error: result.error ?? null };
  });
  vi.mocked(createClient).mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: {
          user: options.authenticated === false ? null : { id: "owner" },
        },
        error: null,
      }),
    },
    from,
    rpc,
  } as never);
  const claimCalls = () => calls.filter((c) => c.table === "candidate_claims");
  const insertedRows = () =>
    claimCalls()
      .filter((c) => hasOp(c, "insert"))
      .flatMap(
        (c) => opArgs(c, "insert")[0]![0] as Array<Record<string, unknown>>,
      );
  const deletes = () => claimCalls().filter((c) => hasOp(c, "delete"));
  return { calls, claimCalls, insertedRows, deletes, from, rpc, store };
}

const claim = (
  n: number,
  extra: Partial<VerifiedClaim> = {},
): VerifiedClaim => ({
  statement: `I built policy agent part ${n} for reviewers.`,
  kind: "action",
  sourceField: "actions",
  sourceSpan: SECRET_TEXT,
  sourceStart: 0,
  sourceEnd: SECRET_TEXT.length,
  ...extra,
});
const repairs: ClaimRepairCounts = {
  shortDropped: 1,
  shortNumberDropped: 0,
  longStatements: 2,
  spanRelocated: 0,
  spanUnlocated: 3,
  numberRejected: 0,
};
const faithful: ClaimJudgement = { statement: "faithful", short: "none" };
const source = { sourceKind: "evidence", sourceId: evidenceId } as const;

function extracts(claims: VerifiedClaim[], rejected = 0) {
  vi.mocked(extractClaimsWithRepair).mockResolvedValue({
    claims,
    rejected,
    repairs,
  });
}

describe("generateClaims", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T12:00:00.000Z"));
    spyLogger.child.mockReturnValue(spyLogger);
    vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "true");
    vi.stubEnv("CLAIM_EXTRACTION_DAILY_LIMIT", "20");
    extracts([claim(1), claim(2)]);
    vi.mocked(judgeClaims).mockResolvedValue([faithful, faithful]);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ["AUTO_CLAIMS_ENABLED is unset", { AUTO_CLAIMS_ENABLED: "" }],
    ["AUTO_CLAIMS_ENABLED is false", { AUTO_CLAIMS_ENABLED: "false" }],
    ["claim ingestion is off", { CLAIM_INGESTION_ENABLED: "false" }],
  ])("refuses before any client or model call when %s", async (_n, env) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_DISABLED",
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(extractClaimsWithRepair).not.toHaveBeenCalled();
    expect(judgeClaims).not.toHaveBeenCalled();
  });

  it.each([
    ["unset", ""],
    ["on", "true"],
  ])(
    "leaves suggestClaims on the manual path with the flag %s",
    async (_name, value) => {
      vi.stubEnv("AUTO_CLAIMS_ENABLED", value);
      vi.mocked(extractClaims).mockResolvedValue({
        claims: [claim(1)],
        rejected: 0,
      });
      const db = fakeDb();
      const result = await suggestClaims(source);
      expect(result).toMatchObject({ ok: true, suggested: 1 });
      expect(extractClaims).toHaveBeenCalledWith({
        fields: claimSourceFields(evidenceRecord),
      });
      expect(extractClaimsWithRepair).not.toHaveBeenCalled();
      expect(judgeClaims).not.toHaveBeenCalled();
      expect(db.insertedRows()).toHaveLength(1);
      expect(db.insertedRows()[0]).toMatchObject({ approved_at: null });
    },
  );

  it("rejects malformed input and unauthenticated callers without a model call", async () => {
    for (const input of [
      { sourceKind: "evidence", sourceId: "nope" },
      { ...source, userId: "other" },
      null,
    ])
      expect(await generateClaims(input)).toMatchObject({
        ok: false,
        code: "CLAIMS_INVALID",
      });
    expect(createClient).not.toHaveBeenCalled();
    const db = fakeDb({ authenticated: false });
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "AUTH_REQUIRED",
    });
    expect(db.from).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
    expect(extractClaimsWithRepair).not.toHaveBeenCalled();
  });

  it("makes no model call when the quota is exhausted or unavailable", async () => {
    const db = fakeDb({ rpc: { data: false } });
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_DAILY_LIMIT",
    });
    expect(db.rpc).toHaveBeenCalledWith("reserve_claim_extraction", {
      p_limit: 20,
    });
    fakeDb({ rpc: { error: { message: "down" } } });
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_UNAVAILABLE",
    });
    expect(extractClaimsWithRepair).not.toHaveBeenCalled();
    expect(judgeClaims).not.toHaveBeenCalled();
    expect(db.insertedRows()).toHaveLength(0);
  });

  it("writes nothing and skips the judge when extraction fails", async () => {
    const db = fakeDb({ claims: [claimRow(1, { approved_at: revision })] });
    vi.mocked(extractClaimsWithRepair).mockRejectedValue(
      new ClaimExtractionError("EXTRACTION_FAILED", "Claim extraction failed"),
    );
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_EXTRACTION_FAILED",
    });
    expect(judgeClaims).not.toHaveBeenCalled();
    expect(db.insertedRows()).toHaveLength(0);
    expect(db.deletes()).toHaveLength(0);
  });

  it("approves claims the judge rates faithful", async () => {
    const db = fakeDb();
    const result = await generateClaims(source);
    expect(extractClaimsWithRepair).toHaveBeenCalledWith(
      { fields: claimSourceFields(evidenceRecord) },
      { timeoutMs: 30_000 },
    );
    expect(extractClaims).not.toHaveBeenCalled();
    expect(judgeClaims).toHaveBeenCalledTimes(1);
    expect(judgeClaims).toHaveBeenCalledWith(
      {
        fields: claimSourceFields(evidenceRecord),
        claims: [
          { statement: claim(1).statement },
          { statement: claim(2).statement },
        ],
      },
      { timeoutMs: 30_000 },
    );
    const rows = db.insertedRows();
    expect(rows).toHaveLength(2);
    for (const row of rows)
      expect(row).toMatchObject({
        user_id: "owner",
        evidence_id: evidenceId,
        approved_at: "2026-12-16T12:00:00.000Z",
        user_edited: false,
        source_hash: evidenceHash,
        source_field: "actions",
      });
    expect(rows.map((row) => row.sort_order)).toEqual([0, 1]);
    expect(result).toMatchObject({
      ok: true,
      sourceHash: evidenceHash,
      approved: 2,
      pending: 0,
      discarded: 0,
      judged: true,
    });
    if (!result.ok) throw new Error("expected ok");
    expect(result.claims.map((view) => view.approved)).toEqual([true, true]);
    expect(revalidatePath).toHaveBeenCalledWith("/dashboard");
  });

  it("discards a claim whose statement is not faithful or has no verdict", async () => {
    extracts([claim(1), claim(2), claim(3), claim(4), claim(5)]);
    vi.mocked(judgeClaims).mockResolvedValue([
      { statement: "adds_information", short: "none" },
      faithful,
      { statement: "drops_condition", short: "none" },
      { statement: "changes_meaning", short: "none" },
      { statement: "missing", short: "none" },
    ]);
    const db = fakeDb();
    const result = await generateClaims(source);
    expect(db.insertedRows().map((row) => row.statement)).toEqual([
      claim(2).statement,
    ]);
    expect(result).toMatchObject({ ok: true, approved: 1, discarded: 4 });
  });

  it("discards claims the judge returned no entry for", async () => {
    vi.mocked(judgeClaims).mockResolvedValue([faithful]);
    const db = fakeDb();
    await generateClaims(source);
    expect(db.insertedRows().map((row) => row.statement)).toEqual([
      claim(1).statement,
    ]);
  });

  it("stores no short statement unless the judge rates it faithful", async () => {
    extracts([
      claim(1, { shortStatement: "Built policy agent part one." }),
      claim(2, { shortStatement: "Built policy agent part two." }),
      claim(3, { shortStatement: "Built policy agent part three." }),
    ]);
    vi.mocked(judgeClaims).mockResolvedValue([
      { statement: "faithful", short: "faithful" },
      { statement: "faithful", short: "drops_condition" },
      { statement: "faithful", short: "missing" },
    ]);
    const db = fakeDb();
    const result = await generateClaims(source);
    expect(judgeClaims).toHaveBeenCalledWith(
      expect.objectContaining({
        claims: expect.arrayContaining([
          {
            statement: claim(1).statement,
            shortStatement: "Built policy agent part one.",
          },
        ]),
      }),
      expect.anything(),
    );
    expect(db.insertedRows().map((row) => row.short_statement)).toEqual([
      "Built policy agent part one.",
      null,
      null,
    ]);
    expect(db.insertedRows().every((row) => row.approved_at)).toBe(true);
    expect(result).toMatchObject({ ok: true, approved: 3, discarded: 0 });
  });

  it.each([
    [
      "fails",
      new ClaimJudgeError("JUDGE_FAILED", "Claim judge failed"),
      "failed",
    ],
    [
      "returns invalid output",
      new ClaimJudgeError("JUDGE_INVALID", "x"),
      "invalid",
    ],
    ["throws unexpectedly", new Error("timeout"), "failed"],
  ])(
    "stores every claim as pending when the judge %s",
    async (_name, error, judgeOutcome) => {
      extracts([claim(1, { shortStatement: "Built policy agent part one." })]);
      vi.mocked(judgeClaims).mockRejectedValue(error);
      const approvedUnedited = claimRow(1, { approved_at: revision });
      const pendingUnedited = claimRow(2);
      const db = fakeDb({
        claims: [approvedUnedited, pendingUnedited],
        stateful: true,
      });
      const result = await generateClaims(source);
      const rows = db.insertedRows();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        approved_at: null,
        user_edited: false,
        short_statement: "Built policy agent part one.",
      });
      // As in the manual path, an approved claim is not replaced by a pending one.
      expect(db.deletes()).toHaveLength(1);
      const del = db.deletes()[0]!;
      // Every unedited pending row except the new batch.
      expect(opArgs(del, "not")).toEqual([["id", "in", `(${uuid(900)})`]]);
      expect(opArgs(del, "is")).toContainEqual(["approved_at", null]);
      expect(opArgs(del, "eq")).toContainEqual(["user_edited", false]);
      expect(db.store.map((row) => row.id)).toEqual([
        approvedUnedited.id,
        uuid(900),
      ]);
      expect(result).toMatchObject({
        ok: true,
        approved: 0,
        pending: 1,
        judged: false,
      });
      const logged = spyLogger.info.mock.calls.map(([fields]) => fields);
      expect(logged).toContainEqual(
        expect.objectContaining({
          stage: "candidate_claims.generate",
          outcome: "success",
          judgeOutcome,
          approvedCount: 0,
          pendingCount: 1,
        }),
      );
    },
  );

  it("never deletes or overwrites user-edited rows on regeneration", async () => {
    const editedApproved = claimRow(1, {
      user_edited: true,
      approved_at: revision,
      statement: claim(1).statement,
    });
    const editedPending = claimRow(2, { user_edited: true });
    const uneditedApproved = claimRow(3, { approved_at: revision });
    const uneditedPending = claimRow(4);
    const db = fakeDb({
      claims: [
        editedApproved,
        editedPending,
        uneditedApproved,
        uneditedPending,
      ],
      stateful: true,
    });
    const result = await generateClaims(source);

    // The user's own wording wins over an identical generated statement.
    const rows = db.insertedRows();
    expect(rows.map((row) => row.statement)).toEqual([claim(2).statement]);
    expect(rows[0]!.sort_order).toBe(3);

    const ins = db.claimCalls().find((c) => hasOp(c, "insert"))!;
    expect(db.deletes()).toHaveLength(1);
    const del = db.deletes()[0]!;
    expect(del.seq).toBeGreaterThan(ins.seq);
    expect(opArgs(del, "eq")).toContainEqual(["user_id", "owner"]);
    expect(opArgs(del, "eq")).toContainEqual(["evidence_id", evidenceId]);
    expect(opArgs(del, "eq")).toContainEqual(["user_edited", false]);
    expect(opArgs(del, "not")).toEqual([["id", "in", `(${uuid(900)})`]]);
    expect(opArgs(del, "is")).toEqual([]);
    expect(db.claimCalls().some((c) => hasOp(c, "update"))).toBe(false);
    expect(db.store.map((row) => row.id)).toEqual([
      editedApproved.id,
      editedPending.id,
      uuid(900),
    ]);
    // One previously approved, unedited claim was replaced.
    expect(result).toMatchObject({ ok: true, replaced: 1 });

    if (!result.ok) throw new Error("expected ok");
    expect(result.claims.map((view) => view.id)).toEqual([
      editedApproved.id,
      editedPending.id,
      uuid(900),
    ]);
  });

  it("keeps existing rows when nothing faithful was produced", async () => {
    vi.mocked(judgeClaims).mockResolvedValue([
      { statement: "adds_information", short: "none" },
      { statement: "adds_information", short: "none" },
    ]);
    const existing = claimRow(1, { approved_at: revision });
    const db = fakeDb({ claims: [existing] });
    const result = await generateClaims(source);
    expect(db.insertedRows()).toHaveLength(0);
    expect(db.deletes()).toHaveLength(0);
    if (!result.ok) throw new Error("expected ok");
    expect(result.claims.map((view) => view.id)).toEqual([existing.id]);
    expect(result).toMatchObject({ approved: 0, discarded: 2 });
  });

  it("keeps existing rows when inserting the new batch fails", async () => {
    const db = fakeDb({
      claims: [claimRow(1, { approved_at: revision })],
      insertError: { message: "check violation" },
    });
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_SAVE_FAILED",
    });
    expect(db.deletes()).toHaveLength(0);
  });

  it("approves at most 12 claims per source and stores the rest as pending", async () => {
    const many = Array.from({ length: 15 }, (_, index) => claim(index + 1));
    extracts(many);
    vi.mocked(judgeClaims).mockResolvedValue(many.map(() => faithful));
    const editedApproved = claimRow(1, {
      user_edited: true,
      approved_at: revision,
    });
    const db = fakeDb({ claims: [editedApproved] });
    const result = await generateClaims(source);
    const rows = db.insertedRows();
    expect(rows).toHaveLength(15);
    // The user's approved claim uses one of the 12 approved places.
    expect(rows.map((row) => Boolean(row.approved_at))).toEqual([
      ...Array.from({ length: 11 }, () => true),
      ...Array.from({ length: 4 }, () => false),
    ]);
    expect(rows.map((row) => row.statement)).toEqual(
      many.map(({ statement }) => statement),
    );
    expect(result).toMatchObject({ ok: true, approved: 11, pending: 4 });
  });

  it("never exceeds 24 claims per source", async () => {
    const many = Array.from({ length: 6 }, (_, index) => claim(index + 1));
    extracts(many);
    vi.mocked(judgeClaims).mockResolvedValue(many.map(() => faithful));
    const edited = Array.from({ length: 20 }, (_, index) =>
      claimRow(index, { user_edited: true }),
    );
    const db = fakeDb({ claims: edited });
    await generateClaims(source);
    expect(db.insertedRows()).toHaveLength(4);

    fakeDb({
      claims: Array.from({ length: 24 }, (_, index) =>
        claimRow(index, { user_edited: true }),
      ),
    });
    vi.mocked(extractClaimsWithRepair).mockClear();
    expect(await generateClaims(source)).toMatchObject({
      ok: false,
      code: "CLAIMS_TOO_MANY",
    });
    expect(extractClaimsWithRepair).not.toHaveBeenCalled();
  });

  it("generates for the owned primary résumé", async () => {
    const db = fakeDb();
    const result = await generateClaims({
      sourceKind: "resume",
      sourceId: resumeId,
    });
    expect(result.ok).toBe(true);
    expect(extractClaimsWithRepair).toHaveBeenCalledWith(
      { fields: { resume: resumeText } },
      expect.anything(),
    );
    expect(db.insertedRows()[0]).toMatchObject({
      resume_id: resumeId,
      source_hash: claimSourceHash(resumeText),
    });
    expect(db.insertedRows()[0]).not.toHaveProperty("evidence_id");
  });

  it("logs counts and enums only, never evidence or claim text", async () => {
    extracts(
      [
        claim(1, { shortStatement: "Built policy agent part one." }),
        claim(2),
        claim(3),
      ],
      2,
    );
    vi.mocked(judgeClaims).mockResolvedValue([
      { statement: "faithful", short: "adds_information" },
      faithful,
      { statement: "changes_meaning", short: "none" },
    ]);
    fakeDb();
    await generateClaims(source);
    const complete = spyLogger.info.mock.calls
      .map(([fields]) => fields)
      .find(
        (fields) =>
          fields.event === "stage.complete" &&
          fields.stage === "candidate_claims.generate",
      );
    expect(complete).toMatchObject({
      outcome: "success",
      judgeOutcome: "success",
      extractedCount: 3,
      rejectedCount: 2,
      judgedCount: 3,
      approvedCount: 2,
      pendingCount: 0,
      discardedCount: 1,
      shortsDropped: 1,
      repairShortDropped: 1,
      repairLongStatements: 2,
      repairSpanUnlocated: 3,
    });
    expect(complete.durationMs).toEqual(expect.any(Number));
    for (const value of Object.values(complete))
      expect(["string", "number", "boolean"]).toContain(typeof value);
    const logged = JSON.stringify(
      [
        spyLogger.info,
        spyLogger.warn,
        spyLogger.error,
        spyLogger.debug,
      ].flatMap((fn) => fn.mock.calls),
    );
    for (const text of [
      SECRET_TEXT,
      "policy agent",
      "Prototype for internal reviewers",
      "review time",
    ])
      expect(logged).not.toContain(text);
  });

  it("ends with one batch when two runs for a source overlap", async () => {
    const edited = claimRow(1, { user_edited: true, approved_at: revision });
    const db = fakeDb({ claims: [edited], stateful: true });
    const batch = (from: number) =>
      Array.from({ length: 12 }, (_, index) => claim(from + index));
    let releaseFirst!: () => void;
    const firstMayFinish = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    // The first run lists the table, then waits in extraction while the
    // second run completes.
    vi.mocked(extractClaimsWithRepair)
      .mockImplementationOnce(async () => {
        await firstMayFinish;
        return { claims: batch(100), rejected: 0, repairs };
      })
      .mockImplementationOnce(async () => ({
        claims: batch(200),
        rejected: 0,
        repairs,
      }));
    vi.mocked(judgeClaims).mockResolvedValue(batch(0).map(() => faithful));

    const first = generateClaims(source);
    const second = await generateClaims(source);
    expect(second).toMatchObject({ ok: true, approved: 11 });
    releaseFirst();
    expect(await first).toMatchObject({ ok: true });

    const stored = db.store;
    expect(stored.filter((row) => row.id === edited.id)).toHaveLength(1);
    const generated = stored.filter((row) => !row.user_edited);
    // The run that finished last replaced the other run's batch.
    expect(generated.map((row) => row.statement)).toEqual(
      batch(100).map(({ statement }) => statement),
    );
    expect(stored.filter((row) => row.approved_at).length).toBeLessThanOrEqual(
      12,
    );
    expect(stored.length).toBeLessThanOrEqual(24);
  });

  it("keeps one full batch when both runs insert before either deletes", async () => {
    const edited = claimRow(1, { user_edited: true, approved_at: revision });
    let releaseFirstDelete!: () => void;
    const firstDeleteMayRun = new Promise<void>((resolve) => {
      releaseFirstDelete = resolve;
    });
    let deletes = 0;
    const db = fakeDb({
      claims: [edited],
      stateful: true,
      // The first run's delete waits until the second run has finished.
      gate: (call) =>
        hasOp(call, "delete") && deletes++ === 0
          ? firstDeleteMayRun
          : undefined,
    });
    const batch = (from: number) =>
      Array.from({ length: 12 }, (_, index) => claim(from + index));
    vi.mocked(extractClaimsWithRepair)
      .mockResolvedValueOnce({ claims: batch(100), rejected: 0, repairs })
      .mockResolvedValueOnce({ claims: batch(200), rejected: 0, repairs });
    vi.mocked(judgeClaims).mockResolvedValue(batch(0).map(() => faithful));

    const first = generateClaims(source);
    // Let the first run reach its held delete, after its insert.
    await vi.waitFor(() => expect(deletes).toBe(1));
    expect(db.store.filter((row) => !row.user_edited)).toHaveLength(12);
    expect(await generateClaims(source)).toMatchObject({ ok: true });
    releaseFirstDelete();
    expect(await first).toMatchObject({ ok: true });

    const generated = db.store.filter((row) => !row.user_edited);
    // The earlier run never removes the later run's rows.
    expect(generated.map((row) => row.statement)).toEqual(
      batch(200).map(({ statement }) => statement),
    );
    expect(db.store.filter((row) => row.id === edited.id)).toHaveLength(1);
    expect(
      db.store.filter((row) => row.approved_at).length,
    ).toBeLessThanOrEqual(12);
    const [earlier] = db.deletes();
    expect(opArgs(earlier!, "lte")).toEqual([
      ["created_at", "2026-12-16T12:00:00.000Z"],
    ]);
  });

  it("deletes nothing when the insert returned no row of this batch", async () => {
    const existing = claimRow(1, { approved_at: revision });
    const db = fakeDb({ claims: [existing], insertReturnsNothing: true });
    const result = await generateClaims(source);
    expect(result).toMatchObject({ ok: true, approved: 0, pending: 0 });
    expect(db.insertedRows()).toHaveLength(2);
    expect(db.deletes()).toHaveLength(0);
  });

  it("stores a statement repeated in one batch only once", async () => {
    extracts([claim(1), claim(1), claim(2), claim(1, { kind: "outcome" })]);
    vi.mocked(judgeClaims).mockResolvedValue([
      faithful,
      faithful,
      faithful,
      faithful,
    ]);
    const db = fakeDb();
    const result = await generateClaims(source);
    expect(db.insertedRows().map((row) => row.statement)).toEqual([
      claim(1).statement,
      claim(2).statement,
    ]);
    expect(result).toMatchObject({ ok: true, approved: 2 });
  });

  it("applies the approved limit in evidence order, not model order", async () => {
    const at = (
      n: number,
      sourceField: VerifiedClaim["sourceField"],
      start: number,
    ) => claim(n, { sourceField, sourceStart: start, sourceEnd: start + 5 });
    const ordered = [
      at(1, "outcome", 0),
      at(2, "actions", 30),
      at(3, "title", 0),
      at(4, "actions", 4),
      at(5, "skills", 0),
    ];
    extracts(ordered);
    vi.mocked(judgeClaims).mockResolvedValue(ordered.map(() => faithful));
    // Ten approved places are taken by the user's own claims.
    const db = fakeDb({
      claims: Array.from({ length: 10 }, (_, index) =>
        claimRow(index, { user_edited: true, approved_at: revision }),
      ),
    });
    await generateClaims(source);
    const rows = db.insertedRows();
    expect(rows.map((row) => row.statement)).toEqual(
      [3, 4, 2, 1, 5].map((n) => claim(n).statement),
    );
    expect(rows.map((row) => Boolean(row.approved_at))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("skips the judge and stores pending claims when too little time is left", async () => {
    vi.mocked(extractClaimsWithRepair).mockImplementation(async () => {
      // Extraction used 40 of the 50 seconds the run may take.
      vi.setSystemTime(Date.now() + 40_000);
      return { claims: [claim(1)], rejected: 0, repairs };
    });
    const db = fakeDb();
    const result = await generateClaims(source);
    expect(judgeClaims).not.toHaveBeenCalled();
    expect(db.insertedRows()).toHaveLength(1);
    expect(db.insertedRows()[0]).toMatchObject({ approved_at: null });
    expect(result).toMatchObject({
      ok: true,
      approved: 0,
      pending: 1,
      judged: false,
    });
    expect(spyLogger.info.mock.calls.map(([fields]) => fields)).toContainEqual(
      expect.objectContaining({
        stage: "candidate_claims.generate",
        judgeOutcome: "deadline",
      }),
    );
  });

  it("gives the judge only the time that is left", async () => {
    vi.mocked(extractClaimsWithRepair).mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 28_000);
      return { claims: [claim(1)], rejected: 0, repairs };
    });
    fakeDb();
    await generateClaims(source);
    expect(judgeClaims).toHaveBeenCalledWith(expect.anything(), {
      timeoutMs: 22_000,
    });
  });

  it("with the flag off, still lets a review delete a stored statement over 200 characters", async () => {
    vi.stubEnv("AUTO_CLAIMS_ENABLED", "");
    const long = `I built a policy agent prototype${" for internal reviewers".repeat(10)}.`;
    const review = (decision: Record<string, unknown>) => ({
      ...source,
      expectedHash: evidenceHash,
      decisions: [{ statement: long, kind: "action", ...decision }],
    });
    const db = fakeDb({
      claims: [claimRow(1, { statement: long, approved_at: revision })],
      stateful: true,
    });
    for (const decision of [
      { id: uuid(1), action: "approve" },
      { id: uuid(1), action: "keep" },
      // A new claim has no id, so there is nothing stored to delete.
      { action: "reject" },
      { id: uuid(1), action: "reject", statement: "x".repeat(401) },
    ])
      expect(await saveClaimReview(review(decision))).toMatchObject({
        ok: false,
        code: "CLAIMS_INVALID",
      });
    expect(db.store).toHaveLength(1);
    expect(
      await saveClaimReview(review({ id: uuid(1), action: "reject" })),
    ).toMatchObject({ ok: true, claims: [] });
    expect(db.store).toHaveLength(0);
  });

  it("lets a review keep or edit a statement up to 400 characters only with the flag on", async () => {
    const long = `I built a policy agent prototype${" for internal reviewers".repeat(10)}.`;
    expect(long.length).toBeGreaterThan(200);
    expect(long.length).toBeLessThanOrEqual(400);
    const review = {
      ...source,
      expectedHash: evidenceHash,
      decisions: [
        { id: uuid(1), statement: long, kind: "action", action: "approve" },
      ],
    };
    fakeDb({ claims: [claimRow(1, { statement: long })] });
    expect(await saveClaimReview(review)).toMatchObject({ ok: true });
    expect(
      await saveClaimReview({
        ...review,
        decisions: [{ ...review.decisions[0]!, statement: "x".repeat(401) }],
      }),
    ).toMatchObject({ ok: false, code: "CLAIMS_INVALID" });

    vi.stubEnv("AUTO_CLAIMS_ENABLED", "");
    vi.mocked(createClient).mockClear();
    expect(await saveClaimReview(review)).toMatchObject({
      ok: false,
      code: "CLAIMS_INVALID",
    });
    expect(createClient).not.toHaveBeenCalled();
  });
});
