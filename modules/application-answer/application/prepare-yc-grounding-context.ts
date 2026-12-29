import {
  collectReviewedEvidence,
  personalSources,
  reviewedDraftsEnabled,
  recheckReviewedEvidence,
  safeReviewedDraftInput,
  safeReviewedInputFrom,
} from "@/modules/grounding/application/reviewed-draft";
import { createLogger, startTimedStage, type SafeLogger } from "@/lib/logger";
import {
  AtomicClaimValidationError,
  claimExclusionCheck,
} from "@/modules/grounding/application/validate-atomic-claims";
import { isUnderstoodAnswersEnabled } from "@/lib/candidate-profile/understanding-flags";
import { loadUnderstoodSources } from "../infrastructure/understood-context.repository";
import { buildUnderstoodInput } from "./build-understood-input";
import type { GenerationTiming } from "@/lib/generation-timing";
import type { YcGroundingContext } from "../domain/yc-grounding.types";
import {
  loadCandidateGroundingData,
  type CandidateContextCaller,
} from "../infrastructure/candidate-context.repository";
import { buildYcGroundingContext } from "./build-yc-grounding-context";

const log = createLogger("yc-grounding-context");

type GroundingTelemetry = {
  selection: YcGroundingContext["selectionDiagnostics"];
  sourceCounts: {
    evidence: number;
    profile: number;
    resume: number;
  };
  readiness: {
    ready: boolean;
    missingFieldCount: number;
    recommendedFieldCount: number;
  };
};

type PrepareYcGroundingContextDependencies = {
  loadCandidateData?: typeof loadCandidateGroundingData;
  loadUnderstoodSources?: typeof loadUnderstoodSources;
  recordGrounding?: (_telemetry: GroundingTelemetry) => void;
  logger?: SafeLogger;
};

type PrepareYcGroundingContextInput = {
  caller: CandidateContextCaller;
  question: string;
  questions?: string[];
  jobDescription: string;
  selectedEvidenceIds?: readonly string[];
  timing?: GenerationTiming;
  logger?: SafeLogger;
};

function recordGrounding(telemetry: GroundingTelemetry): void {
  log.info(telemetry, "YC grounding context prepared");
}

/**
 * Prepares caller-owned YC grounding before any model, billing, or rate-limit
 * work. Telemetry is deliberately derived from the bounded result and never
 * contains candidate text, target text, identifiers, or credentials.
 */
export async function prepareYcGroundingContext(
  input: PrepareYcGroundingContextInput,
  dependencies: PrepareYcGroundingContextDependencies = {},
): Promise<YcGroundingContext> {
  const operationLog = input.logger ?? dependencies.logger ?? log;
  const complete = startTimedStage(operationLog, "yc.grounding_prepare", {
    userId: input.caller.userId,
  });
  let context: YcGroundingContext;
  try {
    input.timing?.enter("groundingLoad");
    const load = (signal?: AbortSignal) =>
      dependencies.loadCandidateData
        ? signal
          ? dependencies.loadCandidateData(input.caller, { signal })
          : dependencies.loadCandidateData(input.caller)
        : loadCandidateGroundingData(input.caller, {
            ...(signal ? { signal } : {}),
            logger: operationLog,
            includeResumeReviews: true,
          });
    const candidate = await load();
    input.timing?.enter("groundingBuild");
    const reviewedEvidence =
      reviewedDraftsEnabled() &&
      safeReviewedInputFrom(
        "application_questions_and_job",
        [...(input.questions ?? [input.question]), input.jobDescription].join(
          "\n",
        ),
      )
        ? collectReviewedEvidence(candidate, input.selectedEvidenceIds, {
            target: {
              primary: (input.questions ?? [input.question]).join("\n"),
              secondary: input.jobDescription,
            },
          })
        : undefined;
    // Only for a batch of questions that passed the injection scan above.
    let understood: YcGroundingContext["understood"];
    if (reviewedEvidence && input.questions && isUnderstoodAnswersEnabled()) {
      const loadSources = () =>
        (dependencies.loadUnderstoodSources ?? loadUnderstoodSources)(
          input.caller,
        );
      const selection = input.selectedEvidenceIds
        ? { selectedEvidenceIds: input.selectedEvidenceIds }
        : {};
      try {
        const built = buildUnderstoodInput({
          candidate,
          ...(await loadSources()),
          ...selection,
        });
        if (built.understood.sources.length)
          understood = {
            input: built.understood,
            recheck: async () => {
              const current = buildUnderstoodInput({
                candidate: await load(),
                ...(await loadSources()),
                ...selection,
              });
              // An edited, unconfirmed or deleted source, a changed claim or a new
              // exclusion no longer supports the answer.
              if (current.fingerprint !== built.fingerprint)
                throw new AtomicClaimValidationError("CLAIM_SUPPORT");
            },
          };
      } catch {
        // The answer then takes the path it took before this one existed.
        understood = undefined;
      }
    }
    if (reviewedEvidence) {
      const { facts, requiredRoots, excludedClaims } = reviewedEvidence;
      const evidenceCount = new Set(facts.map(({ rootId }) => rootId)).size;
      context = {
        reviewedEvidence: {
          ...reviewedEvidence,
          candidateName: candidate.identity.fullName,
          personal: personalSources(candidate),
          skills: Object.fromEntries(
            candidate.confirmedEvidence
              .filter(({ confirmed }) => confirmed)
              .map(({ id, skills }) => [
                `evidence:${id}`,
                skills.filter(
                  (skill) =>
                    safeReviewedDraftInput(skill) &&
                    !claimExclusionCheck(excludedClaims)(skill),
                ),
              ]),
          ),
          mentions: [
            {
              rootId: "profile",
              text: [
                candidate.profile.currentRole,
                candidate.profile.currentResponsibilities,
                candidate.profile.startupMotivation,
                candidate.profile.careerGoals,
              ].join("\n"),
            },
            { rootId: "resume", text: candidate.resume.text },
            // Every project, selected or not, with the claims approved from it.
            ...candidate.confirmedEvidence.map((entry) => ({
              rootId: `evidence:${entry.id}`,
              text: [
                entry.title,
                entry.context,
                entry.actions,
                entry.outcome,
                ...entry.metrics,
                ...entry.skills,
                ...(entry.approvedClaims ?? []).map(
                  ({ statement }) => statement,
                ),
              ].join("\n"),
            })),
          ],
          recheck: recheckReviewedEvidence(load),
        },
        ...(understood ? { understood } : {}),
        question: input.question,
        jobDescription: input.jobDescription,
        sources: reviewedEvidence.sources,
        atomicSources: facts,
        excludedClaims,
        requiredEvidenceRoots: requiredRoots,
        readiness: {
          ready: facts.length > 0,
          missingFields: facts.length ? [] : ["confirmed_evidence"],
          recommendedFields: [],
        },
        metadata: {
          profileFieldCount: 0,
          confirmedEvidenceCount: evidenceCount,
          resumeSource: facts.some(({ rootId }) =>
            rootId?.startsWith("evidence:resume-"),
          )
            ? candidate.resume.source
            : "none",
        },
      };
    } else
      context = buildYcGroundingContext({
        question: input.question,
        ...(input.questions ? { questions: input.questions } : {}),
        jobDescription: input.jobDescription,
        candidate,
        ...(input.selectedEvidenceIds
          ? { selectedEvidenceIds: input.selectedEvidenceIds }
          : {}),
      });
  } catch (error) {
    complete("failure", { errorCode: "YC_GROUNDING_UNAVAILABLE" });
    throw error;
  }
  const telemetry: GroundingTelemetry = {
    selection: context.selectionDiagnostics,
    sourceCounts: {
      evidence: context.sources.filter((source) => source.type === "evidence")
        .length,
      profile: context.sources.filter((source) => source.type === "profile")
        .length,
      resume: context.sources.filter((source) => source.type === "resume")
        .length,
    },
    readiness: {
      ready: context.readiness.ready,
      missingFieldCount: context.readiness.missingFields.length,
      recommendedFieldCount: context.readiness.recommendedFields.length,
    },
  };

  (dependencies.recordGrounding ?? recordGrounding)(telemetry);
  complete("success", { ready: context.readiness.ready });
  return context;
}
