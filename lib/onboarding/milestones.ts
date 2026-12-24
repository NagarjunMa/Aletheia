/** Which milestones are confirmed to the user, where, and in which words. */

import type { ResumeAvailability } from "@/lib/candidate-profile/resume-availability";

/** `unavailable` may work on a second try; `other` will not. */
export type ClaimsFailureReason = "daily_limit" | "unavailable" | "other";

export type Milestone =
  | {
      kind: "resume_uploaded";
      fileLabel: string;
      availability: ResumeAvailability;
    }
  | { kind: "resume_primary_set"; label: string }
  | { kind: "resume_facts_reviewed"; count: number }
  | { kind: "profile_saved"; section: string }
  | {
      kind: "project_saved";
      evidenceId: string;
      title: string;
      confirmed: boolean;
    }
  | {
      kind: "project_confirmed";
      evidenceId: string;
      title: string;
      claimsStarting: boolean;
    }
  | { kind: "project_deleted"; evidenceId: string; title: string }
  | { kind: "claims_started"; evidenceId: string; title: string }
  | {
      kind: "claims_ready";
      evidenceId: string;
      title: string;
      approved: number;
      pending: number;
      replaced: number;
      shortCount: number;
      preview: string[];
    }
  | {
      kind: "claims_review_needed";
      evidenceId: string;
      title: string;
      pending: number;
    }
  | { kind: "claims_none_found"; evidenceId: string; title: string }
  | {
      kind: "claims_failed";
      evidenceId: string;
      title: string;
      reason: ClaimsFailureReason;
    }
  | {
      kind: "claims_bulk_done";
      /** Projects that now have newly approved claims. */
      projects: number;
      approved: number;
      needReview: number;
      noneFound: number;
      failed: number;
      limitReached: boolean;
    }
  | { kind: "understanding_ready"; sources: number }
  | { kind: "understanding_failed"; failed: number; limitReached: boolean }
  | {
      kind: "setup_step_done";
      stepTitle: string;
      completed: number;
      total: number;
    }
  | { kind: "setup_complete" };

export type Notification = {
  surface: "toast" | "dialog";
  tone: "success" | "info" | "warning" | "error";
  title: string;
  body: string;
  /** Statements quoted from the user's own claims. */
  preview?: string[];
  notes?: string[];
  /** `target` is a path, or a `name:id` command the page handles. */
  action?: { label: string; target: string };
  /** `null` stays until the user dismisses it. */
  autoDismissMs: number | null;
  /** A newer notification with the same key takes this one's place. */
  replaceKey?: string;
};

const MAX_PREVIEW = 3;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const verb = (n: number, one: string, many: string) => (n === 1 ? one : many);

const claimsKey = (evidenceId: string) => `claims:${evidenceId}`;
const UNDERSTANDING_KEY = "understanding";
const creatingClaims = (title: string) =>
  `Creating claims for “${title}”. This takes about 20 seconds.`;

export function notificationFor(m: Milestone): Notification {
  switch (m.kind) {
    case "resume_uploaded":
      return {
        surface: "toast",
        tone: "success",
        title: "Résumé uploaded",
        body: `${m.fileLabel} is saved. ${
          m.availability.available
            ? "Review which lines can be used as facts."
            : m.availability.message
        }`,
        ...(m.availability.available && {
          action: { label: "Review résumé", target: "/dashboard#evidence" },
        }),
        // A reason it cannot be used stays until it has been read.
        autoDismissMs: m.availability.available ? 6000 : null,
      };
    case "resume_primary_set":
      return {
        surface: "toast",
        tone: "success",
        title: "Primary résumé updated",
        body: `${m.label} is now your primary résumé.`,
        autoDismissMs: 5000,
      };
    case "resume_facts_reviewed":
      return {
        surface: "toast",
        tone: "success",
        title: "Résumé facts saved",
        body: `${count(m.count, "fact")} can now be used in drafts.`,
        autoDismissMs: 5000,
      };
    case "profile_saved":
      return {
        surface: "toast",
        tone: "success",
        title: `${m.section} saved`,
        body: "",
        autoDismissMs: 4000,
      };
    case "project_saved":
      return m.confirmed
        ? {
            surface: "toast",
            tone: "success",
            title: "Project saved",
            body: `Your changes to “${m.title}” are saved.`,
            autoDismissMs: 5000,
          }
        : {
            surface: "toast",
            tone: "info",
            title: "Project saved as a draft",
            body: `Review the facts in “${m.title}” to confirm it.`,
            action: { label: "Review facts", target: `facts:${m.evidenceId}` },
            autoDismissMs: 6000,
            replaceKey: claimsKey(m.evidenceId),
          };
    case "project_confirmed":
      return {
        surface: "toast",
        tone: m.claimsStarting ? "info" : "success",
        title: "Project confirmed",
        body: m.claimsStarting
          ? creatingClaims(m.title)
          : `You confirmed that “${m.title}” is accurate.`,
        autoDismissMs: m.claimsStarting ? null : 5000,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "project_deleted":
      // Also clears a claims notification that no longer has a project.
      return {
        surface: "toast",
        tone: "success",
        title: "Project deleted",
        body: `“${m.title}” was deleted.`,
        autoDismissMs: 5000,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "claims_started":
      return {
        surface: "toast",
        tone: "info",
        title: "Creating claims",
        body: creatingClaims(m.title),
        autoDismissMs: null,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "claims_ready": {
      const notes = [
        m.shortCount > 0 &&
          `${m.shortCount} ${verb(m.shortCount, "has", "have")} a short version for 200-character notes.`,
        m.replaced > 0 &&
          `${verb(m.approved, "It replaces", "They replace")} ${count(m.replaced, "earlier claim")}.`,
        m.pending > 0 &&
          `${m.pending} more ${verb(m.pending, "needs", "need")} your review.`,
      ].filter((note) => note !== false);
      return {
        surface: "dialog",
        tone: "success",
        title: `Claims are ready for “${m.title}”`,
        body: `${count(m.approved, "claim")} ${verb(m.approved, "was", "were")} created from this project and approved automatically. Notes and answers can now use ${verb(m.approved, "it", "them")}.`,
        preview: m.preview.slice(0, MAX_PREVIEW),
        notes,
        action: { label: "View claims", target: `claims:${m.evidenceId}` },
        autoDismissMs: null,
        replaceKey: claimsKey(m.evidenceId),
      };
    }
    case "claims_review_needed":
      return {
        surface: "dialog",
        tone: "warning",
        title: `Claims for “${m.title}” need your review`,
        body: `${count(m.pending, "claim")} could not be checked automatically. ${verb(m.pending, "Approve it if it is accurate.", "Approve the ones that are accurate.")}`,
        action: { label: "Review claims", target: `claims:${m.evidenceId}` },
        autoDismissMs: null,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "claims_none_found":
      return {
        surface: "toast",
        tone: "warning",
        title: `No new claims for “${m.title}”`,
        body: "Nothing in this project could be turned into a new claim. Adding specific actions or outcomes helps.",
        autoDismissMs: null,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "claims_failed":
      return {
        surface: "toast",
        tone: "error",
        title: `Claims were not created for “${m.title}”`,
        ...(m.reason === "daily_limit"
          ? { body: "You’ve reached today’s limit. Try again tomorrow." }
          : m.reason === "unavailable"
            ? {
                body: "Try again from the project.",
                action: { label: "Try again", target: `retry:${m.evidenceId}` },
              }
            : { body: "Reload the page, then check the project’s claims." }),
        autoDismissMs: null,
        replaceKey: claimsKey(m.evidenceId),
      };
    case "understanding_ready":
      return {
        surface: "toast",
        tone: "success",
        title: "Your information is ready to use",
        body: `${count(m.sources, "source")} ${verb(m.sources, "was", "were")} read. Application answers can now draw on ${verb(m.sources, "it", "them")}.`,
        autoDismissMs: 6000,
        replaceKey: UNDERSTANDING_KEY,
      };
    case "understanding_failed":
      return {
        surface: "toast",
        tone: "error",
        title: `${count(m.failed, "source")} could not be read`,
        ...(m.limitReached
          ? { body: "You’ve reached today’s limit. Try again tomorrow." }
          : {
              body: "Nothing was lost. Try again from the dashboard.",
              action: { label: "Try again", target: "understanding" },
            }),
        autoDismissMs: null,
        replaceKey: UNDERSTANDING_KEY,
      };
    case "claims_bulk_done": {
      const notes = [
        m.needReview > 0 &&
          `${count(m.needReview, "project")} ${verb(m.needReview, "has", "have")} claims that need your review.`,
        m.noneFound > 0 &&
          `No new claims were found for ${count(m.noneFound, "project")}.`,
        m.failed > 0 &&
          `Claims could not be created for ${count(m.failed, "project")}.`,
        m.limitReached && "You’ve reached today’s limit. Try again tomorrow.",
      ].filter((note) => note !== false);
      return {
        surface: "dialog",
        tone: m.needReview || m.noneFound || m.failed ? "warning" : "success",
        title: m.projects
          ? `Claims created for ${count(m.projects, "project")}`
          : "No claims were approved",
        body: m.projects ? `${count(m.approved, "claim")} approved.` : "",
        notes,
        action: { label: "View projects", target: "projects" },
        autoDismissMs: null,
      };
    }
    case "setup_step_done":
      return {
        surface: "toast",
        tone: "success",
        title: `Step ${m.completed} of ${m.total} done: ${m.stepTitle}`,
        body: "",
        autoDismissMs: 5000,
      };
    case "setup_complete":
      return {
        surface: "dialog",
        tone: "success",
        title: "You’re set up",
        body: "Every setup step is done. Open a LinkedIn profile to write your next note.",
        autoDismissMs: null,
      };
  }
}

export type ClaimsRunResult = {
  evidenceId: string;
  title: string;
} & (
  | {
      ok: true;
      approved: number;
      pending: number;
      replaced: number;
      claims: readonly {
        statement: string;
        shortStatement: string | null;
        approved: boolean;
        userEdited: boolean;
      }[];
    }
  | { ok: false; reason: ClaimsFailureReason }
);

const RETRYABLE = new Set([
  "CLAIMS_UNAVAILABLE",
  "CLAIMS_EXTRACTION_FAILED",
  "CLAIMS_SAVE_FAILED",
]);

export function claimsFailureReason(code?: string): ClaimsFailureReason {
  if (code === "CLAIMS_DAILY_LIMIT") return "daily_limit";
  return code === undefined || RETRYABLE.has(code) ? "unavailable" : "other";
}

/** One milestone per project, or a single summary for a bulk run. */
export function claimsRunMilestones(
  results: readonly ClaimsRunResult[],
  bulk: boolean,
): Milestone[] {
  if (bulk) {
    const done = results.filter((result) => result.ok);
    return results.length
      ? [
          {
            kind: "claims_bulk_done",
            projects: done.filter(({ approved }) => approved > 0).length,
            approved: done.reduce((sum, { approved }) => sum + approved, 0),
            needReview: done.filter(({ pending }) => pending > 0).length,
            noneFound: done.filter(
              ({ approved, pending }) => !approved && !pending,
            ).length,
            failed: results.length - done.length,
            limitReached: results.some(
              (result) => !result.ok && result.reason === "daily_limit",
            ),
          },
        ]
      : [];
  }
  return results.map((result): Milestone => {
    const { evidenceId, title } = result;
    if (!result.ok)
      return {
        kind: "claims_failed",
        evidenceId,
        title,
        reason: result.reason,
      };
    const { approved, pending, replaced } = result;
    if (!approved)
      return pending
        ? { kind: "claims_review_needed", evidenceId, title, pending }
        : { kind: "claims_none_found", evidenceId, title };
    // The result also lists claims the user edited earlier; those are not new.
    const created = result.claims.filter(
      (claim) => claim.approved && !claim.userEdited,
    );
    return {
      kind: "claims_ready",
      evidenceId,
      title,
      approved,
      pending,
      replaced,
      shortCount: created.filter(({ shortStatement }) => shortStatement).length,
      preview: created.map(({ statement }) => statement),
    };
  });
}

/**
 * The milestone for setup steps finished since `before`. `null` before means
 * the first look at this page, which confirms nothing.
 */
export function setupMilestone(
  before: readonly string[] | null,
  guide: {
    steps: readonly { id: string; title: string; status: string }[];
    completed: number;
    total: number;
    allDone: boolean;
  },
): Milestone | null {
  if (!before) return null;
  const latest = guide.steps
    .filter(({ id, status }) => status === "done" && !before.includes(id))
    .at(-1);
  if (!latest) return null;
  if (guide.allDone) return { kind: "setup_complete" };
  return {
    kind: "setup_step_done",
    stepTitle: latest.title,
    completed: guide.completed,
    total: guide.total,
  };
}
