import type { CandidateEvidenceRecord } from "./service";

export type ClaimsPromptState = {
  count: number;
  firstId: string | null;
  show: boolean;
};

/** Confirmed evidence with no approved claims, in the original order. */
export function evidenceNeedingClaims(
  evidence: readonly CandidateEvidenceRecord[],
): CandidateEvidenceRecord[] {
  return evidence.filter(
    (item) => item.confirmed && !item.approvedClaims?.length,
  );
}

/**
 * Prompt state for the claims banner. `dismissedCount` is the number of
 * projects that needed claims when the user chose "Not now"; the prompt
 * returns only when more projects need claims than that.
 */
export function claimsPromptState(
  evidence: readonly CandidateEvidenceRecord[],
  dismissedCount = 0,
): ClaimsPromptState {
  const needing = evidenceNeedingClaims(evidence);
  return {
    count: needing.length,
    firstId: needing[0]?.id ?? null,
    show: needing.length > 0 && needing.length > dismissedCount,
  };
}
