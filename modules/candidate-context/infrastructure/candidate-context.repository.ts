import { observeQuery } from "@/lib/provider-attempt-timing";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger, startTimedStage, type SafeLogger } from "@/lib/logger";
import {
  attachApprovedClaims,
  mapCandidateEvidenceRow,
  mapCandidateProfileRow,
} from "@/lib/candidate-profile/service";
import { isClaimIngestionEnabled } from "@/lib/candidate-profile/claim-flags";
import {
  claimSourceHash,
  loadApprovedClaimRows,
  selectCurrentClaims,
} from "@/lib/candidate-profile/claims-repository";
import type { Database, Tables } from "@/lib/database/types";
import {
  reviewedResumeClaimEvidence,
  reviewedResumeEvidence,
} from "@/lib/candidate-profile/resume-fact-review";
import { createBearerUserClient } from "@/lib/supabase/bearer-user-client";
import type {
  CandidateContextCaller,
  CandidateGroundingData,
} from "../domain/candidate-context.types";

const PROFILE_FIELDS =
  "user_id,current_role,current_responsibilities,startup_motivation,career_goals,target_roles,target_company_stages,target_industries,github_url,linkedin_url,portfolio_url,location,work_authorization,relocation_preference,availability,excluded_claims,schema_version,created_at,updated_at" as const;

const EVIDENCE_FIELDS =
  "id,user_id,kind,title,context,actions,outcome,metrics,skills,links,confirmed_at,sort_order,created_at,updated_at,fact_review" as const;
const log = createLogger("candidate-context-repository");

export class CandidateContextRepositoryError extends Error {
  constructor() {
    super("Could not load candidate grounding context");
    this.name = "CandidateContextRepositoryError";
  }
}

export type CandidateContextRepositoryDependencies = {
  createCallerClient?: (_accessToken: string) => SupabaseClient<Database>;
  logger?: SafeLogger;
  includeResumeReviews?: boolean;
  signal?: AbortSignal;
};

/**
 * Loads private candidate data using the verified caller's JWT. RLS remains
 * the authorization boundary; explicit ownership and confirmation filters are
 * preserved as defense in depth.
 */
export async function loadCandidateGroundingData(
  caller: CandidateContextCaller,
  dependencies: CandidateContextRepositoryDependencies = {},
): Promise<CandidateGroundingData> {
  const complete = startTimedStage(
    dependencies.logger ?? log,
    "repository.candidate_context_load",
    { userId: caller.userId },
  );
  let supabase: SupabaseClient<Database>;

  try {
    supabase = (dependencies.createCallerClient ?? createBearerUserClient)(
      caller.accessToken,
    );
  } catch {
    complete("failure", { errorCode: "CANDIDATE_CONTEXT_CLIENT_FAILED" });
    throw new CandidateContextRepositoryError();
  }

  const { userId } = caller;
  const signal = dependencies.signal;
  function withSignal<T extends { abortSignal: (_signal: AbortSignal) => T }>(
    query: T,
  ): T {
    return signal ? query.abortSignal(signal) : query;
  }
  const primaryResumeQuery = dependencies.includeResumeReviews
    ? supabase
        .from("user_resume_review_sources")
        .select(
          "id,user_id,is_primary,review_source_verified,parsed_text,fact_review",
        )
    : supabase.from("user_resumes").select("parsed_text");
  const [profileResult, evidenceResult, resumeResult, legacyProfileResult] =
    await Promise.all([
      observeQuery(
        "context",
        withSignal(
          supabase
            .from("candidate_profiles")
            .select(PROFILE_FIELDS)
            .eq("user_id", userId),
        ).maybeSingle(),
        dependencies.logger ?? log,
      ),
      observeQuery(
        "evidence",
        withSignal(
          supabase
            .from("candidate_evidence")
            .select(EVIDENCE_FIELDS)
            .eq("user_id", userId)
            .not("confirmed_at", "is", null)
            .order("sort_order", { ascending: true })
            .order("created_at", { ascending: true }),
        ),
        dependencies.logger ?? log,
      ),
      observeQuery(
        "primary",
        withSignal(
          primaryResumeQuery.eq("user_id", userId).eq("is_primary", true),
        ).maybeSingle(),
        dependencies.logger ?? log,
      ),
      observeQuery(
        "legacy",
        withSignal(
          supabase.from("profiles").select("full_name").eq("id", userId),
        ).maybeSingle(),
        dependencies.logger ?? log,
      ),
    ]);

  if (
    profileResult.error ||
    evidenceResult.error ||
    resumeResult.error ||
    legacyProfileResult.error
  ) {
    complete("failure", { errorCode: "CANDIDATE_CONTEXT_QUERY_FAILED" });
    throw new CandidateContextRepositoryError();
  }

  try {
    const profile = mapCandidateProfileRow(
      profileResult.data as Tables<"candidate_profiles"> | null,
    );
    let confirmedEvidence = (
      (evidenceResult.data ?? []) as Tables<"candidate_evidence">[]
    )
      .filter((row) => row.user_id === userId && Boolean(row.confirmed_at))
      .map(mapCandidateEvidenceRow);
    // Throws on query failure; the catch below fails closed.
    const claimRows = isClaimIngestionEnabled()
      ? await loadApprovedClaimRows(supabase, userId)
      : [];
    if (claimRows.length)
      confirmedEvidence = attachApprovedClaims(confirmedEvidence, claimRows);
    const loadedResume = resumeResult.data;
    const resumeRow =
      dependencies.includeResumeReviews &&
      (!loadedResume ||
        !("user_id" in loadedResume) ||
        loadedResume.user_id !== userId ||
        !("is_primary" in loadedResume) ||
        loadedResume.is_primary !== true)
        ? null
        : loadedResume;
    const primaryResume = resumeRow?.parsed_text?.trim() ?? "";
    if (
      dependencies.includeResumeReviews &&
      resumeRow &&
      "fact_review" in resumeRow &&
      "review_source_verified" in resumeRow &&
      resumeRow.review_source_verified === true
    ) {
      const resumeId =
        "id" in resumeRow && typeof resumeRow.id === "string"
          ? resumeRow.id
          : null;
      const resumeClaims =
        claimRows.length && resumeId
          ? (selectCurrentClaims(
              claimRows,
              "resume_id",
              new Map([[resumeId, claimSourceHash(primaryResume)]]),
            ).get(resumeId) ?? [])
          : [];
      confirmedEvidence.push(
        ...(resumeClaims.length
          ? reviewedResumeClaimEvidence(resumeClaims)
          : reviewedResumeEvidence(primaryResume, resumeRow.fact_review)),
      );
    }
    const resume = primaryResume
      ? { text: primaryResume, source: "user_resumes" as const }
      : { text: "", source: "none" as const };

    const result = {
      identity: {
        fullName: legacyProfileResult.data?.full_name?.trim() ?? "",
        linkedinUrl: profile.linkedinUrl,
      },
      profile,
      confirmedEvidence,
      resume,
    };
    complete("success", {
      evidenceCount: confirmedEvidence.length,
      resumeSource: result.resume.source,
    });
    return result;
  } catch {
    complete("failure", { errorCode: "CANDIDATE_CONTEXT_MAPPING_FAILED" });
    throw new CandidateContextRepositoryError();
  }
}

export async function listConfirmedEvidence(
  caller: CandidateContextCaller,
  dependencies: CandidateContextRepositoryDependencies = {},
) {
  const supabase = (dependencies.createCallerClient ?? createBearerUserClient)(
    caller.accessToken,
  );
  const { data, error } = await supabase
    .from("candidate_evidence")
    .select("id,user_id,title,kind,confirmed_at")
    .eq("user_id", caller.userId)
    .not("confirmed_at", "is", null)
    .order("sort_order")
    .order("created_at")
    .order("id")
    .limit(50);
  if (error) throw new CandidateContextRepositoryError();

  return (data ?? [])
    .filter((row) => row.user_id === caller.userId && Boolean(row.confirmed_at))
    .map(({ id, title, kind }) => ({ id, title, kind }));
}
