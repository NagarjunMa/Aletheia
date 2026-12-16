import { describe, expect, it } from "vitest";
import { candidateProfileInputSchema } from "@/lib/candidate-profile/schema";
import { prepareFactReview } from "@/lib/candidate-profile/fact-review";
import {
  MAX_AUTO_CLAIM_STATEMENT,
  type ApprovedClaim,
} from "@/lib/candidate-profile/claims";
import type { CandidateEvidenceRecord } from "@/lib/candidate-profile/service";
import type { CandidateGroundingData } from "../domain/candidate-context.types";
import { collectReviewedEvidence } from "@/modules/grounding/application/reviewed-draft";
import { buildOutreachGroundingContext } from "@/modules/outreach/application/build-outreach-grounding-context";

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

// Automatic claims may store a statement of up to 400 characters. It must
// travel whole or not at all: never truncated to fit a channel.
const longStatement =
  "I built and maintained evaluation harnesses for AI agents that answer employee questions from internal policy documentation, covering retrieval accuracy, citation checks and regressions, for a prototype used only by the internal policy team, measured on a simulated question set and not on production traffic, and only while the retrieval index was rebuilt nightly from the approved policy sources.";
const longClaim: ApprovedClaim = {
  id: LONG,
  shortId: LONG_SHORT,
  statement: longStatement,
  kind: "action",
};

describe("a 400-character claim statement downstream", () => {
  it("is within the automatic bound and over both LinkedIn note limits", () => {
    expect(longStatement.length).toBeGreaterThan(300);
    expect(longStatement.length).toBeLessThanOrEqual(MAX_AUTO_CLAIM_STATEMENT);
  });

  it("reaches the reviewed-draft ledger whole", () => {
    const { facts } = collectReviewedEvidence(
      candidate([claimed([longClaim, citationClaim])]),
    );
    expect(facts.map(({ id, content }) => [id, content])).toEqual([
      [fact(LONG), longStatement],
      [fact(BARE), citationClaim.statement],
    ]);
  });

  it.each(["cold_email", "linkedin_inmail"] as const)(
    "is offered whole for %s",
    (category) => {
      expect(
        candidateAtoms(outreach([claimed([longClaim])], category)),
      ).toEqual([[fact(LONG), longStatement]]);
    },
  );

  it.each([undefined, 200] as const)(
    "is not chosen for a LinkedIn note (limit %s) and is never truncated",
    (limit) => {
      const alone = candidateAtoms(
        outreach([claimed([longClaim])], "linkedin_connection", limit),
      );
      expect(alone).toEqual([]);
      const withShorter = candidateAtoms(
        outreach(
          [claimed([longClaim, evalClaim])],
          "linkedin_connection",
          limit,
        ),
      );
      for (const [, content] of withShorter)
        expect([evalClaim.statement, evalClaim.shortStatement]).toContain(
          content,
        );
      expect(withShorter.length).toBeGreaterThan(0);
    },
  );
});
