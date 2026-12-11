import { describe, expect, it } from "vitest";
import { evidenceEditorInput } from "./evidence-editor-input";
import { candidateEvidenceInputSchema } from "./schema";
import type { CandidateEvidenceRecord } from "./service";

describe("evidenceEditorInput", () => {
  it("strips server-only fields so the strict save schema still parses", () => {
    const record: CandidateEvidenceRecord = {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "technical_project",
      title: "Billing migration",
      context: "Small team",
      actions: "I moved invoices to a new service.",
      outcome: "Cut failures.",
      metrics: [],
      skills: [],
      links: [],
      confirmed: true,
      sortOrder: 0,
      updatedAt: "2026-01-01T00:00:00Z",
      approvedClaims: [
        {
          id: "22222222-2222-4222-8222-222222222222",
          shortId: "s",
          statement: "I moved invoices to a new service.",
          kind: "action",
        },
      ],
    };
    const input = evidenceEditorInput(record);
    expect(input).not.toHaveProperty("approvedClaims");
    expect(input).not.toHaveProperty("updatedAt");
    expect(candidateEvidenceInputSchema.safeParse(input).success).toBe(true);
  });
});
