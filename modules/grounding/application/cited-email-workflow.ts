import type Anthropic from "@anthropic-ai/sdk";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import {
  ANSWER_JUDGE_TOOL_NAME,
  answerJudgePrompt,
  answerJudgeSystem,
  answerJudgeTool,
  decideAnswer,
  parseAnswerJudgements,
} from "./cited-answer";
import type { CitedAnswerCall } from "./cited-answer-workflow";
import {
  EMAIL_PLACEHOLDER,
  EMAIL_PURPOSE,
  EMAIL_SUBJECT,
  checkEmail,
  emailDocuments,
  emailWriterContent,
  parseEmail,
  type EmailInput,
  type EmailRevision,
} from "./cited-email";
import { CitedNoteUnsupportedError } from "./cited-note-workflow";
import type { CitedSentence } from "./cited-text";
import {
  ReviewedDraftGap,
  reviewedDraftsEnabled,
  type ReviewedEvidence,
  type ReviewedFact,
} from "./reviewed-draft";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { coded } from "./understood-answer-workflow";
import { createWorkflowCaller } from "./workflow-caller";

export const CITED_EMAIL_VERSION = "cited-email-1";
const RELEASE_RESERVE_MS = 3_000;
const MIN_OPTIONAL_REWRITE_MS = 8_000;
const JUDGE_MAX_TOKENS = 2_500;
const CITED_EMAIL_MODES = new Set(["initial_outreach", "founder_ceo_outreach"]);

/**
 * Server flag (default off) on top of reviewed claims: first emails and InMail only. It replaces
 * the reviewed email workflow, so it does not need REVIEWED_EMAIL_VERIFIER_ENABLED.
 * Follow-ups, accounts with whole-field facts and two selected stories keep the old path.
 */
export function citedEmailApplies(input: {
  category: string;
  mode: string;
  evidence: Pick<ReviewedEvidence, "claims" | "requiredRoots">;
}): input is typeof input & { category: EmailInput["category"] } {
  return (
    process.env.CITED_EMAILS_ENABLED === "true" &&
    (input.category === "cold_email" || input.category === "linkedin_inmail") &&
    CITED_EMAIL_MODES.has(input.mode) &&
    reviewedDraftsEnabled() &&
    Boolean(input.evidence.claims?.length) &&
    input.evidence.requiredRoots.length < 2
  );
}

type Ready = {
  body: string;
  patternCount: number;
  judged: CitedSentence[];
  droppedPointers?: string[];
};

/** Returns the same result shape as runReviewedGeneration, for one message. */
export async function runCitedEmail(
  input: Parameters<typeof createWorkflowCaller>[0] &
    Omit<EmailInput, "claims" | "personal" | "excludedClaims"> & {
      evidence: ReviewedEvidence;
      writerTokens: number;
      provider: (_call: CitedAnswerCall) => Promise<Anthropic.Messages.Message>;
    },
) {
  const caller = createWorkflowCaller<
    "writer" | "verifier" | "repair" | "reverify"
  >(input);
  const email: EmailInput = {
    category: input.category,
    jobDescription: input.jobDescription,
    recipient: input.recipient,
    ...(input.recipientFirstName
      ? { recipientFirstName: input.recipientFirstName }
      : {}),
    claims: (input.evidence.claims ?? []).map(({ statement }) => statement),
    personal: input.evidence.personal ?? [],
    excludedClaims: input.evidence.excludedClaims,
    words: input.words,
    signature: input.signature,
    ...(input.company ? { company: input.company } : {}),
  };
  const documents = emailDocuments(email);
  const record = (result: string, reasonCodes: readonly string[]) => {
    if (result === "rewrite") input.observeRewrite?.(reasonCodes);
    recordMeasurement(input.logger, {
      event: "cited.email.decision",
      decisionVersion: 1,
      ...caller.position(),
      result,
      reasonCodes: [...new Set(reasonCodes)],
    });
  };

  async function write(revision?: EmailRevision, until?: number) {
    const reply = await caller.call(
      revision ? "repair" : "writer",
      input.writerTokens,
      (options) =>
        input.provider({
          ...options,
          content: emailWriterContent(email, documents, revision),
          maxTokens: input.writerTokens,
          temperature: 0.3,
        }),
      until,
    );
    const draft = parseEmail(reply);
    if (!draft) throw new AtomicClaimValidationError("CLAIM_SCHEMA");
    if ("missing" in draft) return { missing: true as const };
    const checked = checkEmail(draft, documents, email, Boolean(revision));
    const previous = [
      ...draft.opening,
      ...draft.pointers.flatMap(({ sentences }) => sentences),
      ...draft.closing,
    ].map(({ text }) => text);
    return { checked, previous };
  }

  async function judge(ready: Ready, again: boolean, until?: number) {
    const item = { id: "q1", sentences: ready.judged };
    const reply = await caller.call(
      again ? "reverify" : "verifier",
      JUDGE_MAX_TOKENS,
      (options) =>
        input.provider({
          ...options,
          system: answerJudgeSystem("email"),
          content: answerJudgePrompt([item], documents, [
            { id: "q1", question: EMAIL_PURPOSE },
          ]),
          tool: answerJudgeTool,
          maxTokens: JUDGE_MAX_TOKENS,
          temperature: 0,
        }),
      until,
    );
    const block =
      reply.stop_reason === "tool_use"
        ? reply.content.find(
            (part) =>
              part.type === "tool_use" && part.name === ANSWER_JUDGE_TOOL_NAME,
          )
        : undefined;
    const judgement = parseAnswerJudgements(
      block?.type === "tool_use" ? block.input : undefined,
      [item],
    )?.get("q1");
    if (!judgement) throw new AtomicClaimValidationError("CLAIM_SCHEMA");
    return decideAnswer(judgement);
  }

  async function release(ready: Ready, reasonCodes: readonly string[]) {
    const used = [
      ...new Map(
        ready.judged.flatMap(({ citations }) =>
          citations.flatMap(({ document }) => {
            const fact = documents[document]?.fact;
            return fact ? [[fact.id, fact] as const] : [];
          }),
        ),
      ).values(),
    ];
    input.observeCheck?.("approval_refresh");
    await caller.withinBudget(caller.signal, () =>
      input.evidence.recheck(used, [ready.body], caller.signal),
    );
    caller.remaining();
    record("release", [
      ...reasonCodes,
      ...(ready.body.includes(EMAIL_PLACEHOLDER)
        ? ["company_context", "placeholder_added"]
        : []),
      // A pointer left out of a sent message, and the rule that left it out.
      ...(ready.droppedPointers ?? []).map((rule) =>
        coded("pointer_dropped", rule),
      ),
    ]);
    return {
      drafts: [
        {
          id: "q1",
          body: ready.body,
          subject: EMAIL_SUBJECT,
          usedSources: used as ReviewedFact[],
          fingerprintPatternCount: ready.patternCount,
          claims: ready.judged.flatMap(({ text, citations }) =>
            citations.map(({ document, citedText }) => {
              const fact = documents[document]?.fact;
              return {
                text,
                source_id: fact?.id ?? "target:opportunity",
                supporting_excerpt: citedText,
                kind: fact?.kind ?? ("target_observation" as const),
              };
            }),
          ),
        },
      ],
      ...caller.result(),
    };
  }

  let revision: EmailRevision;
  /** True and sendable; only a weak match earned the rewrite. */
  let fallback: Ready | undefined;
  const first = await write();
  if ("missing" in first) {
    record("refuse", ["need_experience"]);
    throw new ReviewedDraftGap([1]);
  }
  if ("failure" in first.checked) {
    record("rewrite", [coded(first.checked.failure, first.checked.detail)]);
    revision = { previous: first.previous, fixes: first.checked.fixes };
  } else {
    const decision = await judge(first.checked, false);
    if (decision.outcome === "release")
      return release(first.checked, decision.codes);
    if (decision.outcome === "improve") fallback = first.checked;
    record("rewrite", decision.codes);
    revision = { previous: first.previous, fixes: decision.fixes };
  }

  const until = fallback ? input.deadline - RELEASE_RESERVE_MS : undefined;
  if (fallback && until! - performance.now() < MIN_OPTIONAL_REWRITE_MS)
    return release(fallback, ["first_draft"]);
  try {
    const second = await write(revision, until);
    if ("missing" in second) throw new ReviewedDraftGap([1]);
    if ("failure" in second.checked) {
      record("refuse", [coded(second.checked.failure, second.checked.detail)]);
      throw ["too_long", "too_short", "no_candidate_source"].includes(
        second.checked.failure,
      )
        ? new CitedNoteUnsupportedError()
        : new AtomicClaimValidationError("CLAIM_SUPPORT");
    }
    const decision = await judge(second.checked, true, until);
    if (decision.outcome === "reject") {
      record("refuse", decision.codes);
      throw new CitedNoteUnsupportedError();
    }
    return await release(second.checked, [
      ...decision.codes,
      ...(second.checked.unlabelled ? ["pointer_unlabelled"] : []),
    ]);
  } catch (error) {
    // The rewrite was optional; the first draft is true and already judged.
    if (!fallback) throw error;
    return release(fallback, ["first_draft"]);
  }
}
