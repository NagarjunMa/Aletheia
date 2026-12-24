import { describe, expect, it } from "vitest";
import type { ResumeAvailability } from "@/lib/candidate-profile/resume-availability";
import {
  claimsFailureReason,
  claimsRunMilestones,
  notificationFor,
  setupMilestone,
  type ClaimsRunResult,
  type Milestone,
} from "./milestones";

const project = { evidenceId: "e1", title: "Policy agent" };
const ready = {
  kind: "claims_ready",
  ...project,
  approved: 2,
  pending: 0,
  replaced: 0,
  shortCount: 0,
  preview: [],
} as const;
const bulk = {
  kind: "claims_bulk_done",
  projects: 2,
  approved: 9,
  needReview: 0,
  noneFound: 0,
  failed: 0,
  limitReached: false,
} as const;

const every: Milestone[] = [
  {
    kind: "resume_uploaded",
    fileLabel: "cv.pdf",
    availability: { available: true },
  },
  { kind: "resume_primary_set", label: "cv.pdf" },
  { kind: "resume_facts_reviewed", count: 2 },
  { kind: "profile_saved", section: "Current work" },
  { kind: "project_saved", ...project, confirmed: false },
  { kind: "project_confirmed", ...project, claimsStarting: true },
  { kind: "project_deleted", ...project },
  { kind: "claims_started", ...project },
  { ...ready, preview: [] },
  { kind: "claims_review_needed", ...project, pending: 2 },
  { kind: "claims_none_found", ...project },
  { kind: "claims_failed", ...project, reason: "other" },
  bulk,
  { kind: "understanding_ready", sources: 3 },
  { kind: "understanding_failed", failed: 1, limitReached: false },
  { kind: "setup_step_done", stepTitle: "Add", completed: 1, total: 5 },
  { kind: "setup_complete" },
];

describe("notificationFor", () => {
  it.each(every)("maps $kind to a titled notification", (milestone) => {
    const { title, surface } = notificationFor(milestone);
    expect(title).toBeTruthy();
    expect(["toast", "dialog"]).toContain(surface);
  });

  it.each(every.filter((m) => "evidenceId" in m))(
    "names the project for $kind",
    (milestone) => {
      const { title, body } = notificationFor(milestone);
      expect(title + body).toContain("“Policy agent”");
    },
  );

  it("uses singular and plural claim copy", () => {
    expect(notificationFor({ ...ready, preview: [] }).body).toContain(
      "2 claims were created",
    );
    const one = notificationFor({
      ...ready,
      preview: [],
      approved: 1,
      replaced: 1,
      shortCount: 1,
      pending: 1,
    });
    expect(one.body).toContain("1 claim was created");
    expect(one.notes).toEqual([
      "1 has a short version for 200-character notes.",
      "It replaces 1 earlier claim.",
      "1 more needs your review.",
    ]);
  });

  it("shows at most three preview statements", () => {
    expect(
      notificationFor({ ...ready, preview: ["a", "b", "c", "d"] }).preview,
    ).toEqual(["a", "b", "c"]);
  });

  it("offers a retry only when it can work", () => {
    const failed = (reason: "daily_limit" | "unavailable" | "other") =>
      notificationFor({ kind: "claims_failed", ...project, reason });
    expect(failed("daily_limit").body).toContain("tomorrow");
    expect(failed("daily_limit").action).toBeUndefined();
    expect(failed("other").action).toBeUndefined();
    expect(failed("unavailable").action?.target).toBe("retry:e1");
    expect(failed("unavailable").autoDismissMs).toBeNull();
  });

  it("keeps the progress toast until a result with the same key", () => {
    const started = notificationFor({
      kind: "project_confirmed",
      ...project,
      claimsStarting: true,
    });
    expect(started.autoDismissMs).toBeNull();
    expect(started.replaceKey).toBe(
      notificationFor({ ...ready, preview: [] }).replaceKey,
    );
  });

  it("offers résumé review only when the résumé can be reviewed", () => {
    const upload = (availability: ResumeAvailability) =>
      notificationFor({
        kind: "resume_uploaded",
        fileLabel: "cv",
        availability,
      });
    expect(upload({ available: true }).action).toBeDefined();
    const blocked = upload({ available: false, message: "Too long." });
    expect(blocked.action).toBeUndefined();
    expect(blocked.body).toBe("cv is saved. Too long.");
    // The reason needs more reading time than a timed toast gives.
    expect(blocked.autoDismissMs).toBeNull();
  });

  it("does not report a bulk run without approvals as created", () => {
    const result = notificationFor({
      ...bulk,
      projects: 0,
      approved: 0,
      failed: 2,
      limitReached: true,
    });
    expect(result.title).toBe("No claims were approved");
    expect(result.tone).toBe("warning");
    expect(result.notes).toEqual([
      "Claims could not be created for 2 projects.",
      "You’ve reached today’s limit. Try again tomorrow.",
    ]);
  });
});

describe("claimsRunMilestones", () => {
  const claim = (statement: string, extra = {}) => ({
    statement,
    shortStatement: null,
    approved: true,
    userEdited: false,
    ...extra,
  });
  const done = (extra = {}): ClaimsRunResult => ({
    ...project,
    ok: true,
    approved: 2,
    pending: 0,
    replaced: 0,
    claims: [
      claim("Mine", { userEdited: true, shortStatement: "M" }),
      claim("First", { shortStatement: "F" }),
      claim("Waiting", { approved: false }),
      claim("Second"),
    ],
    ...extra,
  });

  it("previews only the claims this run approved", () => {
    expect(claimsRunMilestones([done()], false)).toEqual([
      { ...ready, shortCount: 1, preview: ["First", "Second"] },
    ]);
  });

  it("separates review, nothing found and failure", () => {
    const kinds = claimsRunMilestones(
      [
        done({ approved: 0, pending: 3 }),
        done({ approved: 0 }),
        { ...project, ok: false, reason: "other" },
      ],
      false,
    ).map(({ kind }) => kind);
    expect(kinds).toEqual([
      "claims_review_needed",
      "claims_none_found",
      "claims_failed",
    ]);
  });

  it("reports a bulk run once", () => {
    expect(
      claimsRunMilestones(
        [
          done({ pending: 1 }),
          done({ approved: 0 }),
          { ...project, ok: false, reason: "other" },
        ],
        true,
      ),
    ).toEqual([
      {
        kind: "claims_bulk_done",
        projects: 1,
        approved: 2,
        needReview: 1,
        noneFound: 1,
        failed: 1,
        limitReached: false,
      },
    ]);
    expect(claimsRunMilestones([], true)).toEqual([]);
  });

  it("maps action codes to reasons", () => {
    expect(claimsFailureReason("CLAIMS_DAILY_LIMIT")).toBe("daily_limit");
    expect(claimsFailureReason("CLAIMS_UNAVAILABLE")).toBe("unavailable");
    expect(claimsFailureReason()).toBe("unavailable");
    expect(claimsFailureReason("CLAIMS_SAVE_FAILED")).toBe("unavailable");
    expect(claimsFailureReason("AUTH_REQUIRED")).toBe("other");
  });
});

describe("setupMilestone", () => {
  const guide = (...done: string[]) => {
    const steps = ["resume", "project"].map((id) => ({
      id,
      title: `Do ${id}`,
      status: done.includes(id) ? "done" : "todo",
    }));
    return {
      steps,
      completed: done.length,
      total: 2,
      allDone: done.length === 2,
    };
  };

  it("confirms nothing on the first look or without progress", () => {
    expect(setupMilestone(null, guide("resume"))).toBeNull();
    expect(setupMilestone(["resume"], guide("resume"))).toBeNull();
    expect(setupMilestone(["resume"], guide())).toBeNull();
  });

  it("names the finished step, then the finished setup", () => {
    expect(setupMilestone([], guide("project"))).toEqual({
      kind: "setup_step_done",
      stepTitle: "Do project",
      completed: 1,
      total: 2,
    });
    expect(setupMilestone(["project"], guide("resume", "project"))).toEqual({
      kind: "setup_complete",
    });
  });
});

describe("understanding notifications", () => {
  it("confirms readiness with a count and closes by itself", () => {
    const ready = notificationFor({ kind: "understanding_ready", sources: 1 });
    expect(ready).toMatchObject({ surface: "toast", tone: "success" });
    expect(ready.body).toContain("1 source was read");
    expect(ready.autoDismissMs).not.toBeNull();
    expect(
      notificationFor({ kind: "understanding_ready", sources: 3 }).body,
    ).toContain("3 sources were read");
  });

  it("offers a retry unless the daily limit was reached", () => {
    const failed = (limitReached: boolean) =>
      notificationFor({
        kind: "understanding_failed",
        failed: 2,
        limitReached,
      });
    expect(failed(false).title).toBe("2 sources could not be read");
    expect(failed(false).action?.target).toBe("understanding");
    expect(failed(true).action).toBeUndefined();
    expect(failed(true).body).toContain("tomorrow");
    expect(failed(false).replaceKey).toBe(
      notificationFor({ kind: "understanding_ready", sources: 1 }).replaceKey,
    );
  });
});
