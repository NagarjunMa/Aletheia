import { z } from "zod";

export const CLAIM_KINDS = [
  "action",
  "outcome",
  "metric",
  "role",
  "technology",
  "preference",
] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export const MIN_CLAIM_STATEMENT = 12;
export const MAX_CLAIM_STATEMENT = 200;
/**
 * Longest statement automatic claim generation may store. Needs the
 * `candidate_claims_statement_400` migration; a statement is never trimmed.
 */
export const MAX_AUTO_CLAIM_STATEMENT = 400;
export const MIN_SHORT_STATEMENT = 8;
export const MAX_SHORT_STATEMENT = 90;
export const MAX_APPROVED_CLAIMS_PER_SOURCE = 12;
export const MAX_CLAIMS_PER_SOURCE = 24;
/** Shortest cited span, unless the whole field is shorter. */
export const MIN_SOURCE_SPAN = 12;
export const CLAIM_SOURCE_FIELDS = [
  "title",
  "context",
  "actions",
  "outcome",
  "metrics",
  "skills",
  "resume",
  "manual",
] as const;

export const claimDraftSchema = z
  .object({
    statement: z
      .string()
      .trim()
      .min(MIN_CLAIM_STATEMENT)
      .max(MAX_CLAIM_STATEMENT),
    shortStatement: z
      .string()
      .trim()
      .min(MIN_SHORT_STATEMENT)
      .max(MAX_SHORT_STATEMENT)
      .optional(),
    kind: z.enum(CLAIM_KINDS),
    sourceField: z.enum(CLAIM_SOURCE_FIELDS),
    sourceSpan: z.string().min(1).max(600),
  })
  .strict();
export type ClaimDraft = z.infer<typeof claimDraftSchema>;

/** A claim the user approved for the current source revision. */
export type ApprovedClaim = {
  id: string;
  /** Stable id of the short form, stored with the claim. */
  shortId: string;
  statement: string;
  shortStatement?: string;
  kind: ClaimKind;
};

/** Text of each reviewable field; spans index into these strings. */
export function claimSourceFields(evidence: {
  title: string;
  context: string;
  actions: string;
  outcome: string;
  metrics: string[];
  skills: string[];
}): Record<string, string> {
  return {
    title: evidence.title,
    context: evidence.context,
    actions: evidence.actions,
    outcome: evidence.outcome,
    metrics: evidence.metrics.join("\n"),
    skills: evidence.skills.join("\n"),
  };
}

const numberPattern = /\d[\d,]*(?:\.\d+)?%?/gu;
/**
 * Digits only, compared by value: separators and a trailing percent sign are
 * dropped, so "14%" and "14 percent" match. Number words are not recognized.
 */
const numbersIn = (text: string) =>
  new Set(
    (text.match(numberPattern) ?? []).map((n) =>
      n.replace(/,/gu, "").replace(/%$/u, ""),
    ),
  );

/** True when `text` holds a number that appears in no field of the source. */
export function hasNumberOutsideSource(
  text: string,
  fields: Record<string, string>,
): boolean {
  const allowed = numbersIn(Object.values(fields).join("\n"));
  for (const n of numbersIn(text)) if (!allowed.has(n)) return true;
  return false;
}

export type ClaimVerification =
  | { ok: true; start: number; end: number }
  | {
      ok: false;
      reason: "SPAN_NOT_FOUND" | "SPAN_TOO_SHORT" | "NUMBER_NOT_IN_SPAN";
    };

/**
 * Span must be verbatim in its field, long enough to tie the claim to real
 * text, and every number must come from it.
 */
export function verifyClaimDraft(
  draft: ClaimDraft,
  fields: Record<string, string>,
): ClaimVerification {
  const field = fields[draft.sourceField];
  const start = field === undefined ? -1 : field.indexOf(draft.sourceSpan);
  if (field === undefined || start < 0)
    return { ok: false, reason: "SPAN_NOT_FOUND" };
  if (draft.sourceSpan.length < Math.min(MIN_SOURCE_SPAN, field.length))
    return { ok: false, reason: "SPAN_TOO_SHORT" };
  const allowed = numbersIn(draft.sourceSpan);
  for (const text of [draft.statement, draft.shortStatement ?? ""]) {
    for (const n of numbersIn(text))
      if (!allowed.has(n)) return { ok: false, reason: "NUMBER_NOT_IN_SPAN" };
  }
  return { ok: true, start, end: start + draft.sourceSpan.length };
}

export function approvedClaimFacts(claims: ApprovedClaim[]) {
  return claims.flatMap((claim) => [
    {
      id: claim.id,
      kind: claim.kind,
      excerpt: claim.statement,
      confirmed: true as const,
    },
    ...(claim.shortStatement
      ? [
          {
            id: claim.shortId,
            kind: claim.kind,
            excerpt: claim.shortStatement,
            confirmed: true as const,
          },
        ]
      : []),
  ]);
}

export function approvedClaimStatements(claims: ApprovedClaim[]): string[] {
  return approvedClaimFacts(claims).map(({ excerpt }) => excerpt);
}
