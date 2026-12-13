import { describe, expect, it } from "vitest";
import { candidateProfileInputSchema } from "@/lib/candidate-profile/schema";
import { prepareFactReview } from "@/lib/candidate-profile/fact-review";
import { reviewedResumeClaimEvidence } from "@/lib/candidate-profile/resume-fact-review";
import type { ApprovedClaim } from "@/lib/candidate-profile/claims";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import type { CandidateGroundingData } from "../domain/candidate-context.types";
import { collectReviewedEvidence } from "@/modules/grounding/application/reviewed-draft";
import { buildOutreachGroundingContext } from "@/modules/outreach/application/build-outreach-grounding-context";
import { buildYcGroundingContext } from "@/modules/application-answer/application/build-yc-grounding-context";

const V1_FACT_ID = "11111111-1111-4111-8111-111111111111";
const LONG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LONG_SHORT = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const BARE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const BARE_SHORT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const evalClaim: ApprovedClaim = {
  id: LONG,
  shortId: LONG_SHORT,
  statement:
    "I built evaluation harnesses for AI agents that answer from policy documentation.",
  shortStatement: "I evaluated policy documentation AI agents.",
  kind: "action",
};
const citationClaim: ApprovedClaim = {
  id: BARE,
  shortId: BARE_SHORT,
  statement: "I cut citation errors in agent answers from 14% to 3%.",
  kind: "outcome",
};

/** A confirmed project whose v1 review is current for its saved fields. */
function project(
  overrides: Partial<CandidateEvidenceRecord> = {},
): CandidateEvidenceRecord {
  const entry: CandidateEvidenceRecord = {
    id: "policy-agents",
    kind: "technical_project",
    title: "Policy documentation agents",
    context: "",
    actions:
      "Built evaluation harnesses for AI agents that answer from policy documentation.",
    outcome: "Citation errors fell from 14% to 3%.",
    metrics: [],
    skills: [],
    links: [],
    confirmed: true,
    sortOrder: 0,
    ...overrides,
  };
  return {
    ...entry,
    factReview: prepareFactReview(entry, [
      {
        id: V1_FACT_ID,
        kind: "action",
        excerpt: entry.actions,
        confirmed: true,
      },
    ]),
  };
}
/** Same project, edited after its v1 review, with approved claims. */
function claimed(claims: ApprovedClaim[]): CandidateEvidenceRecord {
  return {
    ...project(),
    actions:
      "Built and maintained evaluation harnesses for AI agents that answer from policy documentation.",
    approvedClaims: claims,
  };
}
function candidate(
  entries: CandidateEvidenceRecord[],
  excludedClaims: string[] = [],
): CandidateGroundingData {
  return {
    identity: { fullName: "Synthetic", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({
      currentRole: "Engineer",
      excludedClaims,
    }),
    confirmedEvidence: entries,
    resume: { text: "", source: "none" },
  };
}
const candidateAtoms = (context: {
  atomicSources?: { id: string; scope: string; content: string }[];
}) =>
  (context.atomicSources ?? [])
    .filter(({ scope }) => scope === "candidate")
    .map(({ id, content }) => [id, content]);
const fact = (id: string) => `evidence:policy-agents.fact.${id}`;

function outreach(
  entries: CandidateEvidenceRecord[],
  category: "linkedin_connection" | "cold_email" | "linkedin_inmail",
  connectionNoteLimit?: 200,
) {
  return buildOutreachGroundingContext({
    candidate: candidate(entries),
    target: {
      category,
      profileMarkdown: "Engineering Manager working on AI.",
      jobDescription:
        category === "linkedin_connection"
          ? "Build AI agents grounded in policy documentation.\n\nThe AI agents policy documentation team at Example is hiring Engineers!"
          : "Build AI agents grounded in policy documentation.",
      conversationContext: "",
      ...(connectionNoteLimit ? { connectionNoteLimit } : {}),
    },
  });
}

describe("approved claims reach the reviewed-draft ledger", () => {
  it("delivers one fact per claim and short form, ignoring a stale v1 review", () => {
    const { facts, sources } = collectReviewedEvidence(
      candidate([claimed([evalClaim, citationClaim])]),
    );
    expect(
      facts.map(({ id, rootId, content }) => ({ id, rootId, content })),
    ).toEqual([
      {
        id: fact(LONG),
        rootId: "evidence:policy-agents",
        content: evalClaim.statement,
      },
      {
        id: fact(LONG_SHORT),
        rootId: "evidence:policy-agents",
        content: evalClaim.shortStatement,
      },
      {
        id: fact(BARE),
        rootId: "evidence:policy-agents",
        content: citationClaim.statement,
      },
    ]);
    expect(sources.map(({ id }) => id)).toEqual(["evidence:policy-agents"]);
  });

  it("removes a record whose claim matches an excluded topic", () => {
    const { facts } = collectReviewedEvidence(
      candidate([claimed([evalClaim, citationClaim])], ["citation errors"]),
    );
    expect(facts).toEqual([]);
  });

  it("removes a record whose excluded topic appears only in raw project text", () => {
    const entry = {
      ...claimed([evalClaim]),
      context: "Internal training prototype, not production.",
    };
    expect(collectReviewedEvidence(candidate([entry])).facts).not.toEqual([]);
    const { facts } = collectReviewedEvidence(
      candidate([entry], ["training prototype"]),
    );
    expect(facts).toEqual([]);
  });

  it("keeps v1 whole-field facts when no claims are approved", () => {
    const entry = { ...project(), approvedClaims: [] };
    const { facts } = collectReviewedEvidence(candidate([entry]));
    expect(facts.map(({ id, content }) => [id, content])).toEqual([
      [fact(V1_FACT_ID), entry.actions],
    ]);
  });
});

describe("approved claims reach outreach grounding", () => {
  it.each(["cold_email", "linkedin_inmail"] as const)(
    "offers every claim and short form as a candidate atom for %s",
    (category) => {
      expect(
        candidateAtoms(outreach([claimed([evalClaim])], category)),
      ).toEqual([
        [fact(LONG), evalClaim.statement],
        [fact(LONG_SHORT), evalClaim.shortStatement],
      ]);
    },
  );

  it("selects one winning claim for a LinkedIn note", () => {
    expect(
      candidateAtoms(outreach([claimed([evalClaim])], "linkedin_connection")),
    ).toEqual([[fact(LONG), evalClaim.statement]]);
  });

  // The statement exceeds what a 200-character note can carry.
  const longStatement =
    "I built and maintained evaluation harnesses for AI agents that answer employee questions from internal policy documentation, covering retrieval accuracy, citation checks and regressions.";
  it("uses a paraphrased short form when the statement does not fit a 200-character note", () => {
    const entry = claimed([{ ...evalClaim, statement: longStatement }]);
    expect(
      candidateAtoms(outreach([entry], "linkedin_connection", 200)),
    ).toEqual([[fact(LONG_SHORT), evalClaim.shortStatement]]);
  });

  it("drops a short form that is a fragment of its own statement for LinkedIn only", () => {
    const fragment =
      "I built and maintained evaluation harnesses for AI agents";
    const entry = claimed([
      { ...evalClaim, statement: longStatement, shortStatement: fragment },
    ]);
    // The longer reviewed excerpt qualifies the fragment, so LinkedIn removes it.
    expect(
      candidateAtoms(outreach([entry], "linkedin_connection", 200)),
    ).toEqual([]);
    expect(candidateAtoms(outreach([entry], "cold_email"))).toEqual([
      [fact(LONG), longStatement],
      [fact(LONG_SHORT), fragment],
    ]);
  });
});

describe("approved résumé claims reach application answers", () => {
  it("makes a résumé claim a ready reviewed candidate fact", () => {
    const resumeClaim: ApprovedClaim = {
      id: BARE,
      shortId: BARE_SHORT,
      statement: "I migrated order data from MySQL to PostgreSQL.",
      kind: "action",
    };
    const result = buildYcGroundingContext({
      candidate: {
        ...candidate(reviewedResumeClaimEvidence([resumeClaim])),
        resume: { text: "", source: "user_resumes" },
      },
      question: "Describe a PostgreSQL data migration you led.",
      jobDescription: "Lead PostgreSQL data migration projects.",
    });
    expect(result.readiness.ready).toBe(true);
    expect(candidateAtoms(result)).toEqual([
      [`evidence:resume-claims.fact.${BARE}`, resumeClaim.statement],
    ]);
  });
});
