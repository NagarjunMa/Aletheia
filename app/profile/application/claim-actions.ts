"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createLogger, startTimedStage } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import type { Database, Tables, TablesInsert } from "@/lib/database/types";
import { extractClaims } from "@/lib/ai/claim-extraction";
import { scanForInjection } from "@/lib/ai/prompts/injection-heuristic";
import { isGroundedTextSafe } from "@/lib/ai/sanitizer";
import {
  claimExtractionDailyLimit,
  isClaimIngestionEnabled,
} from "@/lib/candidate-profile/claim-flags";
import {
  CLAIM_KINDS,
  MAX_APPROVED_CLAIMS_PER_SOURCE,
  MAX_CLAIMS_PER_SOURCE,
  MAX_CLAIM_STATEMENT,
  MAX_SHORT_STATEMENT,
  MIN_CLAIM_STATEMENT,
  claimSourceFields,
  verifyClaimDraft,
  type ClaimKind,
} from "@/lib/candidate-profile/claims";
import {
  claimSourceHash,
  reserveClaimExtraction,
} from "@/lib/candidate-profile/claims-repository";
import { evidenceReviewSource } from "@/lib/candidate-profile/fact-review";
import { mapCandidateEvidenceRow } from "@/lib/candidate-profile/service";

const log = createLogger("candidate-claims");

export type ClaimSourceKind = "evidence" | "resume";

export type ClaimActionErrorCode =
  | "CLAIMS_DISABLED"
  | "CLAIMS_INVALID"
  | "AUTH_REQUIRED"
  | "CLAIMS_SOURCE_UNAVAILABLE"
  | "CLAIMS_DAILY_LIMIT"
  | "CLAIMS_UNAVAILABLE"
  | "CLAIMS_EXTRACTION_FAILED"
  | "CLAIMS_SAVE_FAILED"
  | "CLAIMS_STALE"
  | "CLAIMS_TOO_MANY"
  | "CLAIMS_TOO_MANY_APPROVED"
  | "CLAIMS_UNSAFE_TEXT";

export type ClaimActionFailure = {
  ok: false;
  code: ClaimActionErrorCode;
  error: string;
};

/** Client-safe view of one stored claim. */
export type ClaimView = {
  id: string;
  statement: string;
  shortStatement: string | null;
  kind: ClaimKind;
  sourceField: string;
  approved: boolean;
  userEdited: boolean;
  /** Stored against an older source revision; needs re-approval. */
  stale: boolean;
  sortOrder: number;
};

/** `index` is the decision's position in the submitted array. */
export type ClaimWarning = {
  index: number;
  id?: string;
  code: "NUMBER_NOT_IN_SOURCE";
};

export type ClaimListResult =
  { ok: true; sourceHash: string; claims: ClaimView[] } | ClaimActionFailure;

export type SuggestClaimsResult =
  | {
      ok: true;
      sourceHash: string;
      claims: ClaimView[];
      suggested: number;
      rejected: number;
    }
  | ClaimActionFailure;

export type SaveClaimReviewResult =
  | {
      ok: true;
      sourceHash: string;
      claims: ClaimView[];
      warnings: ClaimWarning[];
    }
  | ClaimActionFailure;

const MESSAGES: Record<ClaimActionErrorCode, string> = {
  CLAIMS_DISABLED: "Claim review is not available.",
  CLAIMS_INVALID: "Invalid claim request.",
  AUTH_REQUIRED: "Authentication required",
  CLAIMS_SOURCE_UNAVAILABLE:
    "Could not load this source. Refresh and try again.",
  CLAIMS_DAILY_LIMIT:
    "You reached today's claim suggestion limit. You can add claims manually.",
  CLAIMS_UNAVAILABLE:
    "Claims are temporarily unavailable. Try again in a moment.",
  CLAIMS_EXTRACTION_FAILED:
    "Could not suggest claims. You can add claims manually.",
  CLAIMS_SAVE_FAILED: "Could not save claims. Try again.",
  CLAIMS_STALE:
    "The source or its claims changed. Reload claims and review again.",
  CLAIMS_TOO_MANY: `A source can hold at most ${MAX_CLAIMS_PER_SOURCE} claims. Reject some first.`,
  CLAIMS_TOO_MANY_APPROVED: `Approve at most ${MAX_APPROVED_CLAIMS_PER_SOURCE} claims per source.`,
  CLAIMS_UNSAFE_TEXT:
    "A claim contains text that cannot be used. Edit it and try again.",
};

function fail(code: ClaimActionErrorCode): ClaimActionFailure {
  return { ok: false, code, error: MESSAGES[code] };
}

const sourceShape = {
  sourceKind: z.enum(["evidence", "resume"]),
  sourceId: z.string().trim().max(36).uuid(),
};
const sourceSchema = z.object(sourceShape).strict();

const decisionSchema = z
  .object({
    id: z.string().trim().max(36).uuid().optional(),
    statement: z
      .string()
      .max(MAX_CLAIM_STATEMENT * 2)
      .trim()
      .min(MIN_CLAIM_STATEMENT)
      .max(MAX_CLAIM_STATEMENT),
    shortStatement: z
      .string()
      .max(MAX_SHORT_STATEMENT * 2)
      .trim()
      .max(MAX_SHORT_STATEMENT)
      .refine((text) => text === "" || text.length >= 8)
      .optional(),
    kind: z.enum(CLAIM_KINDS),
    action: z.enum(["approve", "reject", "keep"]),
  })
  .strict();

const reviewSchema = z
  .object({
    ...sourceShape,
    expectedHash: z
      .string()
      .trim()
      .regex(/^[0-9a-f]{64}$/u),
    decisions: z.array(decisionSchema).max(MAX_CLAIMS_PER_SOURCE),
  })
  .strict()
  .refine(({ decisions }) => {
    const ids = decisions.flatMap(({ id }) => (id ? [id] : []));
    return new Set(ids).size === ids.length;
  });

type Supabase = SupabaseClient<Database>;
type SourceColumn = "evidence_id" | "resume_id";
type OwnedSource = {
  column: SourceColumn;
  id: string;
  fields: Record<string, string>;
  hash: string;
};

const CLAIM_FIELDS =
  "id,user_id,evidence_id,resume_id,statement,short_statement,kind,source_field,source_start,source_end,source_hash,user_edited,approved_at,sort_order" as const;
type StoredClaim = Pick<
  Tables<"candidate_claims">,
  | "id"
  | "user_id"
  | "evidence_id"
  | "resume_id"
  | "statement"
  | "short_statement"
  | "kind"
  | "source_field"
  | "source_start"
  | "source_end"
  | "source_hash"
  | "user_edited"
  | "approved_at"
  | "sort_order"
>;

async function authenticate(): Promise<
  { supabase: Supabase; userId: string } | ClaimActionFailure
> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) return fail("AUTH_REQUIRED");
  return { supabase, userId: user.id };
}

/** Owner-scoped source lookup; the hash matches the generation loaders. */
async function loadOwnedSource(
  supabase: Supabase,
  userId: string,
  kind: ClaimSourceKind,
  sourceId: string,
): Promise<OwnedSource | null> {
  if (kind === "evidence") {
    const { data, error } = await supabase
      .from("candidate_evidence")
      .select("*")
      .eq("id", sourceId)
      .eq("user_id", userId)
      .maybeSingle();
    if (
      error ||
      !data ||
      data.user_id !== userId ||
      data.id !== sourceId ||
      !data.confirmed_at
    )
      return null;
    const record = mapCandidateEvidenceRow(
      data as Tables<"candidate_evidence">,
    );
    return {
      column: "evidence_id",
      id: data.id,
      fields: claimSourceFields(record),
      hash: claimSourceHash(evidenceReviewSource(record)),
    };
  }
  const { data, error } = await supabase
    .from("user_resume_review_sources")
    .select("id,user_id,is_primary,review_source_verified,parsed_text")
    .eq("user_id", userId)
    .eq("id", sourceId)
    .eq("is_primary", true)
    .eq("review_source_verified", true)
    .maybeSingle();
  if (
    error ||
    !data ||
    data.id !== sourceId ||
    data.user_id !== userId ||
    data.is_primary !== true ||
    data.review_source_verified !== true ||
    !data.parsed_text?.trim()
  )
    return null;
  return {
    column: "resume_id",
    id: sourceId,
    fields: { resume: data.parsed_text },
    hash: claimSourceHash(data.parsed_text.trim()),
  };
}

async function listClaims(
  supabase: Supabase,
  userId: string,
  source: OwnedSource,
): Promise<StoredClaim[] | null> {
  const { data, error } = await supabase
    .from("candidate_claims")
    .select(CLAIM_FIELDS)
    .eq("user_id", userId)
    .eq(source.column, source.id)
    .order("sort_order", { ascending: true });
  if (error) return null;
  return ((data ?? []) as StoredClaim[]).filter(
    (row) => row.user_id === userId && row[source.column] === source.id,
  );
}

function toView(row: StoredClaim, currentHash: string): ClaimView {
  return {
    id: row.id,
    statement: row.statement,
    shortStatement: row.short_statement,
    kind: row.kind as ClaimKind,
    sourceField: row.source_field,
    approved: Boolean(row.approved_at),
    userEdited: row.user_edited,
    stale: row.source_hash !== currentHash,
    sortOrder: row.sort_order,
  };
}

function sourceRef(source: OwnedSource) {
  return source.column === "evidence_id"
    ? { evidence_id: source.id }
    : { resume_id: source.id };
}

function isUnsafe(text: string): boolean {
  const normalized = text.normalize("NFKC");
  return (
    !isGroundedTextSafe(normalized, "general") ||
    scanForInjection(normalized).triggered
  );
}

/** Edited text may only reuse numbers from its stored span (or the whole source). */
function addsUnsupportedNumber(
  source: OwnedSource,
  row: StoredClaim | undefined,
  statement: string,
  shortStatement: string | undefined,
): boolean {
  const whole = Object.values(source.fields).join("\n");
  const field =
    row && row.source_hash === source.hash
      ? source.fields[row.source_field]
      : undefined;
  const span =
    field !== undefined && row && row.source_end > row.source_start
      ? field.slice(row.source_start, row.source_end)
      : whole;
  const result = verifyClaimDraft(
    {
      statement,
      shortStatement,
      kind: "action",
      sourceField: "manual",
      sourceSpan: span,
    },
    { manual: span },
  );
  return !result.ok && result.reason === "NUMBER_NOT_IN_SPAN";
}

type SourceInput = z.infer<typeof sourceSchema>;

async function openSource(
  input: SourceInput,
): Promise<
  | { supabase: Supabase; userId: string; source: OwnedSource }
  | ClaimActionFailure
> {
  const auth = await authenticate();
  if ("ok" in auth) return auth;
  const source = await loadOwnedSource(
    auth.supabase,
    auth.userId,
    input.sourceKind,
    input.sourceId,
  );
  if (!source) return fail("CLAIMS_SOURCE_UNAVAILABLE");
  return { ...auth, source };
}

export async function suggestClaims(
  input: unknown,
): Promise<SuggestClaimsResult> {
  if (!isClaimIngestionEnabled()) return fail("CLAIMS_DISABLED");
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success) return fail("CLAIMS_INVALID");
  let complete: ReturnType<typeof startTimedStage> | undefined;
  const failWith = (code: ClaimActionErrorCode) => {
    complete?.("failure", { errorCode: code });
    return fail(code);
  };
  try {
    const opened = await openSource(parsed.data);
    if ("ok" in opened) return opened;
    const { supabase, userId, source } = opened;
    complete = startTimedStage(log, "candidate_claims.suggest", {
      userId,
      sourceKind: parsed.data.sourceKind,
    });

    const existing = await listClaims(supabase, userId, source);
    if (!existing) return failWith("CLAIMS_UNAVAILABLE");
    // Approved and user-edited pending rows are the user's work and survive;
    // unedited pending rows are superseded by a new suggestion batch.
    const kept = existing.filter((row) => row.approved_at || row.user_edited);
    const superseded = existing.filter(
      (row) => !row.approved_at && !row.user_edited,
    );
    const capacity = MAX_CLAIMS_PER_SOURCE - kept.length;
    if (capacity <= 0) return failWith("CLAIMS_TOO_MANY");

    const quota = await reserveClaimExtraction(
      supabase,
      claimExtractionDailyLimit(),
    );
    if (quota === "exhausted") return failWith("CLAIMS_DAILY_LIMIT");
    if (quota !== "allowed") return failWith("CLAIMS_UNAVAILABLE");

    let extracted: Awaited<ReturnType<typeof extractClaims>>;
    try {
      extracted = await extractClaims({ fields: source.fields });
    } catch {
      return failWith("CLAIMS_EXTRACTION_FAILED");
    }

    const keptStatements = new Set(kept.map((row) => row.statement));
    const accepted = extracted.claims
      .filter((claim) => !keptStatements.has(claim.statement))
      .slice(0, capacity);

    let inserted: StoredClaim[] = [];
    if (accepted.length) {
      const firstSort = Math.max(-1, ...kept.map((row) => row.sort_order)) + 1;
      const rows: TablesInsert<"candidate_claims">[] = accepted.map(
        (claim, index) => ({
          user_id: userId,
          ...sourceRef(source),
          statement: claim.statement,
          short_statement: claim.shortStatement ?? null,
          kind: claim.kind,
          source_field: claim.sourceField,
          source_start: claim.sourceStart,
          source_end: claim.sourceEnd,
          source_hash: source.hash,
          user_edited: false,
          approved_at: null,
          sort_order: Math.min(99, firstSort + index),
        }),
      );
      // Insert first so a failed write loses no existing row.
      const result = await supabase
        .from("candidate_claims")
        .insert(rows)
        .select(CLAIM_FIELDS);
      if (result.error) return failWith("CLAIMS_SAVE_FAILED");
      inserted = ((result.data ?? []) as StoredClaim[]).filter(
        (row) => row.user_id === userId && row[source.column] === source.id,
      );

      if (superseded.length) {
        const removed = await supabase
          .from("candidate_claims")
          .delete()
          .eq("user_id", userId)
          .eq(source.column, source.id)
          .is("approved_at", null)
          .eq("user_edited", false)
          .in(
            "id",
            superseded.map((row) => row.id),
          );
        if (removed.error) return failWith("CLAIMS_SAVE_FAILED");
      }
    }
    // With nothing new to offer, earlier suggestions stay for review.
    const remaining = accepted.length ? kept : existing;

    complete("success", {
      suggestedCount: inserted.length,
      rejectedCount: extracted.rejected,
    });
    return {
      ok: true,
      sourceHash: source.hash,
      claims: [...remaining, ...inserted].map((row) =>
        toView(row, source.hash),
      ),
      suggested: inserted.length,
      rejected: extracted.rejected,
    };
  } catch {
    return failWith("CLAIMS_UNAVAILABLE");
  }
}

export async function loadClaims(input: unknown): Promise<ClaimListResult> {
  if (!isClaimIngestionEnabled()) return fail("CLAIMS_DISABLED");
  const parsed = sourceSchema.safeParse(input);
  if (!parsed.success) return fail("CLAIMS_INVALID");
  try {
    const opened = await openSource(parsed.data);
    if ("ok" in opened) return opened;
    const { supabase, userId, source } = opened;
    const rows = await listClaims(supabase, userId, source);
    if (!rows) return fail("CLAIMS_UNAVAILABLE");
    return {
      ok: true,
      sourceHash: source.hash,
      claims: rows.map((row) => toView(row, source.hash)),
    };
  } catch {
    return fail("CLAIMS_UNAVAILABLE");
  }
}

export async function saveClaimReview(
  input: unknown,
): Promise<SaveClaimReviewResult> {
  if (!isClaimIngestionEnabled()) return fail("CLAIMS_DISABLED");
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return fail("CLAIMS_INVALID");
  const { expectedHash, decisions } = parsed.data;
  let complete: ReturnType<typeof startTimedStage> | undefined;
  const failWith = (code: ClaimActionErrorCode) => {
    complete?.("failure", { errorCode: code });
    return fail(code);
  };
  try {
    const opened = await openSource(parsed.data);
    if ("ok" in opened) return opened;
    const { supabase, userId, source } = opened;
    complete = startTimedStage(log, "candidate_claims.review", {
      userId,
      sourceKind: parsed.data.sourceKind,
      decisionCount: decisions.length,
    });
    if (source.hash !== expectedHash) return failWith("CLAIMS_STALE");

    const existing = await listClaims(supabase, userId, source);
    if (!existing) return failWith("CLAIMS_UNAVAILABLE");
    const byId = new Map(existing.map((row) => [row.id, row]));
    if (decisions.some(({ id }) => id && !byId.has(id)))
      return failWith("CLAIMS_STALE");

    const decided = new Set(decisions.flatMap(({ id }) => (id ? [id] : [])));
    const approvedAfter =
      existing.filter((row) => row.approved_at && !decided.has(row.id)).length +
      decisions.filter(({ action }) => action === "approve").length;
    if (approvedAfter > MAX_APPROVED_CLAIMS_PER_SOURCE)
      return failWith("CLAIMS_TOO_MANY_APPROVED");
    const manual = decisions.filter(
      ({ id, action }) => !id && action !== "reject",
    );
    const rejectIds = decisions.flatMap(({ id, action }) =>
      id && action === "reject" ? [id] : [],
    );
    if (
      existing.length - rejectIds.length + manual.length >
      MAX_CLAIMS_PER_SOURCE
    )
      return failWith("CLAIMS_TOO_MANY");

    const warnings: ClaimWarning[] = [];
    const prepared = [];
    for (const [index, decision] of decisions.entries()) {
      if (decision.action === "reject") continue;
      const row = decision.id ? byId.get(decision.id) : undefined;
      const shortStatement = decision.shortStatement || undefined;
      const changed =
        !row ||
        decision.statement !== row.statement ||
        (shortStatement ?? null) !== row.short_statement;
      if (changed) {
        if (
          isUnsafe(decision.statement) ||
          (shortStatement !== undefined && isUnsafe(shortStatement))
        )
          return failWith("CLAIMS_UNSAFE_TEXT");
        if (
          addsUnsupportedNumber(source, row, decision.statement, shortStatement)
        )
          warnings.push({
            index,
            ...(decision.id ? { id: decision.id } : {}),
            code: "NUMBER_NOT_IN_SOURCE",
          });
      }
      prepared.push({ decision, row, shortStatement, changed });
    }

    const now = new Date().toISOString();
    if (rejectIds.length) {
      const removed = await supabase
        .from("candidate_claims")
        .delete()
        .eq("user_id", userId)
        .eq(source.column, source.id)
        .in("id", rejectIds);
      if (removed.error) return failWith("CLAIMS_SAVE_FAILED");
    }

    let nextSort = Math.max(-1, ...existing.map((row) => row.sort_order)) + 1;
    const inserts: TablesInsert<"candidate_claims">[] = [];
    for (const { decision, row, shortStatement, changed } of prepared) {
      const approve = decision.action === "approve";
      if (!row) {
        inserts.push({
          user_id: userId,
          ...sourceRef(source),
          statement: decision.statement,
          short_statement: shortStatement ?? null,
          kind: decision.kind,
          source_field: "manual",
          source_start: 0,
          source_end: 0,
          source_hash: source.hash,
          user_edited: true,
          approved_at: approve ? now : null,
          sort_order: Math.min(99, nextSort++),
        });
        continue;
      }
      const updated = await supabase
        .from("candidate_claims")
        .update({
          statement: decision.statement,
          short_statement: shortStatement ?? null,
          kind: decision.kind,
          user_edited: row.user_edited || changed,
          approved_at: approve ? now : null,
          ...(approve ? { source_hash: source.hash } : {}),
          // A span from an older revision may not index the current text, so
          // later edits are checked against the whole source instead.
          ...(approve && row.source_hash !== source.hash
            ? { source_field: "manual", source_start: 0, source_end: 0 }
            : {}),
        })
        .eq("id", row.id)
        .eq("user_id", userId)
        .eq(source.column, source.id)
        .select("id")
        .maybeSingle();
      if (updated.error) return failWith("CLAIMS_SAVE_FAILED");
      if (!updated.data) return failWith("CLAIMS_STALE");
    }
    if (inserts.length) {
      const result = await supabase
        .from("candidate_claims")
        .insert(inserts)
        .select("id");
      if (result.error) return failWith("CLAIMS_SAVE_FAILED");
    }

    refreshCandidateProfilePages();
    const rows = await listClaims(supabase, userId, source);
    if (!rows) return failWith("CLAIMS_UNAVAILABLE");
    complete("success", {
      approvedCount: approvedAfter,
      rejectedCount: rejectIds.length,
      manualCount: inserts.length,
      warningCount: warnings.length,
    });
    return {
      ok: true,
      sourceHash: source.hash,
      claims: rows.map((row) => toView(row, source.hash)),
      warnings,
    };
  } catch {
    return failWith("CLAIMS_SAVE_FAILED");
  }
}

function refreshCandidateProfilePages() {
  revalidatePath("/dashboard");
  revalidatePath("/profile/application");
}
