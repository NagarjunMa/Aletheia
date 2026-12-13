// lib/candidate-profile/claims-repository.ts
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database/types";
import type { ApprovedClaim, ClaimKind } from "./claims";

export type ClaimRow = Pick<
  Tables<"candidate_claims">,
  | "id"
  | "short_id"
  | "evidence_id"
  | "resume_id"
  | "statement"
  | "short_statement"
  | "kind"
  | "source_hash"
  | "approved_at"
  | "sort_order"
>;

export const CLAIM_ROW_FIELDS =
  "id,short_id,evidence_id,resume_id,statement,short_statement,kind,source_hash,approved_at,sort_order" as const;

export function claimSourceHash(source: string): string {
  return createHash("sha256").update(source, "utf8").digest("hex");
}

/** Approved claims for the current source revision only, grouped by source id. */
export function selectCurrentClaims(
  rows: ClaimRow[],
  key: "evidence_id" | "resume_id",
  currentHashBySource: Map<string, string>,
): Map<string, ApprovedClaim[]> {
  const out = new Map<string, ApprovedClaim[]>();
  for (const row of [...rows].sort((a, b) => a.sort_order - b.sort_order)) {
    const sourceId = row[key];
    if (!sourceId || !row.approved_at) continue;
    if (currentHashBySource.get(sourceId) !== row.source_hash) continue;
    const claim: ApprovedClaim = {
      id: row.id,
      shortId: row.short_id,
      statement: row.statement,
      kind: row.kind as ClaimKind,
      ...(row.short_statement ? { shortStatement: row.short_statement } : {}),
    };
    out.set(sourceId, [...(out.get(sourceId) ?? []), claim]);
  }
  return out;
}

/** Owner-scoped read of approved claims; RLS also restricts to the caller. */
export async function loadApprovedClaimRows(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<ClaimRow[]> {
  const { data, error } = await supabase
    .from("candidate_claims")
    .select(CLAIM_ROW_FIELDS)
    .eq("user_id", userId)
    .not("approved_at", "is", null)
    .order("sort_order", { ascending: true });
  if (error) throw new Error("Could not load approved claims");
  return (data ?? []) as ClaimRow[];
}

export async function reserveClaimExtraction(
  supabase: SupabaseClient<Database>,
  limit: number,
): Promise<"allowed" | "exhausted" | "unavailable"> {
  const { data, error } = await supabase.rpc("reserve_claim_extraction", {
    p_limit: limit,
  });
  if (error || typeof data !== "boolean") return "unavailable";
  return data ? "allowed" : "exhausted";
}
