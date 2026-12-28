import type Anthropic from "@anthropic-ai/sdk";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import type { LinkedinConnectionNoteLimit } from "@/lib/ai/output-constraints";
import type { SafeLogger } from "@/lib/logger";
import {
  NOTE_JUDGE_TOOL_NAME,
  checkNote,
  decideNote,
  dropExtraClaims,
  dropUncited,
  judgePrompt,
  noteDocuments,
  noteHasPost,
  noteJudgeSystem,
  noteJudgeTool,
  NOTE_PLACEHOLDER,
  recipientDigestHasWork,
  parseCitedSentences,
  parseJudgement,
  removeFraming,
  writerContent,
  type CitedNoteInput,
  type CitedSentence,
  type NoteDecision,
  type NoteFailure,
  type NoteRevision,
} from "./cited-note";
import {
  ReviewedDraftGap,
  type ReviewedEvidence,
  type ReviewedFact,
} from "./reviewed-draft";
import {
  ReviewedNoteLimitError,
  reviewedWorkflowEnabled,
} from "./reviewed-generation-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { coded } from "./understood-answer-workflow";
import { createWorkflowCaller } from "./workflow-caller";

export const CITED_NOTE_VERSION = "cited-note-2";
const JUDGE_MAX_TOKENS = 1_500;
/** Kept back from an optional rewrite so the faithful first draft can still be sent. */
const RELEASE_RESERVE_MS = 3_000;
/** A rewrite and its judge call rarely finish in less, so a shorter attempt is wasted spend. */
const MIN_OPTIONAL_REWRITE_MS = 5_000;

/** A note that still said more than the approved claims support after its one rewrite. */
export class CitedNoteUnsupportedError extends Error {
  constructor() {
    super("CITED_NOTE_UNSUPPORTED");
    this.name = "CitedNoteUnsupportedError";
  }
}

/**
 * Server flag (default off) on top of the reviewed LinkedIn workflow. Runs only when every
 * usable fact is an approved claim and there is a real post, or the recipient's verified own
 * words, to cite; anything else, including
 * two explicitly selected stories, keeps the existing workflow.
 */
export function citedNoteApplies(input: {
  category: string;
  post: string;
  /** The verified digest of the recipient's own words, cited in place of a post. */
  recipientDigest?: string;
  /** What the recipient's company builds, read from the page the user linked. */
  companyContext?: string;
  evidence: Pick<ReviewedEvidence, "claims" | "requiredRoots">;
}) {
  return (
    process.env.CITED_NOTES_ENABLED === "true" &&
    input.category === "linkedin_connection" &&
    reviewedWorkflowEnabled("linkedin_connection") &&
    Boolean(input.evidence.claims?.length) &&
    input.evidence.requiredRoots.length < 2 &&
    (noteHasPost(input.post) ||
      recipientDigestHasWork(input.recipientDigest) ||
      Boolean(input.companyContext?.trim()))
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
    companyContext?: string;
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
    ...(input.companyContext ? { companyContext: input.companyContext } : {}),
    limit: input.connectionNoteLimit,
    intent: input.intent,
    excludedClaims: input.evidence.excludedClaims,
  };
  const documents = noteDocuments(note);
  // Every claim is too long to be stated whole at this limit.
  if (!documents.some(({ fact }) => fact))
    throw new ReviewedNoteLimitError(note.limit);

  /** Content-free: codes and the position of the call only. */
  const record = (result: string, reasonCodes: readonly string[]) => {
    if (result === "rewrite") input.observeRewrite?.(reasonCodes);
    recordMeasurement(input.logger, {
      event: "cited.note.decision",
      decisionVersion: 1,
      ...caller.position(),
      result,
      reasonCodes: [...new Set(reasonCodes)],
    });
  };
  const malformed = () => new AtomicClaimValidationError("CLAIM_SCHEMA");
  const rejection = (failure: NoteFailure | NoteDecision) => {
    if (failure === "over_limit") return new ReviewedNoteLimitError(note.limit);
    if (
      failure === "missing_claim" ||
      (typeof failure === "object" && failure.unrelated)
    )
      return new ReviewedDraftGap([1]);
    // The model's fault, not the user's claims.
    if (failure === "bad_citation" || failure === "unsafe_output")
      return new AtomicClaimValidationError("CLAIM_SUPPORT");
    return new CitedNoteUnsupportedError();
  };

  async function write(revision?: NoteRevision, until?: number) {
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
      until,
    );
    const parsed = parseCitedSentences(reply);
    if (!parsed) throw malformed();
    const framed = removeFraming(parsed);
    // Only the rewrite loses a sentence with no source; a first draft gets the rewrite instead.
    const sentences = revision ? dropUncited(framed, documents) : framed;
    // The greeting stays through the first length check; only a rewrite may lose it.
    const kept = dropExtraClaims(sentences, documents, note, Boolean(revision));
    return {
      sentences: kept,
      checked: checkNote(kept, documents, note, Boolean(revision)),
      uncitedDropped: sentences.length < framed.length,
      // The server removed or cut a sentence that read like a greeting, closing or commitment.
      framingStripped:
        framed.length < parsed.length ||
        framed.some(({ text }, index) => text !== parsed[index]?.text),
    };
  }

  async function judge(
    sentences: readonly CitedSentence[],
    again: boolean,
    until?: number,
  ) {
    const reply = await caller.call(
      again ? "reverify" : "verifier",
      JUDGE_MAX_TOKENS,
      (options) =>
        input.provider({
          ...options,
          system: noteJudgeSystem(note.post, note.companyContext),
          content: judgePrompt(sentences, documents, note.post),
          tool: noteJudgeTool,
          maxTokens: JUDGE_MAX_TOKENS,
          temperature: 0,
        }),
      until,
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

  async function release(
    { note: body, patternCount, sentences }: Draft,
    reasonCodes: readonly string[],
  ) {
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
    // checkNote guarantees a claim; an empty list would make the approval recheck meaningless.
    if (!usedSources.length)
      throw new AtomicClaimValidationError("CLAIM_SUPPORT");
    input.observeCheck?.("approval_refresh");
    await caller.withinBudget(caller.signal, () =>
      input.evidence.recheck(usedSources, [body], caller.signal),
    );
    caller.remaining();
    record("release", [
      ...reasonCodes,
      ...(note.companyContext ? ["company_context"] : []),
      ...(body.includes(NOTE_PLACEHOLDER) ? ["placeholder_added"] : []),
    ]);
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
    record("rewrite", [
      coded(first.checked.failure, first.checked.detail),
      ...(first.framingStripped ? ["framing_stripped"] : []),
    ]);
    revision = {
      previous: first.sentences.map(({ text }) => text),
      fixes: first.checked.fixes,
    };
  } else {
    const draft: Draft = { ...first.checked, sentences: first.sentences };
    const decision = await judge(first.sentences, false);
    if (decision.outcome === "release") {
      return release(draft, [
        ...decision.advisories,
        ...(first.framingStripped ? ["framing_stripped"] : []),
      ]);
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

  // An optional rewrite may not use the time the faithful draft needs to be sent.
  const until = faithful ? input.deadline - RELEASE_RESERVE_MS : undefined;
  if (
    faithful &&
    until !== undefined &&
    until - performance.now() < MIN_OPTIONAL_REWRITE_MS
  )
    return release(faithful, ["first_draft"]);

  try {
    const second = await write(revision, until);
    if ("failure" in second.checked) {
      record("reject", [
        coded(second.checked.failure, second.checked.detail),
        ...(second.framingStripped ? ["framing_stripped"] : []),
      ]);
      throw rejection(second.checked.failure);
    }
    // A rewrite is always judged: the first verdict says nothing about new wording.
    const decision = await judge(second.sentences, true, until);
    if (decision.outcome === "reject") {
      record("reject", [
        decision.unrelated ? "irrelevant" : "claim_unsupported",
        ...decision.advisories,
      ]);
      throw rejection(decision);
    }
    return await release({ ...second.checked, sentences: second.sentences }, [
      ...decision.advisories,
      ...(second.uncitedDropped ? ["uncited_dropped"] : []),
      ...(second.framingStripped ? ["framing_stripped"] : []),
    ]);
  } catch (error) {
    // The rewrite was optional, so any failure in it falls back to the faithful first draft.
    // release() still enforces cancellation, the deadline and current approvals.
    if (!faithful) throw error;
    return release(faithful, ["first_draft"]);
  }
}
