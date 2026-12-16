import { afterEach, expect, it, vi } from "vitest";
import {
  candidateEvidenceInputSchema,
  candidateProfileInputSchema,
} from "@/lib/candidate-profile/schema";
import { prepareOutreachGroundingContext } from "@/modules/outreach/application/prepare-outreach-grounding-context";
import { prepareYcGroundingContext } from "@/modules/application-answer/application/prepare-yc-grounding-context";
import type { CandidateGroundingData } from "../domain/candidate-context.types";

// Automatic claims on ten projects give up to 240 facts; a request accepts 48. All data invented.
const KAFKA = "I built a Kafka streaming pipeline for ticket scans.";
const candidate: CandidateGroundingData = {
  identity: { fullName: "Dana Sample", linkedinUrl: "" },
  profile: candidateProfileInputSchema.parse({}),
  resume: { text: "", source: "none" },
  confirmedEvidence: Array.from({ length: 10 }, (_, p) => ({
    ...candidateEvidenceInputSchema.parse({
      title: `System ${p}`,
      kind: "technical_project",
      actions: `I worked on system ${p}.`,
      confirmed: true,
    }),
    id: `project-${p}`,
    sortOrder: p,
    approvedClaims: Array.from({ length: 12 }, (_, c) => ({
      id: `claim-${p}-${c}`,
      shortId: `short-${p}-${c}`,
      kind: "action" as const,
      statement:
        p === 9 && c === 11
          ? KAFKA
          : `I tidied cupboard ${c} in building ${p}.`,
      shortStatement: `Tidied cupboard ${c} of ${p}.`,
    })),
  })),
};
const caller = { userId: "u", email: "d@example.com", accessToken: "t" };
const post = "Data Engineer. Build Kafka streaming pipelines.";

afterEach(() => vi.unstubAllEnvs());

it("drafts outreach from the claims that match the post when a user has too many", async () => {
  vi.stubEnv("REVIEWED_DRAFTS_ENABLED", "true");
  const context = await prepareOutreachGroundingContext(
    {
      caller,
      target: {
        category: "linkedin_connection",
        profileMarkdown: "Engineering manager.",
        jobDescription: post,
        conversationContext: "",
      },
    },
    { loadCandidateData: async () => candidate, recordGrounding: vi.fn() },
  );
  const facts = context.reviewedEvidence!.facts.map(({ content }) => content);
  expect(facts.length).toBeLessThanOrEqual(48);
  expect(facts).toContain(KAFKA);
});

it("answers an application question from the claims that match it", async () => {
  vi.stubEnv("REVIEWED_DRAFTS_ENABLED", "true");
  const context = await prepareYcGroundingContext(
    {
      caller,
      question: "Describe a Kafka streaming system you built.",
      jobDescription: "Data Engineer.",
    },
    { loadCandidateData: async () => candidate, recordGrounding: vi.fn() },
  );
  const facts = context.reviewedEvidence!.facts.map(({ content }) => content);
  expect(facts.length).toBeLessThanOrEqual(48);
  expect(facts).toContain(KAFKA);
});
