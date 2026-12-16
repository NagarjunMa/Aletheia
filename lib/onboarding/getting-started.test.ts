import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  LINKEDIN_BASIC_CONNECTION_MAX_CHARACTERS,
  LINKEDIN_CONNECTION_MAX_CHARACTERS,
} from "@/lib/ai/output-constraints";
import { MAX_FACT_EXCERPT } from "@/lib/candidate-profile/fact-review";
import { MAX_EVIDENCE_TITLE } from "@/lib/candidate-profile/schema";
import { dashboardFixture } from "@/__tests__/helpers/dashboard-fixtures";
import {
  gettingStartedInput,
  gettingStartedSteps,
  LINKEDIN_JOB_POST_MAX_CHARACTERS,
  type GettingStartedInput,
} from "./getting-started";

const none: GettingStartedInput = {
  hasPrimaryResume: false,
  confirmedProjects: 0,
  projectsWithClaims: 0,
  claims: "auto",
  extensionSeen: false,
  generatedDrafts: 0,
};
const everything: GettingStartedInput = {
  hasPrimaryResume: true,
  confirmedProjects: 2,
  projectsWithClaims: 1,
  claims: "auto",
  extensionSeen: true,
  generatedDrafts: 1,
};
const statuses = (input: GettingStartedInput) =>
  gettingStartedSteps(input).steps.map(({ id, status }) => `${id}:${status}`);
const step = (input: GettingStartedInput, id: string) =>
  gettingStartedSteps(input).steps.find((entry) => entry.id === id)!;

describe("gettingStartedSteps", () => {
  it("marks the first unfinished step current for a new user", () => {
    expect(statuses(none)).toEqual([
      "resume:current",
      "project:todo",
      "claims:todo",
      "extension:todo",
      "first_note:todo",
    ]);
    expect(gettingStartedSteps(none)).toMatchObject({
      completed: 0,
      total: 5,
      allDone: false,
    });
  });

  it("ticks each step from its own signal and moves current forward", () => {
    expect(statuses({ ...none, hasPrimaryResume: true })).toEqual([
      "resume:done",
      "project:current",
      "claims:todo",
      "extension:todo",
      "first_note:todo",
    ]);
    expect(statuses({ ...none, extensionSeen: true })).toEqual([
      "resume:current",
      "project:todo",
      "claims:todo",
      "extension:done",
      "first_note:todo",
    ]);
    expect(statuses({ ...everything, projectsWithClaims: 0 })).toEqual([
      "resume:done",
      "project:done",
      "claims:current",
      "extension:done",
      "first_note:done",
    ]);
  });

  it("shows partial project progress and needs two projects", () => {
    const one = { ...none, confirmedProjects: 1 };
    expect(step(one, "project").title).toContain("1 of 2");
    expect(step(one, "project").status).not.toBe("done");
    expect(step(none, "project").title).not.toContain("of 2");
  });

  it("does not finish claims before there are two confirmed projects", () => {
    expect(
      step({ ...everything, confirmedProjects: 1 }, "claims").status,
    ).not.toBe("done");
  });

  it("reports allDone only when every step is done", () => {
    expect(gettingStartedSteps(everything)).toMatchObject({
      completed: 5,
      total: 5,
      allDone: true,
    });
    expect(
      gettingStartedSteps({ ...everything, generatedDrafts: 0 }).allDone,
    ).toBe(false);
  });

  it("describes how claims are made for each flag state", () => {
    expect(step(none, "claims").detail.join(" ")).toMatch(
      /Created automatically/,
    );
    expect(
      step({ ...none, claims: "manual" }, "claims").detail.join(" "),
    ).toMatch(/Suggest claims/);
  });

  it("does not promise that notes use claims only", () => {
    const claims = step(none, "claims");
    expect(claims.why).toContain("facts you have approved");
    expect(claims.detail.join(" ")).not.toContain("is used for");
  });

  it("leaves out the claims step when claims are switched off", () => {
    const off = gettingStartedSteps({
      ...everything,
      claims: "off",
      projectsWithClaims: 0,
    });
    expect(off.steps.map(({ id }) => id)).not.toContain("claims");
    expect(off).toMatchObject({ total: 4, completed: 4, allDone: true });
  });

  it("builds limits in the copy from the shared constants", () => {
    const project = step(none, "project").detail.join(" ");
    expect(project).toContain(String(MAX_FACT_EXCERPT));
    expect(project).toContain(String(MAX_EVIDENCE_TITLE));
    const note = step(none, "first_note").detail.join(" ");
    expect(note).toContain(String(LINKEDIN_BASIC_CONNECTION_MAX_CHARACTERS));
    expect(note).toContain(String(LINKEDIN_CONNECTION_MAX_CHARACTERS));
    expect(note).toContain(
      LINKEDIN_JOB_POST_MAX_CHARACTERS.toLocaleString("en-US"),
    );
    expect(step(none, "resume").detail.join(" ")).toContain("5 MB");
  });

  it("matches the job post limit the extension enforces", () => {
    const popup = readFileSync(
      "ascendia-extension/popup/popup-core.js",
      "utf8",
    );
    expect(popup).toContain(
      `contextMaxLength: isFollowUp ? 12000 : ${LINKEDIN_JOB_POST_MAX_CHARACTERS},`,
    );
  });
});

describe("gettingStartedInput", () => {
  const evidence = dashboardFixture().application!.evidence;
  const base = {
    hasPrimaryResume: true,
    evidence,
    claims: "auto" as const,
    savedDrafts: 0,
    successfulRequests: 0,
  };

  it("counts only confirmed projects that have reviewed facts", () => {
    expect(gettingStartedInput(base).confirmedProjects).toBe(2);
    expect(
      gettingStartedInput({
        ...base,
        evidence: evidence.map(({ factReview: _facts, ...item }) => item),
      }).confirmedProjects,
    ).toBe(0);
  });

  it("counts projects with approved claims", () => {
    expect(gettingStartedInput(base).projectsWithClaims).toBe(0);
    expect(
      gettingStartedInput({
        ...base,
        evidence: evidence.map((item) => ({
          ...item,
          approvedClaims: [{} as never],
        })),
      }).projectsWithClaims,
    ).toBe(2);
  });

  it("treats any successful generation as extension seen", () => {
    expect(gettingStartedInput(base).extensionSeen).toBe(false);
    expect(
      gettingStartedInput({ ...base, successfulRequests: 3 }),
    ).toMatchObject({ extensionSeen: true, generatedDrafts: 3 });
    expect(gettingStartedInput({ ...base, savedDrafts: 1 }).extensionSeen).toBe(
      true,
    );
  });
});
