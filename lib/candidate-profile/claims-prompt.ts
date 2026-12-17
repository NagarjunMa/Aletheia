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

export type ClaimsRunStatus =
  | { state: "working"; source?: string }
  | {
      state: "done";
      approved: number;
      pending: number;
      /** Previously approved claims the run replaced. */
      replaced?: number;
      /** `evidenceReviewSource` of the text the run read. */
      source?: string;
    }
  | { state: "failed" };

export type ClaimsProgress = {
  /**
   * `banner` is the full prompt, `chip` the one-line form after "Not now",
   * `review` means the only work left is reviewing pending claims, and
   * `complete` means every confirmed project has claims.
   */
  view: "hidden" | "banner" | "chip" | "review" | "complete";
  /** Confirmed projects. */
  total: number;
  withClaims: number;
  /** Projects with no claims at all for their current text. */
  needing: number;
  /** Projects whose claims for the current text wait for the user's review. */
  review: number;
  needingIds: string[];
  percent: number;
  label: string;
};

/**
 * Progress for automatic claims. The prompt never fully hides while a
 * confirmed project has no approved claims; "Not now" only collapses it.
 * `runs` holds this page session's finished runs: a project whose run left
 * pending claims needs a review, not another run.
 */
export function claimsProgress(
  evidence: readonly CandidateEvidenceRecord[],
  dismissedCount = 0,
  runs: Readonly<Record<string, ClaimsRunStatus>> = {},
): ClaimsProgress {
  const total = evidence.filter((item) => item.confirmed).length;
  const unclaimed = evidenceNeedingClaims(evidence);
  const awaitingReview = unclaimed.filter((item) => {
    const run = runs[item.id];
    return (
      run?.state === "done" &&
      run.pending > 0 &&
      run.source === evidenceReviewSource(item)
    );
  });
  const needingIds = unclaimed
    .filter((item) => !awaitingReview.includes(item))
    .map(({ id }) => id);
  const needing = needingIds.length;
  const review = awaitingReview.length;
  const withClaims = total - unclaimed.length;
  return {
    view:
      total === 0
        ? "hidden"
        : needing === 0
          ? review
            ? "review"
            : "complete"
          : needing > dismissedCount
            ? "banner"
            : "chip",
    total,
    withClaims,
    needing,
    review,
    needingIds,
    percent: total ? Math.round((withClaims / total) * 100) : 0,
    label:
      `${withClaims} of ${total} ${total === 1 ? "project has" : "projects have"} claims` +
      (review
        ? ` · ${review} ${review === 1 ? "needs" : "need"} your review`
        : ""),
  };
}

/**
 * Whether a just-saved project needs a claims run: it is confirmed, and its
 * text changed or it has no approved claims yet. A run that already finished
 * on the same text this session is not repeated, whatever it produced, and
 * neither is one still in progress.
 */
export function shouldGenerateClaimsAfterSave(
  previous: CandidateEvidenceRecord | undefined,
  saved: CandidateEvidenceRecord,
  lastRun?: ClaimsRunStatus,
): boolean {
  if (!saved.confirmed) return false;
  const source = evidenceReviewSource(saved);
  if (lastRun && lastRun.state !== "failed" && lastRun.source === source)
    return false;
  return !(
    previous?.confirmed &&
    previous.approvedClaims?.length &&
    evidenceReviewSource(previous) === source
  );
}

const plural = (count: number) =>
  `${count} ${count === 1 ? "claim" : "claims"}`;

export function claimsRunLabel(status: ClaimsRunStatus): string {
  if (status.state === "working") return "Creating claims…";
  if (status.state === "failed") return "Could not create claims";
  const { approved, pending, replaced } = status;
  const replacing = replaced ? `, replacing ${replaced} approved earlier` : "";
  if (approved)
    return `${plural(approved)} ready${pending ? `, ${pending} to review` : ""}${replacing}`;
  if (pending)
    return `${plural(pending)} ${pending === 1 ? "needs" : "need"} your review${replacing}`;
  return "No claims could be created from this text";
}

export type ClaimsPill =
  | { state: "working"; label: string }
  | { state: "view" | "review" | "create"; label: string; action: string };

/** The lasting claims label on a project row; `null` before it is confirmed. */
export function claimsPill(
  item: CandidateEvidenceRecord,
  run?: ClaimsRunStatus,
): ClaimsPill | null {
  if (!item.confirmed) return null;
  if (run?.state === "working")
    return { state: "working", label: claimsRunLabel(run) };
  // A finished run counts only for the text it read.
  const current =
    run?.state === "done" && run.source === evidenceReviewSource(item)
      ? run
      : undefined;
  const approved = item.approvedClaims?.length || current?.approved || 0;
  if (approved)
    return { state: "view", label: plural(approved), action: "View" };
  if (current?.pending)
    return { state: "review", label: "Claims need review", action: "Review" };
  return {
    state: "create",
    label:
      run?.state === "failed"
        ? claimsRunLabel(run)
        : current
          ? "No claims found"
          : "No claims yet",
    action: run?.state === "failed" || current ? "Try again" : "Create",
  };
}
