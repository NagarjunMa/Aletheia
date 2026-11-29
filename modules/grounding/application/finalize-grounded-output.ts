import {
  countOutputUnits,
  EMAIL_SUBJECT_MAX_CHARACTERS,
  type OutputConstraint,
} from "@/lib/ai/output-constraints";
import { inspectGroundedText } from "@/lib/ai/sanitizer";
import type { ObserveReviewedCheck } from "@/lib/generation-timing";
import type { CandidateIdentity } from "@/modules/candidate-context/domain/candidate-context.types";
import {
  normalizeClaimText,
  type AtomicSource,
  type ClaimScope,
} from "../domain/atomic-claim";
import {
  AtomicClaimValidationError,
  validateAtomicOutput,
} from "./validate-atomic-claims";

/** Outer whitespace/encoding equivalence only; quoted arguments and paragraphs stay intact. */
export function prepareGroundedText(value: string): string {
  return normalizeClaimText(value);
}

export function groundedSignature(identity: CandidateIdentity): string {
  return identity.fullName
    ? ["Best,", identity.fullName, identity.linkedinUrl]
        .filter(Boolean)
        .join("\n")
    : "";
}

export class GroundedOutputLimitError extends Error {
  readonly code = "OUTPUT_LIMIT";
  readonly actualCount: number;
  readonly constraint: OutputConstraint;
  constructor(actualCount: number, constraint: OutputConstraint) {
    super("Generated output did not satisfy its channel limit");
    this.actualCount = actualCount;
    this.constraint = constraint;
    this.name = "GroundedOutputLimitError";
  }
}

export function assertGroundedBodyLimit(
  body: string,
  constraint: OutputConstraint,
) {
  const actualCount = countOutputUnits(body, constraint.unit);
  if (actualCount < constraint.minimum || actualCount > constraint.maximum)
    throw new GroundedOutputLimitError(actualCount, constraint);
}

/** Last content gate: validate displayed text, never the pre-render components alone. */
export function finalizeGroundedOutput(input: {
  body: string;
  bodyConstraint: OutputConstraint;
  requiredEnding?: string;
  subject?: string;
  claims: unknown;
  sources: readonly AtomicSource[];
  excludedClaims: readonly string[];
  platform: "linkedin" | "email" | "general";
  scopedFields?: readonly { text: string; scope: ClaimScope | "either" }[];
  neutralFraming?: readonly string[];
  requireVerbatimClaims?: boolean;
  /** Caller-scoped server identity, allowed only for the exact rendered terminal block. */
  trustedIdentity?: CandidateIdentity;
  observeCheck?: ObserveReviewedCheck;
}) {
  input.observeCheck?.("output_safety");
  const inspectedBody = input.requireVerbatimClaims
    ? normalizeClaimText(input.body)
    : input.body;
  let fingerprintPatternCount = inspectGroundedText(
    inspectedBody,
    input.platform,
  ).fingerprintPatterns.length;
  if (input.subject !== undefined)
    fingerprintPatternCount += inspectGroundedText(
      input.subject,
      input.platform,
    ).fingerprintPatterns.length;
  input.observeCheck?.("content_proof");
  let body = input.body;
  if (input.trustedIdentity?.fullName) {
    const terminal = `\n\n${groundedSignature(input.trustedIdentity)}`;
    if (!body.endsWith(terminal))
      throw new AtomicClaimValidationError("CLAIM_COVERAGE");
    body = body.slice(0, -terminal.length);
  }
  if (input.requiredEnding && !body.endsWith(input.requiredEnding))
    throw new AtomicClaimValidationError("CLAIM_COVERAGE");
  const proof = {
    claims: input.claims,
    sources: input.sources,
    excludedClaims: input.excludedClaims,
    ...(input.neutralFraming ? { neutralFraming: input.neutralFraming } : {}),
    ...(input.requireVerbatimClaims ? { requireVerbatimClaims: true } : {}),
  };
  const usedSources = validateAtomicOutput({
    ...proof,
    fields: [
      ...(input.subject !== undefined
        ? [{ text: input.subject, scope: "either" as const }]
        : []),
      { text: body, scope: "either" },
    ],
  });
  if (input.scopedFields)
    validateAtomicOutput({ ...proof, fields: input.scopedFields });
  input.observeCheck?.("channel_limit");
  assertGroundedBodyLimit(input.body, input.bodyConstraint);
  if (
    input.subject !== undefined &&
    (!input.subject.length ||
      input.subject.length > EMAIL_SUBJECT_MAX_CHARACTERS)
  )
    throw new GroundedOutputLimitError(input.subject.length, {
      category: input.bodyConstraint.category,
      unit: "characters",
      minimum: 1,
      maximum: EMAIL_SUBJECT_MAX_CHARACTERS,
    });
  return { fingerprintPatternCount, usedSources };
}
