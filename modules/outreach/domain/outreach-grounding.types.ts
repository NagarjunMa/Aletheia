import type { ReviewedEvidence } from "@/modules/grounding/application/reviewed-draft";
import type { LinkedinConnectionNoteLimit } from "@/lib/ai/output-constraints";
import type { EmailMode } from "@/lib/ai/email-formatter";
import type {
  CandidateIdentity,
  CandidateGroundingSource,
  EvidenceSelectionDiagnostics,
  CandidateSourceKind,
} from "@/modules/candidate-context/domain/candidate-context.types";
import type { AtomicSource } from "@/modules/grounding/domain/atomic-claim";

export type LinkedinRecoveryReason =
  "missing_context" | "no_matching_evidence" | "note_limit";

export const OUTREACH_GROUNDING_CATEGORIES = [
  "linkedin_connection",
  "cold_email",
  "linkedin_inmail",
] as const;

export type OutreachGroundingCategory =
  (typeof OUTREACH_GROUNDING_CATEGORIES)[number];

export const OUTREACH_GROUNDING_LEVELS = [
  "verified_evidence",
  "profile_grounded",
  "resume_fallback",
  "target_only",
] as const;

export type OutreachGroundingLevel = (typeof OUTREACH_GROUNDING_LEVELS)[number];

export const OUTREACH_FALLBACK_REASONS = [
  "none",
  "no_confirmed_evidence",
  "no_profile_context",
  "no_resume_context",
  "candidate_context_not_used",
  "target_injection_detected",
] as const;

export type OutreachFallbackReason = (typeof OUTREACH_FALLBACK_REASONS)[number];

export type OutreachGroundingBudget = {
  maxEvidence: number;
  maxSourceChars: number;
  maxTotalChars: number;
};

export const OUTREACH_GROUNDING_BUDGETS: Record<
  OutreachGroundingCategory,
  OutreachGroundingBudget
> = {
  linkedin_connection: {
    maxEvidence: 1,
    maxSourceChars: 1_800,
    maxTotalChars: 4_000,
  },
  linkedin_inmail: {
    maxEvidence: 1,
    maxSourceChars: 2_400,
    maxTotalChars: 6_000,
  },
  cold_email: {
    maxEvidence: 2,
    maxSourceChars: 2_400,
    maxTotalChars: 8_000,
  },
};

/** Inputs to the pure selector; every string is untrusted. */
export type OutreachGroundingInput = {
  category: OutreachGroundingCategory;
  profileMarkdown: string;
  jobDescription: string;
  conversationContext: string;
  connectionNoteLimit?: LinkedinConnectionNoteLimit;
  emailMode?: EmailMode;
};

/**
 * Content-free summary of candidate sources. It is
 * deliberately distinct from CandidateGroundingSource and contains neither
 * source IDs, user IDs, URLs, nor source content.
 */
export type OutreachGroundingMetadata = {
  groundingLevel: OutreachGroundingLevel;
  fallbackReason: OutreachFallbackReason;
  selectedSourceCount: number;
  selectedEvidenceCount: number;
  selectedSourceKinds: CandidateSourceKind[];
  injectionSafeMode: boolean;
};

export type FinalOutreachGroundingMetadata = OutreachGroundingMetadata & {
  provenanceValidated: true;
};

export type OutreachGroundingContext = {
  reviewedEvidence?: ReviewedEvidence;
  /** A clean request reached reviewed selection and had no current facts. */
  missingReviewedEvidence?: true;
  /** Internal outcome for an explicit focus request, with no text or identifiers. */
  focusSelection?: { outcome: "matched" | "no_match" | "selection_conflict" };
  /** Reviewed facts eligible to satisfy the explicit focus in a complete draft. */
  focusFactIds?: ReadonlySet<string>;
  /** Server-only roots that must be used in the result. */
  requiredEvidenceRoots?: readonly string[];
  /** Private selection status; never included in public eval metadata. */
  selectionDiagnostics?: EvidenceSelectionDiagnostics;
  /** Server-only; never return this field in the public generation response. */
  identity: CandidateIdentity;
  sources: CandidateGroundingSource[];
  /** Server-only evidence; absence fails closed at final validation. */
  atomicSources?: AtomicSource[];
  /** Server-only set of reviewed facts that individually match the prose target. */
  proseRelevantFactIds?: ReadonlySet<string>;
  /** Initial cold email can introduce the candidate without a recipient assertion. */
  domainAwareEmail?: boolean;
  /** Exact target duties, with candidate fact IDs that support that duty. */
  emailDutyFactIds?: ReadonlyMap<string, ReadonlySet<string>>;
  excludedClaims?: string[];
  /** Internal counters only; not part of public eval metadata. */
  targetDiagnostics?: {
    linkedinRecovery?: LinkedinRecoveryReason;
    examined: number;
    excluded: number;
    overlength: number;
    unsupportedWording?: number;
    unsafeWording?: number;
    contradicted?: boolean;
    budgetRejected: number;
    pageControls?: number;
    accepted: number;
    injectionReasons: string[];
  };
  metadata: OutreachGroundingMetadata;
};

export class OutreachGroundingUnavailableError extends Error {
  constructor() {
    super("Candidate context is temporarily unavailable");
    this.name = "OutreachGroundingUnavailableError";
  }
}
