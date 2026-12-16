import { evidenceReviewSource } from "./fact-review";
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

export type ClaimsProgress = {
  /**
   * `banner` is the full prompt, `chip` the one-line form after "Not now",
   * `complete` means every confirmed project has claims.
   */
  view: "hidden" | "banner" | "chip" | "complete";
  /** Confirmed projects. */
  total: number;
  withClaims: number;
  needing: number;
  needingIds: string[];
  percent: number;
  label: string;
};

/**
 * Progress for automatic claims. The prompt never fully hides while a
 * confirmed project has no approved claims; "Not now" only collapses it.
 */
export function claimsProgress(
  evidence: readonly CandidateEvidenceRecord[],
  dismissedCount = 0,
): ClaimsProgress {
  const total = evidence.filter((item) => item.confirmed).length;
  const needingIds = evidenceNeedingClaims(evidence).map(({ id }) => id);
  const needing = needingIds.length;
  const withClaims = total - needing;
  return {
    view:
      total === 0
        ? "hidden"
        : needing === 0
          ? "complete"
          : needing > dismissedCount
            ? "banner"
            : "chip",
    total,
    withClaims,
    needing,
    needingIds,
    percent: total ? Math.round((withClaims / total) * 100) : 0,
    label: `${withClaims} of ${total} ${total === 1 ? "project has" : "projects have"} claims`,
  };
}

/**
 * Whether a just-saved project needs a claims run: it is confirmed, and its
 * text changed or it has no approved claims yet.
 */
export function shouldGenerateClaimsAfterSave(
  previous: CandidateEvidenceRecord | undefined,
  saved: CandidateEvidenceRecord,
): boolean {
  if (!saved.confirmed) return false;
  return !(
    previous?.confirmed &&
    previous.approvedClaims?.length &&
    evidenceReviewSource(previous) === evidenceReviewSource(saved)
  );
}

export type ClaimsRunStatus =
  | { state: "working" }
  | { state: "done"; approved: number; pending: number }
  | { state: "failed" };

const plural = (count: number) =>
  `${count} ${count === 1 ? "claim" : "claims"}`;

export function claimsRunLabel(status: ClaimsRunStatus): string {
  if (status.state === "working") return "Creating claims…";
  if (status.state === "failed") return "Could not create claims";
  const { approved, pending } = status;
  if (approved)
    return `${plural(approved)} ready${pending ? `, ${pending} to review` : ""}`;
  if (pending)
    return `${plural(pending)} ${pending === 1 ? "needs" : "need"} your review`;
  return "No claims could be created from this text";
}
