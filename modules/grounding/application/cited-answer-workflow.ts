import type Anthropic from "@anthropic-ai/sdk";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import type { SafeLogger } from "@/lib/logger";
import {
  ANSWER_JUDGE_SYSTEM,
  ANSWER_JUDGE_TOOL_NAME,
  answerDocuments,
  answerJudgePrompt,
  answerJudgeTool,
  answerWriterContent,
  checkAnswer,
  decideAnswer,
  parseAnswerJudgements,
  parseAnswers,
  withoutUntrueEnding,
  type AnswerFix,
  type AnswerInput,
  type AnswerNeed,
  type AnswerQuestion,
  type AnswerRevision,
} from "./cited-answer";
import type { CitedSentence } from "./cited-text";
import type { ReviewedEvidence, ReviewedFact } from "./reviewed-draft";
import { reviewedWorkflowEnabled } from "./reviewed-generation-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { createWorkflowCaller } from "./workflow-caller";

export const CITED_ANSWER_VERSION = "cited-answer-1";
/** Kept back from a rewrite so answers that are already good can still be sent. */
const RELEASE_RESERVE_MS = 3_000;
const MIN_OPTIONAL_REWRITE_MS = 8_000;
const judgeTokens = (answers: number) => 500 + answers * 900;

/** Questions that cannot be answered honestly from what the user has saved. */
export class CitedAnswerGap extends Error {
  readonly gaps: readonly {
    questionNumber: number;
    need: AnswerNeed | "detail";
  }[];
  constructor(gaps: CitedAnswerGap["gaps"]) {
    super("CITED_ANSWER_GAP");
    this.name = "CitedAnswerGap";
    this.gaps = gaps;
  }
}

/**
 * Server flag (default off) on top of the reviewed workflow. Runs only when every usable fact
 * is an approved claim; two explicitly selected stories keep the existing workflow.
 */
export function citedAnswersApply(
  evidence: Pick<ReviewedEvidence, "claims" | "requiredRoots">,
) {
  return (
    process.env.CITED_ANSWERS_ENABLED === "true" &&
    reviewedWorkflowEnabled() &&
    Boolean(evidence.claims?.length) &&
    evidence.requiredRoots.length < 2
  );
}

export type CitedAnswerCall = {
  system?: string;
  content: string | unknown[];
  tool?: typeof answerJudgeTool;
  maxTokens: number;
  temperature: number;
  timeout: number;
  signal: AbortSignal;
  logger: SafeLogger;
};

type Draft = {
  id: string;
  sentences: CitedSentence[];
  body: string;
  patternCount: number;
};
/** What is known about one question. `ready` is true and may be sent. */
type Progress = {
  ready?: Draft;
  revision?: { previous: string[]; fixes: AnswerFix[] };
  need?: AnswerNeed | "detail";
  /** The model broke the format, so the user's saved facts are not to blame. */
  modelFault?: boolean;
};

/** Returns the same result shape as runReviewedGeneration, one draft per question. */
export async function runCitedAnswers(
  input: Parameters<typeof createWorkflowCaller>[0] & {
    questions: readonly AnswerQuestion[];
    jobDescription: string;
    evidence: ReviewedEvidence;
    words: AnswerInput["words"];
    writerTokens: number;
    assertFraming?: (_body: string) => void;
    provider: (_call: CitedAnswerCall) => Promise<Anthropic.Messages.Message>;
  },
) {
  const caller = createWorkflowCaller<
    "writer" | "verifier" | "repair" | "reverify"
  >(input);
  const answer: AnswerInput = {
    questions: input.questions,
    jobDescription: input.jobDescription,
    claims: (input.evidence.claims ?? []).map(({ statement }) => statement),
    personal: input.evidence.personal ?? [],
    excludedClaims: input.evidence.excludedClaims,
    words: input.words,
  };
  const documents = answerDocuments(answer);
  const progress = new Map<string, Progress>(
    input.questions.map(({ id }) => [id, {}]),
  );
  const positionOf = (id: string) =>
    input.questions.findIndex((question) => question.id === id) + 1;

  /** Content-free: codes, question positions and the position of the call only. */
  const record = (id: string, result: string, reasonCodes: readonly string[]) =>
    recordMeasurement(input.logger, {
      event: "cited.answer.decision",
      decisionVersion: 1,
      ...caller.position(),
      itemIndex: positionOf(id),
      result,
      reasonCodes: [...new Set(reasonCodes)],
    });

  /** Drafts the questions asked; returns the ones that pass every structural check. */
  async function write(
    ids: readonly string[],
    revisions?: readonly AnswerRevision[],
    until?: number,
  ) {
    const reply = await caller.call(
      revisions ? "repair" : "writer",
      input.writerTokens,
      (options) =>
        input.provider({
          ...options,
          content: answerWriterContent(answer, documents, revisions),
          maxTokens: input.writerTokens,
          temperature: 0.3,
        }),
      until,
    );
    const answers = parseAnswers(reply, ids);
    if (!answers) throw new AtomicClaimValidationError("CLAIM_SCHEMA");
    return answers.flatMap<Draft>((item) => {
      const state = progress.get(item.id)!;
      if ("need" in item) {
        state.need = item.need;
        delete state.revision;
        record(item.id, "missing", [`need_${item.need}`]);
        return [];
      }
      const checked = checkAnswer(item, documents, answer, input.assertFraming);
      if (!("failure" in checked)) return [{ ...item, ...checked }];
      record(item.id, "rewrite", [checked.failure]);
      state.need = "detail";
      state.modelFault = !["no_candidate_source", "too_short"].includes(
        checked.failure,
      );
      state.revision = {
        previous: item.sentences.map(({ text }) => text),
        fixes: checked.fixes,
      };
      return [];
    });
  }

  async function judge(
    drafts: readonly Draft[],
    again: boolean,
    until?: number,
  ) {
    if (!drafts.length) return;
    const reply = await caller.call(
      again ? "reverify" : "verifier",
      judgeTokens(drafts.length),
      (options) =>
        input.provider({
          ...options,
          system: ANSWER_JUDGE_SYSTEM,
          content: answerJudgePrompt(drafts, documents, input.questions),
          tool: answerJudgeTool,
          maxTokens: judgeTokens(drafts.length),
          temperature: 0,
        }),
      until,
    );
    const block =
      reply.stop_reason === "tool_use"
        ? reply.content.find(
            (item) =>
              item.type === "tool_use" && item.name === ANSWER_JUDGE_TOOL_NAME,
          )
        : undefined;
    const judgements = parseAnswerJudgements(
      block?.type === "tool_use" ? block.input : undefined,
      drafts,
    );
    if (!judgements) throw new AtomicClaimValidationError("CLAIM_SCHEMA");
    for (const draft of drafts) {
      const state = progress.get(draft.id)!;
      const judgement = judgements.get(draft.id)!;
      const decision = decideAnswer(judgement);
      state.modelFault = false;
      if (decision.outcome !== "reject") {
        state.ready = draft;
        delete state.need;
      } else if (!state.ready) {
        // Kept only in case the rewrite is worse: true, but without its ending.
        const trimmed =
          judgement.answered === "no"
            ? undefined
            : withoutUntrueEnding(draft.sentences, judgement);
        const checked =
          trimmed &&
          checkAnswer(
            { id: draft.id, sentences: trimmed },
            documents,
            answer,
            input.assertFraming,
          );
        if (trimmed && checked && !("failure" in checked)) {
          state.ready = { id: draft.id, sentences: trimmed, ...checked };
          delete state.need;
        } else state.need = decision.unanswered ? "experience" : "detail";
      }
      if (decision.outcome === "release") delete state.revision;
      else
        state.revision = {
          previous: draft.sentences.map(({ text }) => text),
          fixes: decision.fixes,
        };
      record(
        draft.id,
        decision.outcome === "release"
          ? "pass"
          : decision.outcome === "improve"
            ? "improve"
            : "reject",
        decision.codes,
      );
    }
  }

  await judge(await write(input.questions.map(({ id }) => id)), false);

  const revisions = [...progress].flatMap<AnswerRevision>(([id, state]) =>
    state.revision ? [{ id, ...state.revision }] : [],
  );
  // One question the user must add to stops the batch, so a rewrite would be wasted spend.
  const blocked = [...progress.values()].some(
    ({ need, revision }) => need && !revision,
  );
  const optional = revisions.every(({ id }) => progress.get(id)!.ready);
  const until = optional ? input.deadline - RELEASE_RESERVE_MS : undefined;
  if (
    revisions.length &&
    !blocked &&
    (until === undefined ||
      until - performance.now() >= MIN_OPTIONAL_REWRITE_MS)
  ) {
    try {
      // A rewrite is always judged: the first verdict says nothing about new wording.
      await judge(
        await write(
          revisions.map(({ id }) => id),
          revisions,
          until,
        ),
        true,
        until,
      );
    } catch (error) {
      // An optional rewrite may fail; the answers that already passed are still good.
      if (!optional) throw error;
    }
  }

  const failed = [...progress].filter(([, { ready }]) => !ready);
  if (failed.length) {
    for (const [id, { need }] of failed) record(id, "refuse", [`need_${need}`]);
    if (failed.some(([, { modelFault }]) => modelFault))
      throw new AtomicClaimValidationError("CLAIM_SUPPORT");
    throw new CitedAnswerGap(
      failed.map(([id, { need }]) => ({
        questionNumber: positionOf(id),
        need: need ?? "detail",
      })),
    );
  }

  const ready = input.questions.map(({ id }) => progress.get(id)!.ready!);
  const factsIn = (sentences: readonly CitedSentence[]) => [
    ...new Map(
      sentences.flatMap(({ citations }) =>
        citations.flatMap(({ document }) => {
          const fact = documents[document]?.fact;
          return fact ? [[fact.id, fact] as const] : [];
        }),
      ),
    ).values(),
  ];
  const used = factsIn(ready.flatMap(({ sentences }) => sentences));
  // The user picked a story, so at least one answer has to use it.
  const roots = new Set(used.map(({ rootId }) => rootId));
  if (
    !used.length ||
    !input.evidence.requiredRoots.every((root) => roots.has(root))
  )
    throw new AtomicClaimValidationError("CLAIM_SUPPORT");
  input.observeCheck?.("approval_refresh");
  await caller.withinBudget(caller.signal, () =>
    input.evidence.recheck(
      used,
      ready.map(({ body }) => body),
      caller.signal,
    ),
  );
  caller.remaining();
  for (const { id } of ready) record(id, "release", []);
  return {
    drafts: ready.map(({ id, body, patternCount, sentences }) => ({
      id,
      body,
      subject: undefined,
      usedSources: factsIn(sentences) as ReviewedFact[],
      fingerprintPatternCount: patternCount,
      claims: sentences.flatMap(({ text, citations }) =>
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
    })),
    ...caller.result(),
  };
}
