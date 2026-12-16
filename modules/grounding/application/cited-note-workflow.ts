import type Anthropic from "@anthropic-ai/sdk";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import type { LinkedinConnectionNoteLimit } from "@/lib/ai/output-constraints";
import type { SafeLogger } from "@/lib/logger";
import {
  NOTE_JUDGE_SYSTEM,
  NOTE_JUDGE_TOOL_NAME,
  checkNote,
  decideNote,
  dropExtraClaims,
  judgePrompt,
  noteDocuments,
  noteJudgeTool,
  parseCitedSentences,
  parseJudgement,
  writerContent,
  type CitedNoteInput,
  type CitedSentence,
  type NoteDecision,
  type NoteFailure,
  type NoteRevision,
} from "./cited-note";
import {
  ReviewedDraftGap,
  reviewedLinkedinOpportunity,
  type ReviewedEvidence,
  type ReviewedFact,
} from "./reviewed-draft";
import {
  ReviewedNoteLimitError,
  reviewedWorkflowEnabled,
} from "./reviewed-generation-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { createWorkflowCaller } from "./workflow-caller";

export const CITED_NOTE_VERSION = "cited-note-1";
const JUDGE_MAX_TOKENS = 1_500;

/** A note that still said more than the approved claims support after its one rewrite. */
export class CitedNoteUnsupportedError extends Error {
  constructor() {
    super("CITED_NOTE_UNSUPPORTED");
    this.name = "CitedNoteUnsupportedError";
  }
}

/**
 * Server flag (default off) on top of the reviewed LinkedIn workflow. Runs only when every
 * usable fact is an approved claim and there is a real post to cite; anything else, including
 * two explicitly selected stories, keeps the existing workflow.
 */
export function citedNoteApplies(input: {
  category: string;
  post: string;
  evidence: Pick<ReviewedEvidence, "claims" | "requiredRoots">;
}) {
  return (
    process.env.CITED_NOTES_ENABLED === "true" &&
    input.category === "linkedin_connection" &&
    reviewedWorkflowEnabled("linkedin_connection") &&
    Boolean(input.evidence.claims?.length) &&
    input.evidence.requiredRoots.length < 2 &&
    reviewedLinkedinOpportunity(input.post).length > 0
  );
}

export type CitedNoteCall = {
  /** Present for the judge only. */
  system?: string;
  content: string | unknown[];
  tool?: typeof noteJudgeTool;
  maxTokens: number;
  temperature: number;
  timeout: number;
  signal: AbortSignal;
  logger: SafeLogger;
};

type Draft = {
  note: string;
  patternCount: number;
  sentences: CitedSentence[];
};

/** Returns the same result shape as runReviewedGeneration, for one LinkedIn note. */
export async function runCitedNote(
  input: Parameters<typeof createWorkflowCaller>[0] & {
    post: string;
    recipientDigest?: string;
    recipientFirstName?: string;
    recipientContext?: string;
    connectionNoteLimit: LinkedinConnectionNoteLimit;
    intent: string;
    evidence: ReviewedEvidence;
    writerTokens: number;
    provider: (_call: CitedNoteCall) => Promise<Anthropic.Messages.Message>;
  },
) {
  const caller = createWorkflowCaller<
    "writer" | "verifier" | "repair" | "reverify"
  >(input);
  const note: CitedNoteInput = {
    claims: input.evidence.claims ?? [],
    post: input.post,
    ...(input.recipientDigest
      ? { recipientDigest: input.recipientDigest }
      : {}),
    ...(input.recipientFirstName
      ? { recipientFirstName: input.recipientFirstName }
      : {}),
    ...(input.recipientContext
      ? { recipientContext: input.recipientContext }
      : {}),
    limit: input.connectionNoteLimit,
    intent: input.intent,
    excludedClaims: input.evidence.excludedClaims,
  };
  const documents = noteDocuments(note);
  // Every claim is too long to be stated whole at this limit.
  if (!documents.some(({ fact }) => fact))
    throw new ReviewedNoteLimitError(note.limit);

  /** Content-free: codes and the position of the call only. */
  const record = (result: string, reasonCodes: readonly string[]) =>
    recordMeasurement(input.logger, {
      event: "cited.note.decision",
      decisionVersion: 1,
      ...caller.position(),
      result,
      reasonCodes: [...new Set(reasonCodes)],
    });
  const malformed = () => new AtomicClaimValidationError("CLAIM_SCHEMA");
  const rejection = (failure: NoteFailure | NoteDecision) => {
    if (failure === "over_limit") return new ReviewedNoteLimitError(note.limit);
    if (typeof failure === "object" && failure.unrelated)
      return new ReviewedDraftGap([1]);
    return new CitedNoteUnsupportedError();
  };

  async function write(revision?: NoteRevision) {
    const reply = await caller.call(
      revision ? "repair" : "writer",
      input.writerTokens,
      (options) =>
        input.provider({
          ...options,
          content: writerContent(note, documents, revision),
          maxTokens: input.writerTokens,
          temperature: 0.3,
        }),
    );
    const sentences = parseCitedSentences(reply);
    if (!sentences) throw malformed();
    // The greeting stays through the first length check; only a rewrite may lose it.
    const kept = dropExtraClaims(sentences, documents, note, Boolean(revision));
    return {
      sentences: kept,
      checked: checkNote(kept, documents, note, Boolean(revision)),
    };
  }

  async function judge(sentences: readonly CitedSentence[], again: boolean) {
    const reply = await caller.call(
      again ? "reverify" : "verifier",
      JUDGE_MAX_TOKENS,
      (options) =>
        input.provider({
          ...options,
          system: NOTE_JUDGE_SYSTEM,
          content: judgePrompt(sentences, documents, note.post),
          tool: noteJudgeTool,
          maxTokens: JUDGE_MAX_TOKENS,
          temperature: 0,
        }),
    );
    const block =
      reply.stop_reason === "tool_use"
        ? reply.content.find(
            (item) =>
              item.type === "tool_use" && item.name === NOTE_JUDGE_TOOL_NAME,
          )
        : undefined;
    const judgement = parseJudgement(
      block?.type === "tool_use" ? block.input : undefined,
      sentences,
      documents,
    );
    if (!judgement) throw malformed();
    return decideNote(judgement, sentences, documents, note.post);
  }

  async function release({ note: body, patternCount, sentences }: Draft) {
    const usedSources = [
      ...new Map(
        sentences.flatMap(({ citations }) =>
          citations.flatMap(({ document }) => {
            const fact = documents[document]?.fact;
            return fact ? [[fact.id, fact] as const] : [];
          }),
        ),
      ).values(),
    ];
    input.observeCheck?.("approval_refresh");
    await caller.withinBudget(caller.signal, () =>
      input.evidence.recheck(usedSources, [body], caller.signal),
    );
    caller.remaining();
    return {
      drafts: [
        {
          id: "q1",
          body,
          subject: undefined,
          usedSources: usedSources as ReviewedFact[],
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
        },
      ],
      ...caller.result(),
    };
  }

  let revision: NoteRevision;
  /** A faithful first draft whose rewrite was only meant to improve relevance. */
  let faithful: Draft | undefined;
  const first = await write();
  if ("failure" in first.checked) {
    record("rewrite", [first.checked.failure]);
    revision = {
      previous: first.sentences.map(({ text }) => text),
      fixes: first.checked.fixes,
    };
  } else {
    const draft: Draft = { ...first.checked, sentences: first.sentences };
    const decision = await judge(first.sentences, false);
    if (decision.outcome === "release") {
      record("release", decision.advisories);
      return release(draft);
    }
    if (decision.outcome === "improve") faithful = draft;
    record("rewrite", [
      decision.outcome === "improve" ? "irrelevant" : "claim_unsupported",
      ...decision.advisories,
    ]);
    revision = {
      previous: first.sentences.map(({ text }) => text),
      fixes: decision.fixes,
    };
  }

  try {
    const second = await write(revision);
    if ("failure" in second.checked) {
      record("reject", [second.checked.failure]);
      throw rejection(second.checked.failure);
    }
    // A rewrite is always judged: the first verdict says nothing about new wording.
    const decision = await judge(second.sentences, true);
    if (decision.outcome === "reject") {
      record("reject", [
        decision.unrelated ? "irrelevant" : "claim_unsupported",
        ...decision.advisories,
      ]);
      throw rejection(decision);
    }
    record("release", decision.advisories);
    return await release({ ...second.checked, sentences: second.sentences });
  } catch (error) {
    // The rewrite was optional, so any failure in it falls back to the faithful first draft.
    // release() still enforces cancellation, the deadline and current approvals.
    if (!faithful) throw error;
    record("release", ["first_draft"]);
    return release(faithful);
  }
}
