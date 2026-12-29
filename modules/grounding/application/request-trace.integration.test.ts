import { describe, expect, it, vi } from "vitest";

// The suite replaces the logger with a silent stub; this file needs the real one, because the
// timeline is built from real log lines written by several modules.
vi.unmock("@/lib/logger");

import {
  candidateEvidenceInputSchema,
  candidateProfileInputSchema,
} from "@/lib/candidate-profile/schema";
import { createLogger } from "@/lib/logger";
import { requestTraceSummary, runWithRequestTrace } from "@/lib/request-trace";
import { runCitedNote, type CitedNoteCall } from "./cited-note-workflow";
import {
  collectReviewedEvidence,
  recheckReviewedEvidence,
} from "./reviewed-draft";

// All data is invented. No test reaches a provider.
const POST = [
  "Data Engineer at Northwind Traders",
  "What you'll do",
  "Build Kafka streaming pipelines for ticket scans.",
].join("\n");
const REQUIREMENT = "Build Kafka streaming pipelines for ticket scans.";
const CLAIM = "Built a Kafka ticket-scan pipeline in a three-month pilot.";
const HIDDEN = "I added onclick=alert(1) to the internal dashboard.";

function evidence() {
  const candidate = {
    identity: { fullName: "Dana Sample", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({}),
    resume: { text: "", source: "none" as const },
    confirmedEvidence: [
      {
        ...candidateEvidenceInputSchema.parse({
          title: "Data platform",
          kind: "technical_project",
          actions: "I worked on the data platform.",
          confirmed: true,
        }),
        id: "platform",
        approvedClaims: [CLAIM, HIDDEN].map((statement, index) => ({
          id: `claim-${index}`,
          shortId: `short-${index}`,
          kind: "action" as const,
          statement,
        })),
      },
    ],
  };
  return {
    ...collectReviewedEvidence(candidate),
    recheck: recheckReviewedEvidence(async () => candidate),
  };
}

const usage = { input_tokens: 10, output_tokens: 5 };
const draft = (opening: string) => (call: CitedNoteCall) => {
  const documents = (
    call.content as { type: string; source?: { data: string } }[]
  ).filter(({ type }) => type === "document");
  const cite = (text: string, quote: string) => ({
    type: "text",
    text: `${text} `,
    citations: [
      {
        type: "char_location",
        cited_text: quote,
        document_index: documents.findIndex(({ source }) =>
          source!.data.includes(quote),
        ),
      },
    ],
  });
  return {
    stop_reason: "end_turn",
    usage,
    content: [cite(opening, REQUIREMENT), cite(CLAIM, CLAIM)],
  };
};

describe("one request, traced across modules with the real logger", () => {
  it("names the rule that stopped a note and what was left out before it was written", async () => {
    const summary = await runWithRequestTrace(async () => {
      const rude = draft("Your damn good Kafka pipelines caught my eye.");
      const replies = [rude, rude];
      await runCitedNote({
        post: POST,
        recipientFirstName: "Cal",
        recipientContext: "Cal Carlisle\nData lead",
        connectionNoteLimit: 300,
        intent: "networking",
        // Built inside the request: one approved claim is left out by a safety rule.
        evidence: evidence(),
        writerTokens: 600,
        deadline: performance.now() + 60_000,
        logger: createLogger("generate-route"),
        admit: (async () => ({ allowed: true })) as never,
        provider: async (call) => replies.shift()!(call) as never,
      }).catch(() => undefined);
      return requestTraceSummary()!;
    });

    // The sanitizer is the first thing that stopped the note; the decision follows from it.
    expect(summary.rootCause).toBe(
      "grounded_output.rejected:OUTPUT_UNSAFE+profanity",
    );
    expect(summary.failures.at(-1)).toMatch(
      /^cited\.note\.decision\(repair\):unsafe_output:sanitizer:profanity$/u,
    );
    // An approved claim never reached the writer, and the timeline says which rule did that.
    expect(summary.contributing).toContain(
      "reviewed_evidence.filtered:sanitizer:event_handler",
    );
    // Both model calls and both decisions are present, in order.
    const order = summary.steps.map((step) => step.split(" ")[1]);
    expect(order.indexOf("reviewed.workflow.step(writer)")).toBeLessThan(
      order.indexOf("reviewed.workflow.step(repair)"),
    );
    expect(
      order.filter((step) => step?.startsWith("cited.note.decision")),
    ).toHaveLength(2);
    // Nothing from the draft or the claims is in the timeline.
    const serialised = JSON.stringify(summary);
    for (const secret of ["damn", "Kafka", "onclick", "alert", "Cal"])
      expect(serialised, secret).not.toContain(secret);
  });
});
