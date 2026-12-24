import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Tables } from "@/lib/database/types";
import { claimSourceHash } from "./claims-repository";
import { evidenceReviewSource } from "./fact-review";
import {
  mapCandidateEvidenceRow,
  type CandidateEvidenceRecord,
} from "./service";
import type { UnderstandingSource } from "./understanding-status";

/** One confirmed project or the primary verified résumé, with its full text. */
export type UnderstandingSourceText = UnderstandingSource & {
  kind: "evidence" | "resume";
  id: string;
  text: string;
};

const EVIDENCE_FIELDS =
  "id,user_id,kind,title,context,actions,outcome,metrics,skills,links,confirmed_at,sort_order,created_at,updated_at,fact_review" as const;

/** The whole project as the user wrote it, in a fixed readable order. */
export function evidenceSourceText(
  evidence: Pick<
    CandidateEvidenceRecord,
    "title" | "context" | "actions" | "outcome" | "metrics" | "skills"
  >,
): string {
  return [
    ["Title", evidence.title],
    ["Context", evidence.context],
    ["What I did", evidence.actions],
    ["Outcome", evidence.outcome],
    ["Metrics", evidence.metrics.join("; ")],
    ["Skills", evidence.skills.join(", ")],
  ]
    .filter(([, value]) => value!.trim())
    .map(([label, value]) => `${label}: ${value!.trim()}`)
    .join("\n");
}

/** The hash is the one claims use, so one edit marks both as out of date. */
export function evidenceUnderstandingSource(
  record: CandidateEvidenceRecord,
): UnderstandingSourceText {
  return {
    key: `evidence:${record.id}`,
    kind: "evidence",
    id: record.id,
    title: record.title,
    hash: claimSourceHash(evidenceReviewSource(record)),
    text: evidenceSourceText(record),
  };
}

export function resumeUnderstandingSource(
  id: string,
  parsedText: string,
): UnderstandingSourceText {
  const text = parsedText.trim();
  return {
    key: `resume:${id}`,
    kind: "resume",
    id,
    title: "Résumé",
    hash: claimSourceHash(text),
    text,
  };
}

/**
 * Confirmed projects in the user's order, then the primary verified résumé.
 * Owner-scoped; RLS also restricts both reads to the caller.
 */
export async function listUnderstandingSources(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<UnderstandingSourceText[]> {
  const [evidence, resume] = await Promise.all([
    supabase
      .from("candidate_evidence")
      .select(EVIDENCE_FIELDS)
      .eq("user_id", userId)
      .not("confirmed_at", "is", null)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("user_resume_review_sources")
      .select("id,user_id,is_primary,review_source_verified,parsed_text")
      .eq("user_id", userId)
      .eq("is_primary", true)
      .eq("review_source_verified", true)
      .maybeSingle(),
  ]);
  if (evidence.error || resume.error)
    throw new Error("Could not load sources for understanding");

  const sources = ((evidence.data ?? []) as Tables<"candidate_evidence">[])
    .filter((row) => row.user_id === userId && row.confirmed_at)
    .map((row) => evidenceUnderstandingSource(mapCandidateEvidenceRow(row)))
    .filter((source) => source.text);
  const row = resume.data;
  if (
    row?.id &&
    row.user_id === userId &&
    row.is_primary === true &&
    row.review_source_verified === true &&
    row.parsed_text?.trim()
  )
    sources.push(resumeUnderstandingSource(row.id, row.parsed_text));
  return sources;
}
