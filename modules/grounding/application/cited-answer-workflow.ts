import type Anthropic from "@anthropic-ai/sdk";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import type { SafeLogger } from "@/lib/logger";
import {
  ANSWER_JUDGE_SYSTEM,
  ANSWER_JUDGE_TOOL_NAME,
  answerDocuments,
  answerJudgePrompt,
  answerJudgeTool,
  answerWordLimit,
  answerWriterContent,
  checkAnswer,
  decideAnswer,
  parseAnswerJudgements,
  parseAnswers,
  mentionsSkill,
  repairedVersion,
  type AnswerFix,
  type AnswerGap,
  type AnswerInput,
  type AnswerNeed,
  type AnswerQuestion,
  type AnswerRevision,
} from "./cited-answer";
import type { CitedSentence } from "./cited-text";
import type { ReviewedEvidence, ReviewedFact } from "./reviewed-draft";
import { reviewedWorkflowEnabled } from "./reviewed-generation-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { coded } from "./understood-answer-workflow";
import { createWorkflowCaller } from "./workflow-caller";

export const CITED_ANSWER_VERSION = "cited-answer-1";
/** Kept back from a rewrite so answers that are already good can still be sent. */
const RELEASE_RESERVE_MS = 3_000;
const MIN_OPTIONAL_REWRITE_MS = 8_000;
/** Admission accepts at most 8,000 output tokens for one call. */
const judgeTokens = (answers: number) => Math.min(8_000, 500 + answers * 1_300);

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
 * is an approved claim; two explicitly selected stories keep the existing workflow, and so does
 * a question that asks for fewer words than the calling extension accepts.
 */
export function citedAnswersApply(
  evidence: Pick<ReviewedEvidence, "claims" | "requiredRoots">,
  {
    questions,
    words,
  }: { questions: readonly string[]; words: AnswerInput["words"] },
) {
  return (
    process.env.CITED_ANSWERS_ENABLED === "true" &&
    reviewedWorkflowEnabled() &&
    Boolean(evidence.claims?.length) &&
    evidence.requiredRoots.length < 2 &&
    questions.every(
      (question) => answerWordLimit(question, words.maximum) >= words.minimum,
    )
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
  gap?: AnswerGap;
  opening?: string;
  /** Missing experience the answer states; the user is asked to check it. */
  statedGap?: string;
};
/** What is known about one question. `ready` is true and may be sent. */
type Progress = {
  ready?: Draft;
  /** A repaired first draft. Never sent unless the judge passes its exact text. */
  repaired?: Draft;
  revision?: { previous: string[]; gap?: AnswerGap; fixes: AnswerFix[] };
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
    storySelected: input.evidence.requiredRoots.length > 0,
    ...(input.evidence.mentions ? { mentions: input.evidence.mentions } : {}),
    ...(input.evidence.skills ? { skills: input.evidence.skills } : {}),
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
        state.modelFault = false;
        delete state.revision;
        // The writer's honest answer wins over a patched first draft.
        delete state.repaired;
        record(item.id, "missing", [`need_${item.need}`]);
        // Lacking a skill is an honest answer, not something the user has to fix.
        if (["experience", "story"].includes(item.need) && !revisions)
          state.revision = {
            previous: [],
            fixes: [
              {
                reason:
                  "if this asks whether or how the candidate has used a tool, skill or field, do not return it as missing: use lacks with the question's own words, and answer with the candidate's closest work, or leave the answer empty if nothing is related. Return it as a missing story only if it asks for a specific event that no claim tells.",
              },
            ],
          };
        return [];
      }
      const checked = checkAnswer(item, documents, answer, input.assertFraming);
      if (!("failure" in checked)) return [{ ...item, ...checked }];
      record(item.id, "rewrite", [
        coded(
          checked.failure,
          "detail" in checked ? checked.detail : undefined,
        ),
      ]);
      state.need =
        checked.failure === "no_related_work" ? "experience" : "detail";
      state.modelFault = ![
        "no_related_work",
        "no_candidate_source",
        "selected_story",
        "too_short",
      ].includes(checked.failure);
      state.revision = {
        previous: item.sentences.map(({ text }) => text),
        ...(item.gap ? { gap: item.gap } : {}),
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
    // Repaired drafts are judged in the next call, so their final text has a verdict.
    const repaired = [...progress].flatMap(([id, state]) =>
      state.repaired && !state.ready
        ? [{ ...state.repaired, id: `${id}b` }]
        : [],
    );
    for (const state of progress.values()) delete state.repaired;
    const items = [...drafts, ...repaired];
    if (!items.length) return;
    const reply = await caller.call(
      again ? "reverify" : "verifier",
      judgeTokens(items.length),
      (options) =>
        input.provider({
          ...options,
          system: ANSWER_JUDGE_SYSTEM,
          content: answerJudgePrompt(
            items,
            documents,
            input.questions,
            answer.skills,
          ),
          tool: answerJudgeTool,
          maxTokens: judgeTokens(items.length),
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
      items,
    );
    if (!judgements) throw new AtomicClaimValidationError("CLAIM_SCHEMA");
    for (const draft of drafts) {
      const state = progress.get(draft.id)!;
      const judgement = judgements.get(draft.id)!;
      const decision = decideAnswer(judgement);
      state.modelFault = false;
      // The missing experience itself is never an unanswered part.
      const otherParts = draft.gap
        ? judgement.missingParts.filter(
            (part) => !mentionsSkill(part, draft.gap!.skill),
          )
        : judgement.missingParts;
      const plainGap =
        draft.gap &&
        !draft.sentences.length &&
        judgement.openingTrue &&
        !otherParts.length;
      if (decision.outcome !== "reject" || plainGap) {
        state.ready = draft;
        delete state.need;
      } else if (!state.ready) {
        // The user wrote about this skill, so only they can add the work that shows it.
        state.need =
          decision.tooFar && draft.gap && !draft.statedGap
            ? "experience"
            : "detail";
        const sentences =
          decision.unanswered || decision.tooFar || decision.gapUntrue
            ? undefined
            : repairedVersion(draft.sentences, judgement, documents);
        const checked =
          sentences &&
          checkAnswer(
            {
              id: draft.id,
              sentences,
              ...(draft.gap ? { gap: draft.gap } : {}),
            },
            documents,
            answer,
            input.assertFraming,
          );
        if (sentences && checked && !("failure" in checked))
          state.repaired = {
            id: draft.id,
            sentences,
            ...(draft.gap ? { gap: draft.gap } : {}),
            ...checked,
          };
      }
      // The judge confirmed the gap, so the plain statement of it is true on its own.
      if (
        decision.tooFar &&
        !(judgement.answered === "no" && otherParts.length) &&
        draft.gap &&
        draft.statedGap &&
        !state.ready
      ) {
        const plain = checkAnswer(
          { id: draft.id, sentences: [], gap: draft.gap },
          documents,
          answer,
          input.assertFraming,
        );
        if (!("failure" in plain)) {
          state.ready = {
            id: draft.id,
            sentences: [],
            gap: draft.gap,
            ...plain,
          };
          delete state.need;
        }
      }
      if (decision.outcome === "release" || plainGap) delete state.revision;
      else
        state.revision = {
          previous: draft.sentences.map(({ text }) => text),
          ...(draft.gap ? { gap: draft.gap } : {}),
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
    for (const draft of repaired) {
      const id = draft.id.slice(0, -1);
      const state = progress.get(id)!;
      const { outcome, codes } = decideAnswer(judgements.get(draft.id)!);
      record(id, outcome === "reject" ? "repair_reject" : "repair_pass", codes);
      if (state.ready || outcome === "reject") continue;
      state.ready = { ...draft, id };
      delete state.need;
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

  // A call is left over: judge the repaired drafts, whose text no judge has seen yet. It keeps
  // time back, so answers that are already good are still sent if it runs slow.
  const lastCall = input.deadline - RELEASE_RESERVE_MS;
  if (
    !blocked &&
    caller.position().ordinal < 4 &&
    lastCall - performance.now() >= MIN_OPTIONAL_REWRITE_MS &&
    [...progress.values()].some(({ ready, repaired }) => !ready && repaired)
  ) {
    try {
      await judge([], true, lastCall);
    } catch {
      // Optional: without a verdict on the repaired text, the question is refused below.
    }
  }

  // While one question waits for the user, drafts still due a rewrite are not failures.
  const failed = [...progress].filter(
    ([, { ready, revision }]) => !ready && !(blocked && revision),
  );
  if (failed.length) {
    for (const [id, { need }] of failed) record(id, "refuse", [`need_${need}`]);
    const gaps = failed.filter(([, { modelFault }]) => !modelFault);
    if (!gaps.length) throw new AtomicClaimValidationError("CLAIM_SUPPORT");
    throw new CitedAnswerGap(
      gaps.map(([id, { need }]) => ({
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
  const cites = ready.filter(({ sentences }) => sentences.length);
  if (
    cites.some(({ sentences }) => !factsIn(sentences).length) ||
    (cites.length &&
      !input.evidence.requiredRoots.every((root) => roots.has(root)))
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
    drafts: ready.map(({ id, body, patternCount, sentences, statedGap }) => ({
      id,
      body,
      ...(statedGap ? { statedGap } : {}),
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
