import {
  CITED_ANSWER_VERSION,
  CitedAnswerGap,
  citedAnswersApply,
  runCitedAnswers,
} from "@/modules/grounding/application/cited-answer-workflow";
import {
  runUnderstoodAnswers,
  understoodAnswersApply,
} from "@/modules/grounding/application/understood-answer-workflow";
import { UNDERSTOOD_ANSWER_VERSION } from "@/modules/grounding/application/understood-answer";
import {
  rewriteReason,
  workflowPhaseStep,
  type RewriteReason,
} from "@/lib/generation-progress";
import type { ObserveReviewedCheck } from "@/lib/generation-timing";
import { LEGACY_EXTENSION_VERSION } from "@/lib/extension-contract";
import {
  REVIEWED_WORKFLOW_VERSION,
  ReviewedContinuationDenied,
  reviewedWorkflowEnabled,
  runReviewedGeneration,
} from "@/modules/grounding/application/reviewed-generation-workflow";
import { normalizeClaimText } from "@/modules/grounding/domain/atomic-claim";
import {
  parseReviewedDrafts,
  reviewedDraftPrompt,
  ReviewedContextTooLargeError,
  ReviewedDraftGap,
  REVIEWED_DRAFT_PROMPT_VERSION,
  draftSafetyRule,
  validateReviewedDraft,
} from "@/modules/grounding/application/reviewed-draft";
import {
  countOutputUnits,
  resolveOutputConstraint,
} from "@/lib/ai/output-constraints";
import { SelectedEvidenceUnavailableError } from "@/modules/candidate-context/application/selected-evidence";
import {
  continuationDeniedResponse,
  duplicateGenerationResponse,
  evidenceSelectionUnavailableResponse,
} from "@/modules/outreach/api/extension-generate.mapper";
import {
  buildQualityMetadata,
  type GenerationQualityHooks,
} from "@/lib/ai/generation-quality";
import {
  assertYcSelectionFeasible,
  buildYcPlannedOptions,
  buildYcReviewedOptions,
  ycQuestionContext,
  YcPlanUnavailableError,
} from "./yc-rhetorical-options";
import { resolveYcPlannedTool } from "../infrastructure/yc-planned-tool";
import { rhetoricalPlansEnabled } from "@/modules/grounding/domain/rhetorical-plan";
import { GroundedOutputLimitError } from "@/modules/grounding/application/finalize-grounded-output";
import { GroundedTextSanitizationError } from "@/lib/ai/sanitizer";
import { AtomicClaimValidationError } from "@/modules/grounding/application/validate-atomic-claims";
import { ycClaimSignature } from "../domain/render-yc-answer";
import { randomUUID } from "node:crypto";
import type { GenerationTiming } from "@/lib/generation-timing";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  applicationEvidenceGapSchema,
  ycApplicationGenerationResultSchema,
  formatApplicationAnswers,
  ycApplicationReadinessFailureSchema,
  type YcApplicationRequest,
} from "@/app/api/extension/generate/schema";
import { createLogger, startTimedStage, type SafeLogger } from "@/lib/logger";
import {
  buildYcApplicationPrompt,
  YC_APPLICATION_PROMPT_VERSION,
  YC_REVIEWED_BATCH_PROMPT_VERSION,
  RHETORICAL_YC_PROMPT_VERSION,
} from "@/lib/ai/prompts/yc-application";
import {
  applicationCreditCost,
  CREDIT_BILLING_ENABLED,
  grantTrialCreditsOnce,
  insufficientCreditsMessage,
  isUnlimitedCreditUser,
  reserveGenerationCredits,
  type CreditReservation,
} from "@/lib/billing/credits";
import type { AuthenticatedExtensionUser } from "@/modules/outreach/domain/extension-generate.types";
import {
  outputWorkUnits,
  retryAfterSeconds,
  applicationAnswerContract,
  type ApplicationAnswerContract,
} from "@/modules/outreach/domain/generation-admission";
import {
  ANSWER_WRITER_MODEL,
  CLAUDE_MODEL,
  createCitedMessage,
  createUnderstoodMessage,
  createReviewedWorkflowMessage,
  getAnthropicApiErrorStatus,
  isAnthropicTimeoutError,
  isAnthropicAbortError,
} from "@/modules/outreach/infrastructure/anthropic.repository";
import {
  checkGenerationRateLimit,
  getDailyLimit,
  getSupabaseService,
  refundCreditReservation,
  recordApplicationRefundFailure,
  releaseRateLimitReservation,
  startGenerationAttempt,
  admitGenerationContinuation,
  finishGenerationAttempt,
} from "@/modules/outreach/infrastructure/extension-generate.repository";
import type { YcGroundingContext } from "../domain/yc-grounding.types";
import {
  YC_GENERATION_SETTINGS,
  createYcApplicationDraft,
  getYcApplicationToolInput,
  getApplicationBatchToolInput,
  getReviewedApplicationToolInput,
  getApplicationOutputBudget,
  type YcApplicationToolOutput,
  YcApplicationStructuredOutputError,
} from "../infrastructure/anthropic-yc.repository";
import { prepareYcGroundingContext } from "./prepare-yc-grounding-context";
import { applicationRationaleRequest } from "./build-yc-grounding-context";
import {
  sanitizeYcApplicationOutput,
  type SanitizedYcApplicationOutput,
  YcApplicationOutputSanitizationError,
} from "./sanitize-yc-application-output";
import {
  applicationFramingKind,
  assertApplicationAnswerFraming,
  validateYcApplicationOutput,
  YcApplicationOutputValidationError,
} from "./validate-yc-application-output";

type RateLimitResult = Awaited<ReturnType<typeof checkGenerationRateLimit>>;
const log = createLogger("yc-application-generation");

export type GenerateYcApplicationDependencies = {
  prepareGrounding: (_input: {
    caller: { accessToken: string; userId: string };
    question: string;
    questions?: string[];
    selectedEvidenceIds?: readonly string[];
    jobDescription: string;
    timing?: GenerationTiming;
    logger?: SafeLogger;
  }) => Promise<YcGroundingContext>;
  checkRateLimit: (
    _userId: string,
    _logger?: SafeLogger,
    _operationId?: string,
  ) => Promise<RateLimitResult>;
  getDailyLimit: () => number;
  billingEnabled: boolean;
  isUnlimitedUser: (_email: string | null | undefined) => boolean;
  grantTrialCredits: (
    _userId: string,
  ) => Promise<{ granted: boolean; balance: number }>;
  reserveCredits: (
    _userId: string,
    _cost: number,
  ) => Promise<CreditReservation>;
  releaseRateLimit: (
    _userId: string,
    _reservationId: string,
    _logger?: SafeLogger,
  ) => Promise<unknown>;
  startAttempt: typeof startGenerationAttempt;
  continueAttempt?: typeof admitGenerationContinuation;
  createReviewedMessage?: typeof createReviewedWorkflowMessage;
  createCitedMessage?: typeof createCitedMessage;
  createUnderstoodMessage?: typeof createUnderstoodMessage;
  finishAttempt: typeof finishGenerationAttempt;
  refundCredits: (
    _credit: { userId: string; reservationId: string; amount: number },
    _reason: string,
    _logger?: SafeLogger,
  ) => Promise<boolean>;
  recordRefundFailure: typeof recordApplicationRefundFailure;
  createMessage: typeof createYcApplicationDraft;
  parseMessage: (
    _message: Awaited<ReturnType<typeof createYcApplicationDraft>>,
  ) => YcApplicationToolOutput;
  sanitizeOutput: (
    _output: YcApplicationToolOutput,
  ) => Promise<SanitizedYcApplicationOutput>;
  now: () => number;
  randomUuid: () => string;
  model: string;
};

const GAP_GUIDANCE = {
  experience: {
    reason: "missing_reviewed_facts",
    message:
      "No approved claim shows this experience yet. Add it to a project.",
  },
  story: {
    reason: "missing_story",
    message:
      "This question asks for a specific story. Add what happened, what you did and the result to a project.",
  },
  motivation: {
    reason: "missing_motivation",
    message: "Add your motivation and goals to your application profile.",
  },
  opinion: {
    reason: "missing_opinion",
    message:
      "This question asks for your own opinion, so please write this one yourself.",
  },
  detail: {
    reason: "incomplete_answer",
    message: "Your claims do not have enough detail to answer this question.",
  },
} as const;

/** One reason covers every affected question; different needs fall back to the general one. */
function citedAnswerGapGuidance(
  { gaps }: CitedAnswerGap,
  specificGaps: boolean,
) {
  const [first] = gaps;
  const shared =
    first && gaps.every(({ need }) => need === first.need)
      ? first.need
      : "experience";
  const { reason, message } = GAP_GUIDANCE[shared];
  return {
    message,
    evidenceGap: {
      reason:
        specificGaps || reason === "incomplete_answer"
          ? reason
          : ("missing_reviewed_facts" as const),
      questionNumbers: gaps.map(({ questionNumber }) => questionNumber),
    },
  };
}

type CitedDraft = Awaited<ReturnType<typeof runCitedAnswers>>["drafts"][number];

/** Every answer of an understood request was withheld, so nothing useful can be sent. */
class UnderstoodAnswersWithheld extends Error {
  readonly questionCount: number;
  constructor(questionCount: number) {
    super("UNDERSTOOD_ANSWERS_WITHHELD");
    this.name = "UnderstoodAnswersWithheld";
    this.questionCount = questionCount;
  }
}

/**
 * Safety checks for an understood answer; a failure withholds that answer only. The error
 * carries the fixed name of the rule that fired.
 */
function assertUnderstoodAnswerSafe(body: string) {
  const rule = draftSafetyRule(body);
  if (rule) throw Object.assign(new Error("unsafe output"), { detail: rule });
}

/**
 * The kind of letter form in an answer (a greeting, a sign-off, an invitation to talk), or
 * undefined. Some questions ask for exactly that ("Start a conversation with the team"), so an
 * understood answer is kept and flagged, never withheld.
 */
const readsAsMessage = applicationFramingKind;

const defaultDependencies: GenerateYcApplicationDependencies = {
  prepareGrounding: prepareYcGroundingContext,
  checkRateLimit: checkGenerationRateLimit,
  getDailyLimit,
  billingEnabled: CREDIT_BILLING_ENABLED,
  isUnlimitedUser: isUnlimitedCreditUser,
  grantTrialCredits: (userId) =>
    grantTrialCreditsOnce(getSupabaseService(), userId),
  reserveCredits: (userId, cost) =>
    reserveGenerationCredits(
      getSupabaseService(),
      userId,
      "yc_application",
      cost,
    ),
  releaseRateLimit: releaseRateLimitReservation,
  startAttempt: startGenerationAttempt,
  finishAttempt: finishGenerationAttempt,
  refundCredits: refundCreditReservation,
  recordRefundFailure: recordApplicationRefundFailure,
  createMessage: createYcApplicationDraft,
  parseMessage: getYcApplicationToolInput,
  sanitizeOutput: sanitizeYcApplicationOutput,
  now: Date.now,
  randomUuid: randomUUID,
  model: CLAUDE_MODEL,
};

function rateLimitHeaders(
  rate: RateLimitResult,
  dependencies: GenerateYcApplicationDependencies,
) {
  return {
    "X-RateLimit-Limit": String(dependencies.getDailyLimit()),
    "X-RateLimit-Remaining": String(rate.remainingRequests),
    "X-RateLimit-Reset": String(rate.resetTime),
  };
}

function profileUrl(baseUrl: string, reviewEvidence: boolean): string {
  return new URL(
    reviewEvidence ? "/dashboard#evidence" : "/profile/application",
    `${baseUrl.replace(/\/$/u, "")}/`,
  ).toString();
}

async function releaseReservations(input: {
  dependencies: GenerateYcApplicationDependencies;
  caller: AuthenticatedExtensionUser;
  reservedCredit:
    | {
        userId: string;
        reservationId: string;
        amount: number;
      }
    | undefined;
  rateReservationId: string | undefined;
  reason: string;
  logger: SafeLogger;
}) {
  const [credit, quota] = await Promise.allSettled([
    input.reservedCredit
      ? input.dependencies.refundCredits(
          input.reservedCredit,
          input.reason,
          input.logger,
        )
      : Promise.resolve(true),
    input.rateReservationId
      ? input.dependencies.releaseRateLimit(
          input.caller.userId,
          input.rateReservationId,
          input.logger,
        )
      : Promise.resolve(true),
  ]);
  const refunded = credit.status === "fulfilled" && credit.value === true;
  if (input.reservedCredit && !refunded) {
    try {
      await input.dependencies.recordRefundFailure(
        input.reservedCredit,
        input.reason,
        input.logger,
      );
    } catch {
      input.logger.error(
        {
          errorCode: "REFUND_RECONCILIATION_RECORD_FAILED",
          reservationId: input.reservedCredit.reservationId,
        },
        "Refund remains pending",
      );
    }
  }
  const quotaReleased = quota.status === "fulfilled" && quota.value === true;
  if (!quotaReleased)
    input.logger.error(
      { errorCode: "RATE_LIMIT_RELEASE_FAILED", userId: input.caller.userId },
      "Daily slot release needs review; do not retry blindly",
    );
  return {
    billing: !input.reservedCredit
      ? "none"
      : refunded
        ? "refunded"
        : "refund_pending",
    ...(input.reservedCredit && !refunded
      ? {
          message:
            "Generation failed. Credit restoration pending manual review.",
          refundReference: input.reservedCredit.reservationId,
        }
      : {}),
    ...(input.rateReservationId
      ? { quotaRestoration: quotaReleased ? "released" : "pending_review" }
      : {}),
  };
}

export async function generateYcApplication(
  input: {
    caller: AuthenticatedExtensionUser;
    request: YcApplicationRequest;
    signal?: AbortSignal;
    operationId?: string;
    corsHeaders: Record<string, string>;
    applicationBaseUrl: string;
    /** What the calling extension can display; older ones by default. */
    answerContract?: ApplicationAnswerContract;
    rhetoricalPlans?: boolean;
    qualityHooks?: GenerationQualityHooks;
    onCreditReserved?: (_id: string) => void;
    onCreditReservationPending?: (_pending: boolean) => void;
    logger?: SafeLogger;
    timing?: GenerationTiming;
  },
  dependencies: GenerateYcApplicationDependencies = defaultDependencies,
) {
  const workflowDeadline = performance.now() + 100_000;
  const rhetoricalPlans = input.rhetoricalPlans ?? rhetoricalPlansEnabled();
  const generationId =
    input.qualityHooks?.generationId ?? dependencies.randomUuid();
  const operationLog = input.logger ?? log;
  const timing = input.timing;
  const meteredTestUserId =
    process.env.YC_APPLICATION_CREDIT_BILLING_TEST_USER_ID?.trim();
  const billingEnabled =
    dependencies.billingEnabled ||
    (Boolean(meteredTestUserId) && input.caller.userId === meteredTestUserId);
  const isBatch = "questions" in input.request;
  const answerContract =
    input.answerContract ?? applicationAnswerContract(LEGACY_EXTENSION_VERSION);
  const questions =
    "questions" in input.request
      ? input.request.questions
      : [input.request.question];
  timing?.config({
    ...YC_GENERATION_SETTINGS,
    maxOutputUnits: getApplicationOutputBudget(
      isBatch ? questions.length : undefined,
    ),
    ...(!billingEnabled ? { billingMode: "disabled" } : {}),
  });
  timing?.metrics({
    itemCount: questions.length,
    targetChars: questions.reduce((sum, question) => sum + question.length, 0),
    contextChars: input.request.jd.length,
  });
  const firstQuestion = questions[0];
  if (firstQuestion === undefined)
    throw new Error("Validated question required");
  let rateReservationId: string | undefined;
  let activeAttemptId: string | undefined;
  let reservedCredit:
    { userId: string; reservationId: string; amount: number } | undefined;
  let modelRequested = false;
  let missingReviewedQuestionNumbers: number[] = [];
  let validationStage:
    | "tool_parse"
    | "batch_contract"
    | "sanitize"
    | "grounding"
    | "response"
    | undefined;
  let validationItem: number | undefined;

  try {
    timing?.enter("groundingLoad");
    const completeGrounding = startTimedStage(
      operationLog,
      "yc.grounding_load",
      { userId: input.caller.userId },
    );
    let context: YcGroundingContext;
    try {
      context = await dependencies.prepareGrounding({
        caller: {
          userId: input.caller.userId,
          accessToken: input.caller.accessToken,
        },
        question: firstQuestion,
        ...(isBatch ? { questions } : {}),
        ...(input.request.selectedEvidenceIds
          ? { selectedEvidenceIds: input.request.selectedEvidenceIds }
          : {}),
        jobDescription: input.request.jd,
        ...(timing ? { timing } : {}),
        logger: operationLog,
      });
    } catch (error) {
      completeGrounding("failure", {
        errorCode:
          error instanceof SelectedEvidenceUnavailableError
            ? "EVIDENCE_SELECTION_UNAVAILABLE"
            : "YC_GROUNDING_UNAVAILABLE",
      });
      throw error;
    }
    completeGrounding("success", { ready: context.readiness.ready });
    const reviewedEvidence = context.reviewedEvidence;
    const report = input.qualityHooks?.onProgress;
    const observeCheck: ObserveReviewedCheck | undefined =
      reviewedEvidence && timing
        ? (check, detail) => {
            if (check === "approval_refresh") report?.({ step: "confirm" });
            timing.reviewedCheck(check, detail);
          }
        : undefined;
    /** Live progress: each model call of an answer workflow, reported as it starts. */
    let rewriteCause: RewriteReason = "format";
    const workflowProgress = {
      observeStep: (phase: string) => {
        const step = workflowPhaseStep(phase);
        if (step === "rewrite") report?.({ step, reason: rewriteCause });
        else if (step) report?.({ step });
      },
      observeRewrite: (codes: readonly string[]) => {
        rewriteCause = rewriteReason(codes);
      },
    };
    const reviewedWorkflowRoute = reviewedWorkflowEnabled();
    const naturalReviewed = reviewedEvidence && reviewedWorkflowRoute;
    // The user's whole confirmed career, judged by meaning. Needs an extension that shows checks.
    const understood =
      isBatch &&
      reviewedEvidence &&
      context.understood &&
      understoodAnswersApply({
        hasSources: context.understood.input.sources.length > 0,
        answerChecks: answerContract.answerChecks,
        questions,
        words: answerContract.words,
      })
        ? context.understood
        : undefined;
    const citedAnswers =
      !understood &&
      isBatch &&
      reviewedEvidence &&
      citedAnswersApply(reviewedEvidence, {
        questions,
        words: answerContract.words,
      });
    if (reviewedEvidence)
      timing?.config({
        claimSelection: understood
          ? "understood_answer"
          : citedAnswers
            ? "cited_answer"
            : naturalReviewed
              ? "reviewed_workflow"
              : "reviewed_draft",
      });
    timing?.metrics({
      sourceChars: context.sources.reduce(
        (sum, source) => sum + source.content.length,
        0,
      ),
      sourceCount: context.sources.length,
    });

    // An understood answer is written from confirmed text, so approved facts are not required.
    if (isBatch && !understood) {
      missingReviewedQuestionNumbers =
        reviewedEvidence && !context.readiness.ready
          ? questions.map((_, index) => index + 1)
          : (context.questions?.flatMap((question, index) =>
              question.reviewedFactIds?.length === 0 &&
              (!input.request.selectedEvidenceIds ||
                applicationRationaleRequest(questions[index]!))
                ? [index + 1]
                : [],
            ) ?? []);
    }
    const missingRationaleNumbers = missingReviewedQuestionNumbers.filter(
      (number) => applicationRationaleRequest(questions[number - 1]!),
    );
    const missingRationale = missingRationaleNumbers.length > 0;
    const missingEvidenceGap = {
      reason: missingRationale ? "missing_rationale" : "missing_reviewed_facts",
      questionNumbers: missingRationale
        ? missingRationaleNumbers
        : missingReviewedQuestionNumbers,
    };

    if (!context.readiness.ready && !understood) {
      const response = ycApplicationReadinessFailureSchema.parse({
        success: false,
        error: "Candidate profile incomplete",
        code: "GROUNDING_PROFILE_INCOMPLETE",
        message: missingRationale
          ? "Add and review the reason for your decision before generating these answers."
          : "Add the missing candidate information before generating this answer.",
        missingFields: context.readiness.missingFields,
        recommendedFields: context.readiness.recommendedFields,
        applicationProfileUrl: profileUrl(
          input.applicationBaseUrl,
          missingReviewedQuestionNumbers.length > 0,
        ),
        evidenceGap:
          applicationEvidenceGapSchema.safeParse(missingEvidenceGap).data,
        billing: "none",
      });
      return NextResponse.json(response, {
        status: 422,
        headers: input.corsHeaders,
      });
    }

    input.qualityHooks?.onPrepared?.(context.atomicSources ?? []);
    const plannedOptions =
      rhetoricalPlans && !reviewedEvidence
        ? buildYcPlannedOptions(context)
        : undefined;
    const feasible =
      rhetoricalPlans || reviewedEvidence
        ? undefined
        : assertYcSelectionFeasible(context);
    const reviewedOptions =
      isBatch &&
      feasible &&
      context.questions?.length === questions.length &&
      context.questions.every((q) => q.reviewedFactIds !== undefined)
        ? buildYcReviewedOptions(context.questions, feasible)
        : undefined;
    if (reviewedOptions) timing?.config({ claimSelection: "reviewed_batch" });
    timing?.enter("rateLimit");
    const completeRateLimit = startTimedStage(
      operationLog,
      "yc.rate_limit_reserve",
      { userId: input.caller.userId },
    );
    let rate: RateLimitResult;
    try {
      rate =
        reviewedWorkflowRoute && input.operationId
          ? await dependencies.checkRateLimit(
              input.caller.userId,
              operationLog,
              input.operationId,
            )
          : await dependencies.checkRateLimit(input.caller.userId);
    } catch (error) {
      completeRateLimit("failure", { errorCode: "RATE_LIMIT_RPC_FAILED" });
      throw error;
    }
    if (rate.duplicate) {
      completeRateLimit("failure", {
        errorCode: "DUPLICATE_GENERATION_REQUEST",
        status: 409,
      });
      return duplicateGenerationResponse(input.corsHeaders);
    }
    if (rate.unavailable) {
      completeRateLimit("failure", {
        errorCode: "QUOTA_SERVICE_UNAVAILABLE",
        status: 503,
      });
      return NextResponse.json(
        {
          success: false,
          error: "Generation is temporarily unavailable",
          code: "QUOTA_SERVICE_UNAVAILABLE",
          billing: "none",
        },
        { status: 503, headers: input.corsHeaders },
      );
    }
    if (!rate.allowed) {
      completeRateLimit("failure", {
        errorCode: "DAILY_LIMIT_REACHED",
        status: 429,
      });
      return NextResponse.json(
        {
          success: false,
          error: "Daily limit reached",
          code: "DAILY_LIMIT_REACHED",
          message: "You have reached today's generation limit.",
          resetTime: rate.resetTime,
          billing: "none",
        },
        {
          status: 429,
          headers: {
            ...input.corsHeaders,
            ...rateLimitHeaders(rate, dependencies),
            "Retry-After": String(retryAfterSeconds(rate.resetTime)),
          },
        },
      );
    }
    completeRateLimit("success", { remainingRequests: rate.remainingRequests });
    if (!rate.reservationId) {
      return NextResponse.json(
        {
          success: false,
          error: "Generation is temporarily unavailable",
          code: "QUOTA_SERVICE_UNAVAILABLE",
          billing: "none",
        },
        { status: 503, headers: input.corsHeaders },
      );
    }
    rateReservationId = rate.reservationId;

    let billingMode: "credits" | "unlimited_developer" = "unlimited_developer";
    let creditCost = 0;
    let creditsRemaining: number | null = null;

    if (billingEnabled && !dependencies.isUnlimitedUser(input.caller.email)) {
      timing?.config({ billingMode: "metered" });
      timing?.enter("billing");
      await dependencies.grantTrialCredits(input.caller.userId);
      // Priced before the debit is marked pending, so a pricing error is never
      // mistaken for an uncertain debit.
      const price = applicationCreditCost(
        questions.length,
        answerContract.perQuestionCredits,
      );
      input.onCreditReservationPending?.(true);
      const reservation = await dependencies.reserveCredits(
        input.caller.userId,
        price,
      );
      input.onCreditReservationPending?.(false);
      creditCost = reservation.cost;
      creditsRemaining = reservation.balanceAfter;
      billingMode = "credits";

      if (!reservation.allowed || !reservation.reservationId) {
        timing?.enter("refund");
        const compensation = await releaseReservations({
          dependencies,
          caller: input.caller,
          reservedCredit: undefined,
          rateReservationId,
          reason: "insufficient_credits",
          logger: operationLog,
        });
        rateReservationId = undefined;
        return NextResponse.json(
          {
            success: false,
            error: "Insufficient credits",
            code: "INSUFFICIENT_CREDITS",
            message: insufficientCreditsMessage(
              reservation.cost,
              reservation.balanceAfter,
              answerContract.perQuestionCredits
                ? { questions: questions.length }
                : undefined,
            ),
            billingMode,
            creditCost,
            creditsRemaining,
            ...compensation,
          },
          {
            status: 402,
            headers: {
              ...input.corsHeaders,
              ...rateLimitHeaders(rate, dependencies),
            },
          },
        );
      }

      input.onCreditReserved?.(reservation.reservationId);
      reservedCredit = {
        userId: input.caller.userId,
        reservationId: reservation.reservationId,
        amount: reservation.cost,
      };
    }

    if (billingEnabled && billingMode === "unlimited_developer")
      timing?.config({ billingMode: "unlimited" });
    timing?.enter("inputBuild");
    const applicationConstraint = resolveOutputConstraint({
      category: "yc_application",
    });
    const prompt = understood
      ? // The understood workflow builds its own prompts from the confirmed sources.
        {
          systemPrompt: "",
          userPrompt: "",
          injectionScan: { triggered: false },
        }
      : reviewedEvidence
        ? {
            ...reviewedDraftPrompt({
              naturalWording: Boolean(naturalReviewed),
              category: "yc_application",
              jobDescription: input.request.jd,
              questions: questions.map((question, index) => ({
                id: `q${index + 1}`,
                question,
              })),
              facts: reviewedEvidence.facts,
              requiredRoots: reviewedEvidence.requiredRoots,
              minimum: applicationConstraint.minimum,
              maximum: applicationConstraint.maximum,
            }),
            injectionScan: { triggered: false },
          }
        : buildYcApplicationPrompt(context, rhetoricalPlans, reviewedOptions);
    timing?.metrics({
      inputChars: prompt.systemPrompt.length + prompt.userPrompt.length,
    });
    const admission = await dependencies.startAttempt(
      input.caller.userId,
      rateReservationId,
      outputWorkUnits(
        getApplicationOutputBudget(isBatch ? questions.length : undefined),
      ),
      operationLog,
    );
    if (!admission.allowed) {
      timing?.enter("refund");
      const compensation = await releaseReservations({
        dependencies,
        caller: input.caller,
        reservedCredit,
        rateReservationId,
        reason: "admission_denied",
        logger: operationLog,
      });
      rateReservationId = undefined;
      reservedCredit = undefined;
      if (admission.unavailable)
        return NextResponse.json(
          {
            success: false,
            error: "Generation is temporarily unavailable",
            code: "QUOTA_SERVICE_UNAVAILABLE",
            ...compensation,
          },
          { status: 503, headers: input.corsHeaders },
        );
      return NextResponse.json(
        {
          success: false,
          error: "Generation limit reached",
          code: admission.code,
          message:
            admission.code === "GENERATION_IN_PROGRESS"
              ? "Another draft is in progress. Wait for it to finish before trying again."
              : admission.code === "SHORT_WINDOW_LIMIT_REACHED"
                ? "Too many recent generation attempts. Try again after the retry interval."
                : "Your rolling generation work budget is used. Try again after the reset.",
          resetTime: admission.retryTime,
          ...compensation,
        },
        {
          status: 429,
          headers: {
            ...input.corsHeaders,
            "Retry-After": String(retryAfterSeconds(admission.retryTime)),
          },
        },
      );
    }
    activeAttemptId = admission.attemptId;
    timing?.enter("model");
    const startedAt = dependencies.now();
    modelRequested = true;
    const admitContinuation: Parameters<
      typeof runReviewedGeneration
    >[0]["admit"] = (step, units, signal) =>
      (dependencies.continueAttempt ?? admitGenerationContinuation)(
        input.caller.userId,
        admission.attemptId,
        step,
        units,
        operationLog,
        signal,
      );
    const understoodResult = understood
      ? await runUnderstoodAnswers({
          questions: questions.map((question, index) => ({
            id: `q${index + 1}`,
            question,
          })),
          jobDescription: input.request.jd,
          understood: understood.input,
          words: answerContract.words,
          writerTokens: getApplicationOutputBudget(questions.length),
          today: new Date(dependencies.now()).toISOString().slice(0, 10),
          deadline: workflowDeadline,
          ...(input.signal ? { requestSignal: input.signal } : {}),
          logger: operationLog,
          ...(observeCheck ? { observeCheck } : {}),
          ...workflowProgress,
          assertFraming: assertUnderstoodAnswerSafe,
          readsAsMessage,
          recheck: understood.recheck,
          admit: admitContinuation,
          provider:
            dependencies.createUnderstoodMessage ?? createUnderstoodMessage,
        })
      : undefined;
    if (understoodResult?.drafts.every(({ withheld }) => withheld))
      throw new UnderstoodAnswersWithheld(questions.length);
    /** Checks and the withheld mark of each understood answer, by question id. */
    const understoodDrafts = new Map(
      understoodResult?.drafts.map((draft) => [draft.id, draft]),
    );
    const workflow = understoodResult
      ? {
          ...understoodResult,
          // The same shape as the other workflows; these answers carry no claim ledger.
          drafts: understoodResult.drafts.map(({ id, body }) => ({
            id,
            body,
            subject: undefined,
            usedSources: [] as CitedDraft["usedSources"],
            fingerprintPatternCount: 0,
            claims: [] as CitedDraft["claims"],
          })),
        }
      : citedAnswers
        ? await runCitedAnswers({
            questions: questions.map((question, index) => ({
              id: `q${index + 1}`,
              question,
            })),
            jobDescription: input.request.jd,
            evidence: reviewedEvidence,
            words: answerContract.words,
            writerTokens: getApplicationOutputBudget(questions.length),
            deadline: workflowDeadline,
            ...(input.signal ? { requestSignal: input.signal } : {}),
            logger: operationLog,
            ...(observeCheck ? { observeCheck } : {}),
            ...workflowProgress,
            assertFraming: assertApplicationAnswerFraming,
            admit: admitContinuation,
            provider: dependencies.createCitedMessage ?? createCitedMessage,
          })
        : naturalReviewed
          ? await runReviewedGeneration({
              category: "yc_application",
              questions: questions.map((question, index) => ({
                id: `q${index + 1}`,
                question,
              })),
              opportunity: input.request.jd,
              evidence: reviewedEvidence,
              userPrompt: prompt.userPrompt,
              writerTokens: getApplicationOutputBudget(
                isBatch ? questions.length : undefined,
              ),
              deadline: workflowDeadline,
              ...(input.signal ? { requestSignal: input.signal } : {}),
              logger: operationLog,
              ...(observeCheck ? { observeCheck } : {}),
              ...workflowProgress,
              assertFraming: assertApplicationAnswerFraming,
              admit: admitContinuation,
              provider:
                dependencies.createReviewedMessage ??
                createReviewedWorkflowMessage,
            })
          : undefined;
    if (!workflow) report?.({ step: "write" });
    const message =
      workflow?.message ??
      (await dependencies.createMessage({
        systemPrompt: prompt.systemPrompt,
        userPrompt: prompt.userPrompt,
        ...(isBatch ? { questionCount: questions.length } : {}),
        ...(reviewedOptions ? { reviewedOptions } : {}),
        ...(reviewedEvidence ? { reviewedDraft: true } : {}),
        ...(plannedOptions ? { plannedOptions } : {}),
        logger: operationLog,
      }));
    const processingTime =
      workflow?.processingTime ?? dependencies.now() - startedAt;
    timing?.enter("postProcessing");
    observeCheck?.("provider_response");
    timing?.metrics({
      inputUnits: message.usage.input_tokens,
      outputUnits: message.usage.output_tokens,
    });
    timing?.config({ stopReason: message.stop_reason ?? "unknown" });
    const cacheUsage = message.usage as typeof message.usage & {
      cache_read_input_tokens?: number;
      cache_creation_input_tokens?: number;
    };
    timing?.metrics({
      ...(cacheUsage.cache_read_input_tokens !== undefined
        ? { cacheReadUnits: cacheUsage.cache_read_input_tokens }
        : {}),
      ...(cacheUsage.cache_creation_input_tokens !== undefined
        ? { cacheWriteUnits: cacheUsage.cache_creation_input_tokens }
        : {}),
    });
    validationStage = "tool_parse";
    if (message.stop_reason === "max_tokens") {
      observeCheck?.("tool_envelope");
      throw new YcApplicationStructuredOutputError("YC_TOOL_TRUNCATED");
    }
    let plannedAnswers;
    if (plannedOptions) {
      try {
        plannedAnswers = resolveYcPlannedTool(message, plannedOptions, isBatch);
      } catch {
        throw new YcApplicationStructuredOutputError("YC_TOOL_SCHEMA");
      }
    }
    const draftedAnswers = workflow
      ? workflow.drafts.map((draft) => ({
          usedSources: draft.usedSources,
          questionId: draft.id,
          body: draft.body,
          ...("statedGap" in draft && draft.statedGap
            ? { statedGap: draft.statedGap }
            : {}),
          claims: draft.claims.map((claim) => ({
            ...claim,
            sourceIds: [claim.source_id],
          })),
          fingerprintPatternCount: draft.fingerprintPatternCount,
        }))
      : reviewedEvidence
        ? parseReviewedDrafts(message, questions.length, observeCheck).map(
            (item) => {
              observeCheck?.("application_framing");
              assertApplicationAnswerFraming(item.body.trim());
              const draft = validateReviewedDraft({
                item,
                facts: reviewedEvidence.facts,
                excludedClaims: reviewedEvidence.excludedClaims,
                requiredRoots: reviewedEvidence.requiredRoots,
                projectTitles: reviewedEvidence.projectTitles,
                constraint: applicationConstraint,
                ...(observeCheck ? { observeCheck } : {}),
              });
              return {
                usedSources: draft.usedSources,
                questionId: item.id,
                body: draft.body,
                claims: draft.claims.map((claim) => ({
                  ...claim,
                  sourceIds: [claim.source_id],
                })),
                fingerprintPatternCount: draft.fingerprintPatternCount,
              };
            },
          )
        : undefined;
    if (!workflow && draftedAnswers && reviewedEvidence) {
      validationStage = "grounding";
      observeCheck?.("approval_refresh");
      const usedSources = new Map(
        draftedAnswers.flatMap(({ usedSources }) =>
          usedSources.map((source) => [source.id, source] as const),
        ),
      );
      await reviewedEvidence.recheck([...usedSources.values()]);
    }
    const parsedAnswers =
      draftedAnswers ??
      plannedAnswers ??
      (reviewedOptions
        ? getReviewedApplicationToolInput(message, reviewedOptions)
        : isBatch
          ? getApplicationBatchToolInput(message)
          : [{ questionId: "q1", ...dependencies.parseMessage(message) }]);
    validationStage = "batch_contract";
    observeCheck?.("batch_contract");
    const byId = new Map(
      parsedAnswers.map((answer) => [answer.questionId, answer]),
    );
    if (
      parsedAnswers.length !== questions.length ||
      byId.size !== questions.length ||
      questions.some((_, index) => !byId.has(`q${index + 1}`))
    ) {
      throw new YcApplicationStructuredOutputError("YC_BATCH_IDS");
    }
    timing?.metrics({
      claimCount: parsedAnswers.reduce(
        (sum, answer) => sum + answer.claims.length,
        0,
      ),
      ledgerChars: parsedAnswers.reduce(
        (sum, answer) =>
          sum + answer.claims.reduce((n, claim) => n + claim.text.length, 0),
        0,
      ),
    });
    const validatedAnswers = [];
    const questionByAnswer = new Map<string, number>();
    const normalizedQuestions = questions.map(normalizeClaimText);
    const checkDistinct = (
      claims: Parameters<typeof ycClaimSignature>[0] | undefined,
      group: number | undefined,
      body?: string,
    ) => {
      if (group === undefined) return;
      const signatures = claims ? [ycClaimSignature(claims)] : [];
      if (body)
        signatures.push(
          `body:${normalizeClaimText(body).replace(/\s+/gu, " ")}`,
        );
      for (const signature of signatures) {
        const previousQuestion = questionByAnswer.get(signature);
        if (previousQuestion !== undefined && previousQuestion !== group)
          throw new YcApplicationOutputValidationError(
            "Different questions reuse the same reviewed claims",
            "YC_REPEATED_ANSWER",
          );
        questionByAnswer.set(signature, group);
      }
    };
    for (const [index, question] of questions.entries()) {
      const questionId = `q${index + 1}`;
      const parsed = byId.get(questionId)!;
      validationItem = index + 1;
      const draft = draftedAnswers?.[index];
      if (draft) {
        validationStage = "grounding";
        observeCheck?.("answer_distinctness");
        checkDistinct(
          // Two cited answers may share a source, such as the user's motivation.
          citedAnswers || understood
            ? undefined
            : workflow
              ? draft.usedSources.map(({ content }) => ({
                  supporting_excerpt: content,
                }))
              : draft.claims,
          normalizedQuestions.indexOf(normalizedQuestions[index]!) + 1,
          // Two questions about one missing skill share the same honest sentence.
          // Two withheld answers carry the same notice.
          understood
            ? understoodDrafts.get(questionId)?.withheld
              ? undefined
              : draft.body
            : workflow && (!citedAnswers || draft.usedSources.length)
              ? draft.body
              : undefined,
        );
        validatedAnswers.push({
          questionId,
          question,
          body: draft.body,
          ...(answerContract.specificGaps &&
          "statedGap" in draft &&
          typeof draft.statedGap === "string"
            ? { statedGap: draft.statedGap }
            : {}),
          ...(understoodDrafts.get(questionId)?.checks.length
            ? { checks: understoodDrafts.get(questionId)!.checks }
            : {}),
          wordCount: countOutputUnits(draft.body, "words"),
          characterCount: draft.body.length,
          claims: draft.claims.map((claim) => ({
            text: claim.text,
            sourceIds: [claim.source_id],
          })),
          selectedClaims: draft.claims,
          fingerprintPatternCount: draft.fingerprintPatternCount,
        });
        continue;
      }
      validationStage = "sanitize";
      const sanitized = await dependencies.sanitizeOutput({
        body: parsed.body,
        claims: parsed.claims,
      });
      const answerContext = ycQuestionContext(
        context,
        questionId,
        rhetoricalPlans,
      );
      validationStage = "grounding";
      const validated = validateYcApplicationOutput({
        context: answerContext,
        output: sanitized.output,
      });
      checkDistinct(
        sanitized.output.claims,
        context.questions?.[index]?.questionGroup,
      );
      validatedAnswers.push({
        questionId,
        question,
        ...validated,
        selectedClaims: sanitized.output.claims,
      });
    }
    observeCheck?.("release");
    const answers = validatedAnswers.map((answer) => ({
      questionId: answer.questionId,
      question: answer.question,
      body: answer.body,
      word_count: answer.wordCount,
      character_count: answer.characterCount,
      ...("statedGap" in answer && answer.statedGap
        ? { statedGap: answer.statedGap }
        : {}),
      ...(understoodDrafts.get(answer.questionId)?.checks.length
        ? { checks: understoodDrafts.get(answer.questionId)!.checks }
        : {}),
    }));
    const body = formatApplicationAnswers(answers);
    const claims = validatedAnswers.flatMap((answer) => answer.claims);
    const quality = buildQualityMetadata({
      claims: validatedAnswers.flatMap((answer) => answer.selectedClaims),
      sources: context.atomicSources ?? [],
      archetypes: parsedAnswers.flatMap((a) =>
        "rhetoricalArchetype" in a && typeof a.rhetoricalArchetype === "string"
          ? [a.rhetoricalArchetype]
          : [],
      ),
      patternCount: validatedAnswers.reduce(
        (n, a) => n + a.fingerprintPatternCount,
        0,
      ),
    });
    input.qualityHooks?.onValidated?.(quality);
    const selectedSourceIds = [
      ...new Set(claims.flatMap((claim) => claim.sourceIds)),
    ];

    validationItem = undefined;
    validationStage = "response";
    const result = ycApplicationGenerationResultSchema.parse({
      response: {
        success: true,
        category: "yc_application",
        body,
        ...(isBatch ? { answers } : {}),
        word_count: body.trim().split(/\s+/u).length,
        character_count: body.length,
        usage: {
          input_tokens: message.usage.input_tokens,
          output_tokens: message.usage.output_tokens,
        },
        processingTime,
        evalMetadata: {
          generationId,
          quality,
          promptVersion: understood
            ? UNDERSTOOD_ANSWER_VERSION
            : citedAnswers
              ? CITED_ANSWER_VERSION
              : workflow
                ? REVIEWED_WORKFLOW_VERSION
                : reviewedEvidence
                  ? REVIEWED_DRAFT_PROMPT_VERSION
                  : rhetoricalPlans
                    ? RHETORICAL_YC_PROMPT_VERSION
                    : reviewedOptions
                      ? YC_REVIEWED_BATCH_PROMPT_VERSION
                      : YC_APPLICATION_PROMPT_VERSION,
          model: understood ? ANSWER_WRITER_MODEL : dependencies.model,
          category: "yc_application",
          generationTimeMs: processingTime,
          inputTokens: message.usage.input_tokens,
          outputTokens: message.usage.output_tokens,
          profileFieldCount: context.metadata.profileFieldCount,
          confirmedEvidenceCount: context.metadata.confirmedEvidenceCount,
          resumeSource: context.metadata.resumeSource,
          injectionTriggered: prompt.injectionScan.triggered,
          groundingValidationPassed: true,
        },
        billingMode,
        creditCost,
        creditsRemaining,
      },
      provenance: {
        generationId,
        selectedSourceIds,
        claims,
        excludedClaimCount: context.excludedClaims.length,
      },
    });

    timing?.metrics({ resultChars: body.length });
    return NextResponse.json(result.response, {
      headers: {
        ...input.corsHeaders,
        ...rateLimitHeaders(rate, dependencies),
      },
    });
  } catch (error) {
    if (error instanceof ReviewedContextTooLargeError) {
      timing?.failure("INPUT_VALIDATION_FAILED");
      return NextResponse.json(
        {
          success: false,
          code: "REVIEWED_CONTEXT_TOO_LARGE",
          error: error.message,
          message: error.message,
          billing: "none",
        },
        { status: 400, headers: input.corsHeaders },
      );
    }
    if (error instanceof CitedAnswerGap) {
      timing?.failure("INSUFFICIENT_GROUNDING");
      timing?.enter("refund");
      const compensation = await releaseReservations({
        dependencies,
        caller: input.caller,
        reservedCredit,
        rateReservationId,
        reason: "reviewed_evidence_gap",
        logger: operationLog,
      });
      return NextResponse.json(
        {
          success: false,
          code: "INSUFFICIENT_GROUNDING",
          error: "More detail needed",
          ...citedAnswerGapGuidance(error, answerContract.specificGaps),
          // Motivation is edited on the profile page, everything else on a project.
          applicationProfileUrl: profileUrl(
            input.applicationBaseUrl,
            error.gaps.some(({ need }) => need !== "motivation"),
          ),
          ...compensation,
        },
        { status: 422, headers: input.corsHeaders },
      );
    }
    if (error instanceof UnderstoodAnswersWithheld) {
      timing?.failure("INSUFFICIENT_GROUNDING");
      timing?.enter("refund");
      const compensation = await releaseReservations({
        dependencies,
        caller: input.caller,
        reservedCredit,
        rateReservationId,
        reason: "reviewed_evidence_gap",
        logger: operationLog,
      });
      return NextResponse.json(
        {
          success: false,
          code: "INSUFFICIENT_GROUNDING",
          error: "We could not write these answers",
          message:
            "We could not write these answers from your projects and résumé. Add more about the work these questions ask for, or write them yourself.",
          evidenceGap: {
            reason: "incomplete_answer",
            questionNumbers: Array.from(
              { length: error.questionCount },
              (_, index) => index + 1,
            ),
          },
          applicationProfileUrl: profileUrl(input.applicationBaseUrl, true),
          ...compensation,
        },
        { status: 422, headers: input.corsHeaders },
      );
    }
    if (error instanceof ReviewedDraftGap) {
      timing?.failure("INSUFFICIENT_GROUNDING");
      timing?.enter("refund");
      const compensation = await releaseReservations({
        dependencies,
        caller: input.caller,
        reservedCredit,
        rateReservationId,
        reason: "reviewed_evidence_gap",
        logger: operationLog,
      });
      return NextResponse.json(
        {
          success: false,
          code: "INSUFFICIENT_GROUNDING",
          message: "Add or review a fact that answers the affected question.",
          error: "More reviewed evidence needed",
          evidenceGap: {
            reason: "missing_reviewed_facts",
            questionNumbers: error.questionNumbers,
          },
          applicationProfileUrl: profileUrl(input.applicationBaseUrl, true),
          ...compensation,
        },
        { status: 422, headers: input.corsHeaders },
      );
    }
    if (error instanceof AtomicClaimValidationError)
      input.qualityHooks?.onRejected?.();
    if (
      error instanceof SelectedEvidenceUnavailableError ||
      (error instanceof YcPlanUnavailableError &&
        input.request.selectedEvidenceIds &&
        !modelRequested)
    ) {
      timing?.failure("EVIDENCE_SELECTION_UNAVAILABLE");
      return evidenceSelectionUnavailableResponse(input.corsHeaders);
    }
    if (error instanceof YcPlanUnavailableError) {
      timing?.failure("INSUFFICIENT_GROUNDING");
      const gap = error.evidenceGap;
      const diagnostic = applicationEvidenceGapSchema.safeParse(
        gap?.reason === "incomplete_answer" &&
          gap.questionNumbers.every((n) =>
            missingReviewedQuestionNumbers.includes(n),
          )
          ? {
              reason: "missing_reviewed_facts",
              questionNumbers: missingReviewedQuestionNumbers,
            }
          : gap,
      );
      return NextResponse.json(
        {
          success: false,
          code: "INSUFFICIENT_GROUNDING",
          error:
            "No complete reviewed fact combination fits every answer. Review complete facts; qualifications will not be shortened.",
          billing: "none",
          ...(isBatch &&
            !modelRequested &&
            diagnostic.success && {
              evidenceGap: diagnostic.data,
              applicationProfileUrl: profileUrl(input.applicationBaseUrl, true),
            }),
        },
        { status: 422, headers: input.corsHeaders },
      );
    }
    const outputInvalid =
      error instanceof AtomicClaimValidationError ||
      error instanceof GroundedTextSanitizationError ||
      error instanceof GroundedOutputLimitError ||
      error instanceof YcApplicationOutputValidationError ||
      error instanceof YcApplicationOutputSanitizationError ||
      error instanceof YcApplicationStructuredOutputError ||
      (modelRequested && error instanceof z.ZodError);
    if (outputInvalid) {
      const validationCode =
        error instanceof AtomicClaimValidationError ||
        error instanceof GroundedOutputLimitError ||
        error instanceof YcApplicationOutputValidationError ||
        error instanceof YcApplicationStructuredOutputError
          ? error.code
          : error instanceof GroundedTextSanitizationError ||
              error instanceof YcApplicationOutputSanitizationError
            ? "YC_SANITIZATION_FAILED"
            : validationStage === "response"
              ? "YC_RESPONSE_SCHEMA"
              : "YC_TOOL_SCHEMA";
      operationLog.warn(
        {
          event: "yc.output_validation.failed",
          validationStage,
          validationCode,
          // Which pattern or safety rule fired: a fixed name, never answer text.
          ...((error instanceof YcApplicationOutputValidationError ||
            error instanceof AtomicClaimValidationError) &&
          error.detail
            ? { validationDetail: error.detail }
            : error instanceof GroundedTextSanitizationError
              ? { validationDetail: `sanitizer:${error.rule}` }
              : {}),
          ...(validationItem === undefined
            ? {}
            : { itemIndex: validationItem }),
          ...(error instanceof YcApplicationStructuredOutputError &&
          error.validationDetails.length
            ? { validationDetails: error.validationDetails }
            : {}),
        },
        "Application output validation failed",
      );
    }
    const timeout = isAnthropicTimeoutError(error);
    timing?.failure(
      error instanceof ReviewedContinuationDenied
        ? error.admission.unavailable
          ? "QUOTA_SERVICE_UNAVAILABLE"
          : error.admission.code
        : outputInvalid
          ? "OUTPUT_VALIDATION_FAILED"
          : timeout
            ? "MODEL_TIMEOUT"
            : isAnthropicAbortError(error)
              ? "MODEL_ABORTED"
              : modelRequested
                ? "MODEL_REQUEST_FAILED"
                : "GROUNDING_CONTEXT_UNAVAILABLE",
    );
    const reason = outputInvalid
      ? "yc_output_invalid"
      : timeout
        ? "model_timeout"
        : "model_upstream_error";
    timing?.enter("refund");
    const compensation = await releaseReservations({
      dependencies,
      caller: input.caller,
      reservedCredit,
      rateReservationId,
      reason,
      logger: operationLog,
    });

    if (error instanceof ReviewedContinuationDenied)
      return continuationDeniedResponse(
        error.admission,
        input.corsHeaders,
        compensation,
      );
    if (outputInvalid) {
      return NextResponse.json(
        {
          success: false,
          error: "Generated answer could not be safely validated.",
          code: "YC_OUTPUT_INVALID",
          ...compensation,
        },
        { status: 502, headers: input.corsHeaders },
      );
    }
    if (timeout) {
      return NextResponse.json(
        {
          success: false,
          error: "AI generation timed out. Please try again.",
          code: "MODEL_TIMEOUT",
          ...compensation,
        },
        { status: 504, headers: input.corsHeaders },
      );
    }

    const status = getAnthropicApiErrorStatus(error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to generate application answers.",
        ...compensation,
        code:
          status === null && !modelRequested
            ? "GROUNDING_CONTEXT_UNAVAILABLE"
            : "MODEL_UPSTREAM_ERROR",
      },
      {
        status: status === null && !modelRequested ? 500 : 502,
        headers: input.corsHeaders,
      },
    );
  } finally {
    if (activeAttemptId)
      await dependencies.finishAttempt(
        input.caller.userId,
        activeAttemptId,
        operationLog,
      );
  }
}
