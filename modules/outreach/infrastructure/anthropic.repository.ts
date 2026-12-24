import type { CitedAnswerCall } from "@/modules/grounding/application/cited-answer-workflow";
import type { UnderstoodCall } from "@/modules/grounding/application/understood-answer-workflow";
import type { CitedNoteCall } from "@/modules/grounding/application/cited-note-workflow";
import type { ReviewedProviderCall } from "@/modules/grounding/application/reviewed-generation-workflow";
import { reviewedDraftTool } from "@/modules/grounding/application/reviewed-draft";
import {
  buildProseSelectionTool,
  resolveProseSelection,
  type ProseCompositions,
  ProseGroundingUnavailableError,
} from "../application/prose-compositions";
import Anthropic from "@anthropic-ai/sdk";
import type { AtomicSource } from "@/modules/grounding/domain/atomic-claim";
import type { CandidateGroundingSource } from "@/modules/candidate-context/domain/candidate-context.types";
import {
  buildLinkedinSelectionTool,
  resolveLinkedinSelection,
  type LinkedinCompositions,
  type LinkedinIntent,
} from "../domain/linkedin-grounded-selection";
import { GENERATION_MODEL_TIMEOUT_MS } from "../domain/generation-admission";
import {
  atomicClaimsSchema,
  atomicClaimsToolSchema,
} from "@/modules/grounding/domain/atomic-claim";
import { observeAnthropicAttempts } from "@/lib/provider-attempt-timing";
import { z } from "zod";
import { createLogger, startTimedStage, type SafeLogger } from "@/lib/logger";
import {
  resolveOutputConstraint,
  EMAIL_SUBJECT_MAX_CHARACTERS,
  type OutputConstraint,
} from "@/lib/ai/output-constraints";
import type { EmailMode } from "@/lib/ai/email-formatter";
import { connectionValidationDiagnostics } from "../domain/linkedin-connection-diagnostics";
import {
  coldEmailDraftSchema,
  type ColdEmailDraft,
  LINKEDIN_CONNECTION_MAX_CHARACTERS,
  linkedinConnectionDraftSchema,
  type LinkedinConnectionDraft,
} from "../domain/outreach-draft.types";

export const CLAUDE_MODEL = "claude-sonnet-4-6";
/** Recipient context digest only (RECIPIENT_DIGEST_ENABLED). */
export const DIGEST_MODEL = "claude-haiku-5-5";
/**
 * Career sections and understood application answers. All three were chosen by
 * the measurement recorded in docs/operations/understood-answers.md. These models
 * reject a forced tool choice and sampling parameters.
 */
export const UNDERSTANDING_MODEL = "claude-sonnet-5-6";
export const ANSWER_WRITER_MODEL = "claude-sonnet-5-6";
export const ANSWER_JUDGE_MODEL = "claude-sonnet-5-6";
const DIGEST_MAX_TOKENS = 2_500;
export const OUTREACH_GENERATION_SETTINGS = {
  temperature: 0.8,
} as const;
/** Retain the measured prose ceiling; admission reserves the same allowance even for shorter selections. */
export function getOutreachOutputBudget(
  category: "linkedin_connection" | "cold_email" | "linkedin_inmail",
): number {
  return category === "linkedin_connection" ? 600 : 2_400;
}

const log = createLogger("outreach-anthropic-repository");

const EMAIL_DRAFT_TOOL_NAME = "return_email_draft";
const COLD_EMAIL_DRAFT_TOOL_NAME = "return_cold_email_composition";
const LINKEDIN_CONNECTION_DRAFT_TOOL_NAME =
  "return_linkedin_connection_composition";

function describeConstraint(constraint: OutputConstraint): string {
  return `${constraint.minimum}-${constraint.maximum} ${constraint.unit}`;
}

export function buildEmailDraftTool(
  category: "linkedin_inmail",
  emailMode: EmailMode,
) {
  const constraint = resolveOutputConstraint({ category, emailMode });
  return {
    name: EMAIL_DRAFT_TOOL_NAME,
    description: `Return the final ${category} draft as structured fields. The body must contain ${describeConstraint(constraint)} for ${emailMode}. Preserve intentional paragraph breaks.`,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        claims: atomicClaimsToolSchema,
        subject_line: {
          type: "string",
          description:
            "Use a whole approved neutral subject, such as A brief introduction; do not infer role/company wording.",
          minLength: 1,
          maxLength: EMAIL_SUBJECT_MAX_CHARACTERS,
        },
        body: {
          type: "string",
          description:
            "Compose only complete approved_texts and whole NEUTRAL_FRAMING phrases. Preserve qualifications and paragraph breaks.",
          minLength: 1,
          maxLength: 5000,
        },
        word_count: {
          type: "integer",
          description:
            "Declared body word count. The server recalculates the final count after sanitization and remains authoritative.",
          minimum: constraint.minimum,
          maximum: constraint.maximum,
        },
      },
      required: ["subject_line", "body", "word_count", "claims"],
    },
  } as const;
}

export function buildColdEmailDraftTool(emailMode: EmailMode) {
  const constraint = resolveOutputConstraint({
    category: "cold_email",
    emailMode,
  });
  return {
    name: COLD_EMAIL_DRAFT_TOOL_NAME,
    description: `Return semantic cold-email sections and source IDs for every candidate proof. The server-rendered final body uses a ${describeConstraint(constraint)} limit for ${emailMode}. Do not provide a final signature.`,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        subject_line: {
          type: "string",
          minLength: 1,
          maxLength: EMAIL_SUBJECT_MAX_CHARACTERS,
        },
        claims: atomicClaimsToolSchema,
        greeting: {
          type: "string",
          minLength: 1,
          maxLength: 80,
          description: "Use there only; the server adds Hi and the comma.",
        },
        target_opening: { type: "string", minLength: 1, maxLength: 500 },
        candidate_positioning: { type: "string", minLength: 1, maxLength: 500 },
        proof_points: {
          type: "array",
          maxItems: 2,
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              text: {
                type: "string",
                minLength: 1,
                maxLength: 420,
                description:
                  "One complete approved candidate span; no label, paraphrase or removed qualification.",
              },
              source_ids: {
                type: "array",
                minItems: 1,
                maxItems: 3,
                items: {
                  type: "string",
                  minLength: 1,
                  maxLength: 120,
                  description:
                    "A selected candidate atomic fact ID from ATOMIC_SOURCES.",
                },
              },
            },
            required: ["text", "source_ids"],
          },
        },
        value_statement: { type: "string", minLength: 1, maxLength: 500 },
        cta: { type: "string", minLength: 1, maxLength: 300 },
      },
      required: [
        "subject_line",
        "greeting",
        "target_opening",
        "candidate_positioning",
        "proof_points",
        "value_statement",
        "cta",
        "claims",
      ],
    },
  } as const;
}

export const coldEmailDraftTool = buildColdEmailDraftTool("initial_outreach");

export function buildLinkedinConnectionDraftTool() {
  const constraint = resolveOutputConstraint({
    category: "linkedin_connection",
  });
  return {
    name: LINKEDIN_CONNECTION_DRAFT_TOOL_NAME,
    description: `Return a LinkedIn connection-note composition that renders to at most ${constraint.maximum} ${constraint.unit}. Use candidate_relevance only when directly supported by one selected candidate source; otherwise return null.`,
    input_schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        target_observation: {
          type: "string",
          minLength: 1,
          maxLength: LINKEDIN_CONNECTION_MAX_CHARACTERS,
        },
        claims: atomicClaimsToolSchema,
        candidate_relevance: {
          anyOf: [
            { type: "null" },
            {
              type: "object",
              additionalProperties: false,
              properties: {
                text: {
                  type: "string",
                  minLength: 1,
                  maxLength: LINKEDIN_CONNECTION_MAX_CHARACTERS,
                },
                source_ids: {
                  type: "array",
                  minItems: 1,
                  maxItems: 1,
                  items: { type: "string", minLength: 1, maxLength: 120 },
                },
              },
              required: ["text", "source_ids"],
            },
          ],
        },
        cta: {
          type: "string",
          minLength: 1,
          maxLength: LINKEDIN_CONNECTION_MAX_CHARACTERS,
        },
      },
      required: ["target_observation", "candidate_relevance", "cta", "claims"],
    },
  } as const;
}

export const linkedinConnectionDraftTool = buildLinkedinConnectionDraftTool();

const emailDraftToolInputSchema = z
  .object({
    subject_line: z.string().trim().min(1).max(EMAIL_SUBJECT_MAX_CHARACTERS),
    body: z.string().trim().min(1).max(5000),
    word_count: z.number().int().min(1).max(250),
    claims: atomicClaimsSchema,
  })
  .strict();

function getAnthropic(logger: SafeLogger) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("ANTHROPIC_API_KEY environment variable is not set");
  }
  // One admitted attempt must correspond to at most one provider request.
  const client = new Anthropic({ apiKey, maxRetries: 0 });
  observeAnthropicAttempts(client, logger);
  return client;
}

export async function createReviewedWorkflowMessage(
  input: ReviewedProviderCall,
) {
  const toolChoice = {
    type: "tool" as const,
    name: input.tool.name,
    disable_parallel_tool_use: true,
  };
  return getAnthropic(input.logger).messages.create(
    {
      model: CLAUDE_MODEL,
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      system: input.systemPrompt,
      messages: [{ role: "user", content: input.userPrompt }],
      tools: [input.tool],
      tool_choice: toolChoice,
    },
    { timeout: input.timeout, signal: input.signal },
  );
}

/** A cited note or answer request: the writer (cited documents) or the judge (one tool). */
export async function createCitedMessage(
  input: CitedNoteCall | CitedAnswerCall,
) {
  // The installed SDK types predate Citations and strict tools.
  const params = {
    model: CLAUDE_MODEL,
    max_tokens: input.maxTokens,
    temperature: input.temperature,
    ...(input.system ? { system: input.system } : {}),
    messages: [{ role: "user" as const, content: input.content }],
    ...(input.tool
      ? {
          tools: [input.tool],
          tool_choice: {
            type: "tool" as const,
            name: input.tool.name,
            disable_parallel_tool_use: true,
          },
        }
      : {}),
  } as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming;
  return getAnthropic(input.logger).messages.create(params, {
    timeout: input.timeout,
    signal: input.signal,
  });
}

/**
 * One writer or judge request for understood answers. These models reject a
 * forced tool choice and sampling parameters, so the tool is only offered and
 * no temperature is sent; the caller treats a reply without the tool call as a failure.
 */
export async function createUnderstoodMessage(input: UnderstoodCall) {
  // The installed SDK types predate these models' request shape.
  const params = {
    model: input.model,
    max_tokens: input.maxTokens,
    system: input.system,
    messages: [{ role: "user" as const, content: input.content }],
    ...(input.tool ? { tools: [input.tool] } : {}),
  } as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming;
  return getAnthropic(input.logger).messages.create(params, {
    timeout: input.timeout,
    signal: input.signal,
  });
}

/** One recipient digest request. The digest model rejects non-default sampling, so none is sent. */
export async function createRecipientDigestMessage(input: {
  system: string;
  userPrompt: string;
  tool: Anthropic.Messages.Tool & { strict?: boolean };
  signal: AbortSignal;
  timeout: number;
  logger: SafeLogger;
}) {
  const params = {
    model: DIGEST_MODEL,
    max_tokens: DIGEST_MAX_TOKENS,
    system: input.system,
    messages: [{ role: "user" as const, content: input.userPrompt }],
    tools: [{ ...input.tool, strict: true }],
    tool_choice: { type: "tool" as const, name: input.tool.name },
    // The installed SDK types predate this field.
    thinking: { type: "disabled" },
  } as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming;
  return getAnthropic(input.logger).messages.create(params, {
    timeout: input.timeout,
    signal: input.signal,
  });
}

export async function createOutreachDraftMessage(input: {
  systemPrompt: string;
  userPrompt: string;
  category: "linkedin_connection" | "cold_email" | "linkedin_inmail";
  emailMode: EmailMode;
  atomicSources?: readonly AtomicSource[];
  proseCompositions?: ProseCompositions;
  reviewedDraft?: boolean;
  linkedinCompositions?: LinkedinCompositions;
  intent?: LinkedinIntent;
  rhetoricalPlans?: boolean;
  logger?: SafeLogger;
}) {
  const stageLogger = input.logger ?? log;
  const complete = startTimedStage(stageLogger, "model.outreach_generate", {
    model: CLAUDE_MODEL,
  });
  if (
    input.category !== "linkedin_connection" &&
    !input.reviewedDraft &&
    !input.proseCompositions?.length
  )
    throw new ProseGroundingUnavailableError();
  const tool = input.reviewedDraft
    ? reviewedDraftTool
    : input.category === "cold_email"
      ? buildProseSelectionTool("cold_email", input.proseCompositions!)
      : input.category === "linkedin_connection"
        ? buildLinkedinSelectionTool(
            input.atomicSources ?? [],
            undefined,
            input.intent,
            input.rhetoricalPlans,
            input.linkedinCompositions,
          )
        : buildProseSelectionTool("linkedin_inmail", input.proseCompositions!);
  const toolName = tool.name;
  const signal = AbortSignal.timeout(GENERATION_MODEL_TIMEOUT_MS);
  try {
    const client = getAnthropic(stageLogger);
    const response = await client.messages.create(
      {
        model: CLAUDE_MODEL,
        max_tokens: getOutreachOutputBudget(input.category),
        temperature: OUTREACH_GENERATION_SETTINGS.temperature,
        system: input.systemPrompt,
        messages: [{ role: "user", content: input.userPrompt }],
        tools: [tool],
        tool_choice: {
          type: "tool" as const,
          name: toolName,
          ...(input.reviewedDraft ? { disable_parallel_tool_use: true } : {}),
        },
      },
      { timeout: GENERATION_MODEL_TIMEOUT_MS, signal },
    );
    complete("success", {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    });
    return response;
  } catch (error) {
    const failure = signal.aborted
      ? new Anthropic.APIConnectionTimeoutError()
      : error;
    complete("failure", {
      errorCode: isAnthropicTimeoutError(failure)
        ? "MODEL_TIMEOUT"
        : "MODEL_REQUEST_FAILED",
    });
    throw failure;
  }
}

export function getColdEmailDraftToolInput(
  response: Anthropic.Messages.Message,
  options?: ProseCompositions,
): ColdEmailDraft {
  if (response.stop_reason === "max_tokens")
    throw new Error("Cold email tool response exhausted its output budget");
  const toolBlock = response.content.find(
    (block) =>
      block.type === "tool_use" &&
      block.name === COLD_EMAIL_DRAFT_TOOL_NAME &&
      typeof block.input === "object" &&
      block.input !== null,
  );
  if (!toolBlock || toolBlock.type !== "tool_use") {
    throw new Error(
      "Claude did not return the required cold email composition tool",
    );
  }
  if (options) {
    const selected = resolveProseSelection(toolBlock.input, options);
    if (!selected.coldDraft) throw new Error("Invalid cold-email selection");
    return selected.coldDraft;
  }
  return coldEmailDraftSchema.parse(toolBlock.input);
}

function findLinkedinConnectionTool(response: Anthropic.Messages.Message) {
  return response.content.find(
    (block) =>
      block.type === "tool_use" &&
      block.name === LINKEDIN_CONNECTION_DRAFT_TOOL_NAME &&
      typeof block.input === "object" &&
      block.input !== null,
  );
}

export function getLinkedinConnectionDraftToolInput(
  response: Anthropic.Messages.Message,
  grounding?: {
    atomicSources: readonly AtomicSource[];
    candidateSources: CandidateGroundingSource[];
    linkedinCompositions?: LinkedinCompositions;
    intent?: LinkedinIntent;
    rhetoricalPlans?: boolean;
  },
): LinkedinConnectionDraft {
  const toolBlock = findLinkedinConnectionTool(response);
  if (!toolBlock || toolBlock.type !== "tool_use") {
    throw new Error(
      "Claude did not return the required LinkedIn connection composition tool",
    );
  }
  const { character_count: _legacyCount, ...composition } =
    toolBlock.input as Record<string, unknown>;
  if (grounding) {
    return resolveLinkedinSelection(
      grounding.rhetoricalPlans ? toolBlock.input : composition,
      grounding.atomicSources,
      grounding.candidateSources,
      grounding.intent,
      grounding.rhetoricalPlans,
      grounding.linkedinCompositions,
    );
  }
  // Standalone legacy parsing is retained for tooling; live requests always supply grounding.
  // Older model responses may still include this obsolete declaration. Only
  // this one legacy key is ignored; all other unknown keys remain invalid.
  return linkedinConnectionDraftSchema.parse(composition);
}

export function getLinkedinConnectionDraftDiagnostics(
  error: unknown,
  response: Anthropic.Messages.Message,
) {
  if (!(error instanceof z.ZodError))
    return { validationCodes: ["missing_or_invalid_tool"] };
  const block = findLinkedinConnectionTool(response);
  return connectionValidationDiagnostics(
    error,
    block?.type === "tool_use" ? block.input : undefined,
  );
}

export function getEmailDraftToolInput(
  response: Anthropic.Messages.Message,
  options?: ProseCompositions,
) {
  if (response.stop_reason === "max_tokens")
    throw new Error("InMail tool response exhausted its output budget");
  const toolBlock = response.content.find(
    (block) =>
      block.type === "tool_use" &&
      block.name === EMAIL_DRAFT_TOOL_NAME &&
      typeof block.input === "object" &&
      block.input !== null,
  );

  if (!toolBlock || toolBlock.type !== "tool_use") {
    throw new Error("Claude did not return the required email draft tool");
  }

  if (options) {
    const selected = resolveProseSelection(toolBlock.input, options);
    return {
      subject_line: selected.subject,
      body: selected.body,
      word_count: selected.body.trim().split(/\s+/u).length,
      claims: selected.claims,
      ...(selected.rhetoricalPlan
        ? { rhetoricalArchetype: selected.rhetoricalPlan.archetype }
        : {}),
    };
  }
  return emailDraftToolInputSchema.parse(toolBlock.input);
}

export function isAnthropicTimeoutError(error: unknown) {
  return error instanceof Anthropic.APIConnectionTimeoutError;
}

export function isAnthropicAbortError(error: unknown) {
  return (
    typeof Anthropic.APIUserAbortError === "function" &&
    error instanceof Anthropic.APIUserAbortError
  );
}

export function getAnthropicApiErrorStatus(error: unknown): number | null {
  return error instanceof Anthropic.APIError ? (error.status ?? null) : null;
}
