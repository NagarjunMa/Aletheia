import { describe, expect, it } from "vitest";
import {
  collectReviewedEvidence,
  recheckReviewedEvidence,
  ReviewedContextTooLargeError,
  reviewedDraftPrompt,
  reviewedLinkedinRecipient,
  reviewedLinkedinRecipientState,
  validateReviewedDraft,
  LINKEDIN_CLOSINGS,
  composeLinkedinNote,
  isSenderCommitment,
  linkedinClosingOptions,
  linkedinGreeting,
  reviewedLinkedinFraming,
  reviewedLinkedinMiddle,
  REACTION_PHRASES,
  isReactionPhrase,
  LINK_CONNECTIVES,
  isLinkConnective,
} from "./reviewed-draft";
import { NEUTRAL_FRAMING } from "../domain/atomic-claim";
import type { CandidateGroundingData } from "@/modules/candidate-context/domain/candidate-context.types";
import {
  candidateEvidenceInputSchema,
  candidateProfileInputSchema,
} from "@/lib/candidate-profile/schema";
import { prepareFactReview } from "@/lib/candidate-profile/fact-review";
import { GroundedOutputLimitError } from "./finalize-grounded-output";
import { AtomicClaimValidationError } from "./validate-atomic-claims";

const reviewed = {
  id: "fact",
  rootId: "evidence:project",
  scope: "candidate" as const,
  kind: "action" as const,
  title: "Agent review",
  content:
    "I built a record of automated AI agent decisions in order to trace approvals, in order to identify recurring errors, and in order to document recommendations from a prototype.",
};
const target =
  "Hiring! Founding AI Engineer.\n\nWe’re building tools that red team autonomous AI agents.";
const impact =
  "What is the impact you're most proud of having driven through something you built?";

describe("ALE-80 reviewed drafts", () => {
  it("preserves the complete original context and question in the structured payload", () => {
    const prompt = reviewedDraftPrompt({
      category: "yc_application",
      jobDescription: target + "\n\n#ai",
      questions: [{ id: "q1", question: impact }],
      maximum: 150,
      facts: [reviewed],
    });
    expect(JSON.parse(prompt.userPrompt).facts).toEqual([reviewed]);
    expect(JSON.parse(prompt.userPrompt)).toMatchObject({
      jobDescription: target,
      postHashtags: ["#ai"],
      questions: [{ id: "q1", question: impact }],
      facts: [{ id: "fact", title: "Agent review", content: reviewed.content }],
    });
  });

  it("uses a concise statement with its own review approval", () => {
    const text =
      "I built a record of automated AI agent decisions to trace approvals, to identify recurring errors, and to document recommendations from a prototype.";
    const concise = { ...reviewed, id: "concise", content: text };
    const item = {
      id: "q1",
      body: "Hi there, " + text + " Open to a brief chat? Thank you.",
      claims: [{ id: concise.id, text }],
    };
    const constraint = {
      category: "linkedin_connection",
      minimum: 1,
      maximum: 200,
      unit: "characters",
    } as const;
    const result = validateReviewedDraft({
      item,
      facts: [reviewed, concise],
      excludedClaims: [],
      constraint,
    });
    expect(result.body.length).toBeLessThanOrEqual(200);
    expect(result.claims[0]).toMatchObject({
      source_id: concise.id,
      supporting_excerpt: concise.content,
    });
    expect(() =>
      validateReviewedDraft({
        item: { ...item, claims: [{ id: reviewed.id, text }] },
        facts: [reviewed, concise],
        excludedClaims: [],
        constraint,
      }),
    ).toThrow();
  });

  it("drops only the optional thank-you when that is enough to fit", () => {
    const content = "I built a prototype review queue.";
    const complete = "Hello, " + content + " Open to connecting?";
    const result = validateReviewedDraft({
      item: {
        id: "q1",
        body: complete + " Thank you.",
        claims: [{ id: reviewed.id, text: content }],
      },
      facts: [{ ...reviewed, content }],
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: complete.length,
        unit: "characters",
      },
    });
    expect(result.body).toBe(complete);
  });

  it("does not trim an approved statement that starts with a greeting", () => {
    const content =
      "Hello, World is the prototype I built for developer onboarding.";
    const body = content + " Open to connecting?";
    expect(() =>
      validateReviewedDraft({
        item: {
          id: "q1",
          body,
          claims: [{ id: reviewed.id, text: content }],
        },
        facts: [{ ...reviewed, content }],
        excludedClaims: [],
        constraint: {
          category: "linkedin_connection",
          minimum: 1,
          maximum: body.length - 1,
          unit: "characters",
        },
      }),
    ).toThrow(GroundedOutputLimitError);
  });

  it.each([
    "trace approvals",
    "review audit logs",
    "document prototype outcomes",
  ])(
    "fits the purpose clause %s while keeping the original approval and its qualifiers",
    (purpose) => {
      const content = `In order to ${purpose}, I built a prototype for internal testing only. I did not deploy it.`;
      const shorter = `To ${purpose}, I built a prototype for internal testing only. I did not deploy it.`;
      const body = shorter + " Open to connecting?";
      const compact = { ...reviewed, id: "compact", content: shorter };
      const input = {
        item: {
          id: "q1",
          body: content + " Open to connecting?",
          claims: [{ id: reviewed.id, text: content }],
        },
        facts: [{ ...reviewed, content }, compact],
        excludedClaims: [],
        constraint: {
          category: "linkedin_connection" as const,
          minimum: 1,
          maximum: body.length,
          unit: "characters" as const,
        },
      };
      const result = validateReviewedDraft(input);
      expect(result.body).toBe(body);
      expect(result.usedSources).toEqual([compact]);
      expect(result.claims[0]?.supporting_excerpt).toBe(shorter);
      expect(result.originalWordingSource?.content).toBe(content);
      expect(
        validateReviewedDraft({
          ...input,
          constraint: { ...input.constraint, maximum: input.item.body.length },
        }).body,
      ).toBe(input.item.body);
      expect(() =>
        validateReviewedDraft({
          ...input,
          constraint: { ...input.constraint, maximum: body.length - 1 },
        }),
      ).toThrow(GroundedOutputLimitError);
      expect(() =>
        validateReviewedDraft({
          ...input,
          facts: [input.facts[0]!, { ...compact, rootId: "evidence:other" }],
        }),
      ).toThrow(GroundedOutputLimitError);
    },
  );

  it.each([
    [
      "I replaced Process in order to review with a different scheduler value.",
      "Agent review",
    ],
    [
      "In order to trace approvals, I built a prototype for internal testing only.",
      "In order to trace approvals",
    ],
    [
      "In order to trace approvals, I was able to discuss a possible prototype.",
      "Agent review",
    ],
    [
      "In order to retry (the exact button caption), I built a user-interface fixture that verifies the approved wording.",
      "Agent review",
    ],
    [
      "In order to retry [exact button caption], I built a user-interface fixture that verifies the approved wording.",
      "Agent review",
    ],
    [
      "In order to retry is the exact button caption, I built a user-interface fixture that verifies the approved wording.",
      "Agent review",
    ],
    [
      "In order to retry appears on the warning screen, I built a user-interface fixture that verifies its exact spelling, capitalization, and spacing.",
      "Agent review",
    ],
    [
      "In order to trace approvals, I built a prototype that displayed those five words verbatim as the only banner text on the internal approval screen, with emphasis on spacing and casing.",
      "Agent review",
    ],
    [
      "In order to trace approvals, I built a prototype that displayed the opening five tokens in its logs, then confirmed the internal scanner accepted them in their original order on every run.",
      "Agent review",
    ],
  ])(
    "keeps a named or unsupported purpose prefix verbatim in %s",
    (content, title) => {
      const body = content + " Open to connecting?";
      expect(() =>
        validateReviewedDraft({
          item: {
            id: "q1",
            body,
            claims: [{ id: reviewed.id, text: content }],
          },
          facts: [{ ...reviewed, content, title }],
          excludedClaims: [],
          constraint: {
            category: "linkedin_connection",
            minimum: 1,
            maximum: body.length - 1,
            unit: "characters",
          },
        }),
      ).toThrow(GroundedOutputLimitError);
    },
  );

  it.each([
    "To trace approvals, I built a prototype for internal testing only.",
    "To trace approvals, I built a prototype for internal testing.",
  ])("rejects provider-authored shortening in %s", (text) => {
    const content =
      "In order to trace approvals, I built a prototype for internal testing only.";
    expect(() =>
      validateReviewedDraft({
        item: {
          id: "q1",
          body: text + " Open to connecting?",
          claims: [{ id: reviewed.id, text }],
        },
        facts: [{ ...reviewed, content }],
        excludedClaims: [],
        constraint: {
          category: "linkedin_connection",
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      }),
    ).toThrow(
      expect.objectContaining<Partial<AtomicClaimValidationError>>({
        code: "CLAIM_REWRITE",
      }),
    );
  });

  it("applies the final exclusion rules to the complete original fact", () => {
    const content =
      "In order to trace approval decisions across AI agent workflows, I built an audit trail that flags recurring errors and records recommendations for a prototype used only in internal testing.";
    const text = content + " Open to connecting?";
    expect(() =>
      validateReviewedDraft({
        item: {
          id: "q1",
          body: text,
          claims: [{ id: reviewed.id, text: content }],
        },
        facts: [
          { ...reviewed, content },
          {
            ...reviewed,
            id: "compact",
            content: content.replace(/^In order to /u, "To "),
          },
        ],
        excludedClaims: ["In order   to trace approv"],
        constraint: {
          category: "linkedin_connection",
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      }),
    ).toThrow(
      expect.objectContaining<Partial<AtomicClaimValidationError>>({
        code: "CLAIM_EXCLUDED",
      }),
    );
  });

  it.each([
    "I built an audit trail for AI agent decisions. I did not deploy it.",
    "I built an audit trail for AI agent decisions. I only built a prototype.",
    "I built an audit trail for AI agent decisions. I documented that the team actually owned the audit trail.",
    "I built an audit trail for AI agent decisions. I documented that my coworker built it and I observed the work.",
    "I built an audit trail for AI agent decisions. I also documented that my coworker built it and I observed the work.",
  ])("rejects dropping qualification from %s", (content) => {
    const text = "I built an audit trail for AI agent decisions.";
    expect(() =>
      validateReviewedDraft({
        item: { id: "q1", body: text, claims: [{ id: "fact", text }] },
        facts: [{ ...reviewed, content }],
        excludedClaims: [],
        constraint: {
          category: "linkedin_connection",
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      }),
    ).toThrow();
  });

  it("rejects invented claims even with a current approved ID", () => {
    const text = "I led red teaming for ten deployed agents.";
    expect(() =>
      validateReviewedDraft({
        item: { id: "q1", body: text, claims: [{ id: "fact", text }] },
        facts: [reviewed],
        excludedClaims: [],
        constraint: {
          category: "linkedin_connection",
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      }),
    ).toThrow();
  });
});

it("includes all complete current facts within the budget and rejects overflow before selection", () => {
  const reviewedStories = Array.from({ length: 49 }, (_, index) => {
    const id = `ae800000-2222-4222-8222-${String(index).padStart(12, "0")}`;
    const story = {
      ...candidateEvidenceInputSchema.parse({
        title: `System ${index}`,
        kind: "technical_project",
        actions: `I built a review screen for system ${index}.`,
        confirmed: true,
      }),
      id,
      sortOrder: index,
    };
    return {
      ...story,
      factReview: prepareFactReview(story, [
        {
          id,
          kind: "action",
          excerpt: story.actions,
          confirmed: true,
        },
      ]),
    };
  });
  const candidate = {
    identity: { fullName: "", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({}),
    resume: { text: "PRIVATE_RAW_RESUME", source: "user_resumes" as const },
    confirmedEvidence: reviewedStories,
  };
  expect(() => collectReviewedEvidence(candidate)).toThrow(
    ReviewedContextTooLargeError,
  );
  const selectedIds = reviewedStories.slice(0, 2).map(({ id }) => id);
  const pool = collectReviewedEvidence(candidate, selectedIds);
  expect(pool.facts.map(({ title }) => title)).toEqual([
    "System 0",
    "System 1",
  ]);
  expect(JSON.stringify(pool)).not.toContain("PRIVATE_RAW_RESUME");
});

it("excludes stale reviews even if the record remains confirmed", () => {
  const record = {
    ...candidateEvidenceInputSchema.parse({
      title: "Help desk queue",
      kind: "technical_project",
      actions: "I built a prototype review queue.",
      confirmed: true,
    }),
    id: "ae800000-2222-4222-8222-222222222221",
    sortOrder: 0,
  };
  const factReview = prepareFactReview(record, [
    {
      id: "ae800000-2222-4222-8222-222222222222",
      kind: "action",
      excerpt: record.actions,
      confirmed: true,
    },
  ]);
  const candidate = {
    identity: { fullName: "", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({}),
    resume: { text: "", source: "none" as const },
    confirmedEvidence: [
      {
        ...record,
        actions: "I evaluated somebody else's prototype.",
        factReview,
      },
    ],
  };
  expect(collectReviewedEvidence(candidate).facts).toEqual([]);
});

it("rejects an uncited candidate assertion in the displayed body", () => {
  const text = "I built an audit trail for AI agent decisions.";
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: text + " I led red teaming for ten deployments.",
        claims: [{ id: "fact", text }],
      },
      facts: [reviewed],
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("rejects a result from another project after a multi-paragraph claim", () => {
  const action = "I built the intake tool.\n\nI added an audit log.";
  const metric = "I measured a 50% improvement with it.";
  const facts = [
    { ...reviewed, content: action },
    {
      ...reviewed,
      id: "metric",
      rootId: "evidence:other",
      kind: "metric" as const,
      content: metric,
    },
  ];
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: action + " " + metric + " Open to connecting?",
        claims: [
          { id: "fact", text: action },
          { id: "metric", text: metric },
        ],
      },
      facts,
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("rejects repeating a single fact to fill an answer’s word limit", () => {
  const text = "I built a small queue for requests.";
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: Array(8).fill(text).join(" "),
        claims: [{ id: "fact", text }],
      },
      facts: [{ ...reviewed, content: text }],
      excludedClaims: [],
      constraint: {
        category: "yc_application",
        minimum: 50,
        maximum: 150,
        unit: "words",
      },
    }),
  ).toThrow();
});

it("preserves punctuation inside an approved literal label", () => {
  const original = "I wrote the label “Hold — Manual Review”.";
  const text = "I wrote the label “Hold, Manual Review”.";
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: text + " Open to connecting?",
        claims: [{ id: "fact", text }],
      },
      facts: [{ ...reviewed, content: original }],
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("requires the outreach note to end with an invitation", () => {
  const content = "I moved review requests to a single queue.";
  const input = {
    facts: [{ ...reviewed, content }],
    excludedClaims: [],
    constraint: {
      category: "linkedin_connection",
      minimum: 1,
      maximum: 200,
      unit: "characters",
    } as const,
  };
  const item = {
    id: "q1",
    body: content,
    claims: [{ id: "fact", text: content }],
  };
  expect(() => validateReviewedDraft({ ...input, item })).toThrow();
  expect(
    validateReviewedDraft({
      ...input,
      item: { ...item, body: content + "\n\nOpen to connecting?\nThank you." },
    }).body,
  ).toContain("Open to connecting?");
});

it("rejects an ambiguous result that begins a separate project paragraph", () => {
  const action = "I built the intake tool.";
  const metric = "I cut its review time by half.";
  const facts = [
    { ...reviewed, content: action },
    {
      ...reviewed,
      id: "metric",
      rootId: "evidence:other",
      kind: "metric" as const,
      content: metric,
    },
  ];
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: action + "\n\n" + metric + "\n\nOpen to connecting?",
        claims: [
          { id: "fact", text: action },
          { id: "metric", text: metric },
        ],
      },
      facts,
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("rejects dropping an allegedly additive separate assertion", () => {
  const opening = "I built the production intake service.";
  const content = opening + " I also documented my fictional claim.";
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: opening + " Open to connecting?",
        claims: [{ id: "fact", text: opening }],
      },
      facts: [{ ...reviewed, content }],
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("requires an invitation outside the cited factual statement", () => {
  const text =
    "I wrote this prompt for an access test: Would you be open to a brief chat?";
  const input = {
    facts: [{ ...reviewed, content: text }],
    excludedClaims: [],
    constraint: {
      category: "linkedin_connection",
      minimum: 1,
      maximum: 200,
      unit: "characters",
    } as const,
  };
  const item = { id: "q1", body: text, claims: [{ id: "fact", text }] };
  expect(() => validateReviewedDraft({ ...input, item })).toThrow();
  expect(
    validateReviewedDraft({
      ...input,
      item: { ...item, body: text + " Open to connecting?" },
    }).body,
  ).toContain("Open to connecting?");
});

it("allows separate project paragraphs when both approved statements name their project", () => {
  const action = "I built the Alpha Intake tool.";
  const second = "I added the Beta Audit trail.";
  const facts = [
    { ...reviewed, content: action, title: "Alpha Intake" },
    {
      ...reviewed,
      id: "second",
      rootId: "evidence:other",
      content: second,
      title: "Beta Audit",
    },
  ];
  const body = action + "\n\n" + second + "\n\nOpen to connecting?";
  expect(
    validateReviewedDraft({
      item: {
        id: "q1",
        body,
        claims: [
          { id: "fact", text: action },
          { id: "second", text: second },
        ],
      },
      facts,
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }).body,
  ).toBe(body);
});

it("does not shorten a phrase inside an unquoted named value", () => {
  const content =
    "I replaced Process in order to review with a different scheduler value.";
  const text = "I replaced Process to review with a different scheduler value.";
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: text + " Open to connecting?",
        claims: [{ id: "fact", text }],
      },
      facts: [{ ...reviewed, content }],
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

it("does not use an overlapping project name as an attribution", () => {
  const first = "I built Apollo Billing.";
  const second = "I maintained Apollo Billing.";
  const facts = [
    { ...reviewed, title: "Apollo", content: first },
    {
      ...reviewed,
      id: "second",
      title: "Apollo Billing",
      rootId: "evidence:billing",
      content: second,
    },
  ];
  expect(() =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: first + "\n\n" + second + "\n\nOpen to connecting?",
        claims: [
          { id: "fact", text: first },
          { id: "second", text: second },
        ],
      },
      facts,
      excludedClaims: [],
      constraint: {
        category: "linkedin_connection",
        minimum: 1,
        maximum: 200,
        unit: "characters",
      },
    }),
  ).toThrow();
});

describe("ALE-80 final grounding corrections", () => {
  const constraint = {
    category: "linkedin_connection",
    minimum: 1,
    maximum: 200,
    unit: "characters",
  } as const;
  const clearApollo = {
    ...reviewed,
    title: "Apollo",
    content: "I built Apollo.",
  };
  const billing = {
    ...reviewed,
    id: "billing",
    rootId: "evidence:billing",
    title: "Apollo Billing",
    content: "I maintained Apollo Billing.",
  };
  const beta = {
    ...reviewed,
    id: "beta",
    rootId: "evidence:beta",
    title: "Beta Audit",
    content: "I built Beta Audit.",
  };

  it.each([
    [
      "I switched from Process in order to review to Batch Review.",
      "I switched from Process to review to Batch Review.",
    ],
    [
      "I tested Wait in order to review and Push in order to queue, two workflow steps.",
      "I tested Wait to review and Push to queue, two workflow steps.",
    ],
    [
      "I configured Mode Ⅳ in the prototype.",
      "I configured Mode IV in the prototype.",
    ],
  ])("rejects altered literal wording in %s", (content, text) => {
    const facts = [{ ...reviewed, content }];
    const item = {
      id: "q1",
      body: content + " Open to connecting?",
      claims: [{ id: "fact", text: content }],
    };
    expect(
      validateReviewedDraft({ item, facts, constraint, excludedClaims: [] })
        .body,
    ).toBe(item.body);
    expect(() =>
      validateReviewedDraft({
        item: {
          ...item,
          body: text + " Open to connecting?",
          claims: [{ id: "fact", text }],
        },
        facts,
        constraint,
        excludedClaims: [],
      }),
    ).toThrow();
    expect(() =>
      validateReviewedDraft({
        item: { ...item, body: text + " Open to connecting?" },
        facts,
        constraint,
        excludedClaims: [],
      }),
    ).toThrow();
  });

  it.each(["Apollo Billing", "Apollo BILLING", "Apollo-Billing"])(
    "rejects a claim that names %s under Apollo even when the longer title is uncited",
    (name) => {
      const wrong = { ...clearApollo, content: `I built ${name}.` };
      const facts = [wrong, billing, beta];
      for (const cited of [[wrong], [wrong, beta]]) {
        expect(() =>
          validateReviewedDraft({
            item: {
              id: "q1",
              body:
                cited.map(({ content }) => content).join("\n\n") +
                " Open to connecting?",
              claims: cited.map(({ id, content }) => ({ id, text: content })),
            },
            facts,
            constraint,
            excludedClaims: [],
          }),
        ).toThrow();
      }
    },
  );

  it("accepts separately named overlapping projects across case and separators", () => {
    const core = { ...clearApollo, content: "I built APOLLO." };
    const longer = { ...billing, content: "I maintained apollo‑billing." };
    const body =
      core.content + "\n\n" + longer.content + " Open to connecting?";
    expect(
      validateReviewedDraft({
        item: {
          id: "q1",
          body,
          claims: [core, longer].map(({ id, content }) => ({
            id,
            text: content,
          })),
        },
        facts: [core, longer, beta],
        constraint,
        excludedClaims: [],
      }).body,
    ).toBe(body);
  });

  it.each([
    "Apollo Billing-based",
    "Apollo-Billing-backed",
    "Apollo BILLING–specific",
  ])("rejects attribution to Apollo when a modifier names %s", (name) => {
    const wrong = {
      ...clearApollo,
      id: "wrong",
      content: `I built ${name} tooling.`,
    };
    for (const cited of [[wrong], [clearApollo, wrong, billing]]) {
      const proof =
        cited.length === 1
          ? wrong.content
          : clearApollo.content +
            " " +
            wrong.content +
            "\n\n" +
            billing.content;
      expect(() =>
        validateReviewedDraft({
          item: {
            id: "q1",
            body: proof + " Open to connecting?",
            claims: cited.map(({ id, content }) => ({ id, text: content })),
          },
          facts: [clearApollo, wrong, billing],
          constraint,
          excludedClaims: [],
        }),
      ).toThrow();
    }
  });

  it("recognizes an approved lead with a project-based modifier", () => {
    const longer = {
      ...billing,
      content: "I maintained Apollo Billing-based tooling.",
    };
    const body =
      clearApollo.content + "\n\n" + longer.content + " Open to connecting?";
    expect(
      validateReviewedDraft({
        item: {
          id: "q1",
          body,
          claims: [clearApollo, longer].map(({ id, content }) => ({
            id,
            text: content,
          })),
        },
        facts: [clearApollo, longer, beta],
        constraint,
        excludedClaims: [],
      }).body,
    ).toBe(body);
  });

  it("keeps compatibility-insensitive deny checks for verbatim wording", () => {
    const content = "I tested ＡpolloClient for prototype review.";
    expect(() =>
      validateReviewedDraft({
        item: {
          id: "q1",
          body: content + " Open to connecting?",
          claims: [{ id: "fact", text: content }],
        },
        facts: [{ ...reviewed, content }],
        constraint,
        excludedClaims: ["Apollo"],
      }),
    ).toThrow(expect.objectContaining({ code: "CLAIM_EXCLUDED" }));
  });

  it("rejects a later foreign project claim after a valid lead in the same paragraph", () => {
    const result = {
      ...clearApollo,
      id: "result",
      content: "I cut Apollo Billing reconciliation time by 50%.",
    };
    expect(() =>
      validateReviewedDraft({
        item: {
          id: "q1",
          body:
            clearApollo.content +
            " " +
            result.content +
            "\n\n" +
            billing.content +
            " Open to connecting?",
          claims: [clearApollo, result, billing].map(({ id, content }) => ({
            id,
            text: content,
          })),
        },
        facts: [clearApollo, result, billing],
        constraint,
        excludedClaims: [],
      }),
    ).toThrow();
  });

  it("checks an unselected reviewed project without sending its facts to the model", () => {
    const candidate = {
      identity: { fullName: "", linkedinUrl: "" },
      profile: candidateProfileInputSchema.parse({}),
      resume: { text: "", source: "none" as const },
      confirmedEvidence: [
        {
          id: "00000001-2222-4222-8222-000000000001",
          title: "Apollo",
          actions: "I built Apollo Billing.",
        },
        {
          id: "00000002-2222-4222-8222-000000000002",
          title: "Apollo Billing",
          actions: "I maintained Apollo Billing.",
        },
      ].map(({ id, ...fields }, sortOrder) => {
        const story = candidateEvidenceInputSchema.parse({
          ...fields,
          kind: "technical_project",
          confirmed: true,
          sortOrder,
        });
        return {
          ...story,
          id,
          factReview: prepareFactReview(story, [
            { id, excerpt: story.actions, kind: "action", confirmed: true },
          ]),
        };
      }),
    };
    const pool = collectReviewedEvidence(candidate, [
      candidate.confirmedEvidence[0]!.id,
    ]);
    expect(pool.facts.map(({ title }) => title)).toEqual(["Apollo"]);
    expect([...pool.projectTitles.values()]).toEqual([
      "Apollo",
      "Apollo Billing",
    ]);
    const prompt = reviewedDraftPrompt({
      ...pool,
      category: constraint.category,
      jobDescription: "",
      questions: [],
      maximum: constraint.maximum,
    });
    expect(prompt.userPrompt).not.toContain("I maintained Apollo Billing.");
    expect(JSON.parse(prompt.userPrompt)).not.toHaveProperty("projectTitles");
    const [fact] = pool.facts;
    expect(() =>
      validateReviewedDraft({
        ...pool,
        item: {
          id: "q1",
          body: fact!.content + " Open to connecting?",
          claims: [{ id: fact!.id, text: fact!.content }],
        },
        constraint,
      }),
    ).toThrow();
  });
});

describe("recipient corroboration classification (ALE-85 recovery)", () => {
  it.each([
    [undefined, "# Cal Carlisle", "no_hint"],
    ["(3)", "# Cal Carlisle", "hint_invalid"],
    ["Cal", "Background image\n\nSomeone Else", "heading_mismatch"],
    ["Cal", "Background image\n\nCal Carlisle\n\nAI Search Partner", "ok"],
    ["Cal", "# Cal Carlisle", "ok"],
  ])("classifies %s against %j as %s", (name, context, expected) => {
    expect(reviewedLinkedinRecipientState(name, context)).toBe(expected);
  });
});

describe("reviewedLinkedinRecipient (ALE-85 recovery)", () => {
  const raw = "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout";
  it("corroborates a valid first name from a name-shaped line near the top", () => {
    expect(reviewedLinkedinRecipient("Cal", raw)).toEqual({
      firstName: "Cal",
      fullName: "Cal Carlisle",
    });
  });
  it.each([
    ["a name only in a descriptive sentence", "Cal helped build a thing"],
    ["a name beyond the first five lines", "a\nb\nc\nd\ne\nCal Carlisle"],
    ["a different first name", "Background image\n\nAlex Carlisle"],
  ])("does not corroborate %s", (_label, context) => {
    expect(
      reviewedLinkedinRecipient("Cal", `Header\n${context}`),
    ).toBeUndefined();
  });
  it("keeps accepting the first-line heading exactly as before", () => {
    expect(
      reviewedLinkedinRecipient("Cal", "## Cal Carlisle (He/Him)"),
    ).toEqual({
      firstName: "Cal",
      fullName: "Cal Carlisle (He/Him)",
    });
  });
});

describe("profile names with initials and particles (ALE-85 recovery)", () => {
  it.each([
    ["Jean", "Header\nJean van Dyke\nEngineer", "Jean van Dyke"],
    ["Ana", "Header\nAna de la Cruz\nEngineer", "Ana de la Cruz"],
    ["John", "Header\nJohn A. Smith\nEngineer", "John A. Smith"],
  ])("corroborates %s on a later line", (first, context, full) => {
    expect(reviewedLinkedinRecipient(first, context)).toEqual({
      firstName: first,
      fullName: full,
    });
  });
  it.each([
    "Header\nCal reviews code for the platform team",
    "Header\nCal Carlisle (mutual connection)",
  ])("still rejects a descriptive line: %s", (context) => {
    expect(reviewedLinkedinRecipient("Cal", context)).toBeUndefined();
  });
});

describe("server-owned LinkedIn framing (ALE-85 v14)", () => {
  const profile = "# Cal Carlisle\nAI Search Partner";
  it("lists content-free closings, shortest last, outside the shared neutral list", () => {
    const lengths = LINKEDIN_CLOSINGS.map((closing) => closing.length);
    expect([...lengths].sort((a, b) => b - a)).toEqual(lengths);
    expect(LINKEDIN_CLOSINGS.at(-1)).toBe("Open to connecting?");
    expect(NEUTRAL_FRAMING).not.toContain("Would love to connect.");
    expect(reviewedLinkedinFraming("Cal", profile)).toEqual(
      expect.arrayContaining([...LINKEDIN_CLOSINGS]),
    );
  });
  it.each([
    [
      "job_inquiry",
      true,
      300,
      [LINKEDIN_CLOSINGS[0], "Would love to connect.", "Open to connecting?"],
    ],
    [
      "job_inquiry",
      false,
      300,
      ["Would love to connect.", "Open to connecting?"],
    ],
    [
      "networking",
      true,
      300,
      ["Would love to connect.", "Open to connecting?"],
    ],
    [undefined, false, 300, ["Would love to connect.", "Open to connecting?"]],
    [
      "mentorship",
      true,
      300,
      ["Would you be open to a brief chat?", "Open to a brief chat?"],
    ],
    ["referral", true, 300, ["Open to a quick chat?", "Open to connecting?"]],
    ["job_inquiry", true, 200, ["Open to connecting?"]],
    ["mentorship", false, 200, ["Open to a brief chat?"]],
    ["referral", false, 200, ["Open to connecting?"]],
  ] as const)(
    "orders %s closings (opportunity %s, limit %i)",
    (intent, substantiveOpportunity, limit, expected) => {
      expect(
        linkedinClosingOptions({ intent, substantiveOpportunity, limit }),
      ).toEqual(expected);
    },
  );
  it.each([
    ["Cal", profile, "Hi Cal,"],
    ["(3)", profile, undefined],
    [undefined, profile, undefined],
    ["Alex", profile, undefined],
  ])(
    "greets %s only when the profile corroborates it",
    (hint, context, expected) => {
      expect(linkedinGreeting(hint, context)).toBe(expected);
    },
  );
  it("composes greeting, middle and closing with single spaces", () => {
    expect(
      composeLinkedinNote("I built it.", "Hi Cal,", "Open to connecting?"),
    ).toBe("Hi Cal, I built it. Open to connecting?");
    expect(
      composeLinkedinNote("I built it.", undefined, "Open to connecting?"),
    ).toBe("I built it. Open to connecting?");
  });
  it.each([
    "Applying now.",
    "Applying.",
    "I'm applying today.",
    "I am applying for the role.",
    "I'll send my résumé.",
    "I’ll send my résumé.",
    "I will follow up next week.",
    "I'd love to chat about the role.",
    "I would love to learn more.",
    "I'd like to hear more about the role.",
    "I plan to apply this week.",
    "I hope to contribute.",
    "I'm excited to apply.",
    "I look forward to hearing from you.",
    "Looking forward to connecting.",
    "Happy to share more.",
    "Will send my portfolio.",
  ])("treats %j as a sender commitment", (sentence) => {
    expect(isSenderCommitment(sentence)).toBe(true);
  });
  it.each([
    "I built an audit log for the Harbor Audit prototype.",
    "Applying LLM evaluation, I built a review queue.",
    "I led the pilot that will run next quarter.",
    "The team will launch a pilot.",
    "I automated BIOS setup on enterprise devices.",
  ])("does not treat the factual sentence %j as a commitment", (sentence) => {
    expect(isSenderCommitment(sentence)).toBe(false);
  });
  it.each([
    ["Hi Cal, I built it. Open to connecting?", "I built it."],
    ["Hello Alex! I built it. Thanks!", "I built it."],
    ["Hi there, I built it. Would love to connect. Thank you.", "I built it."],
    ["Hi Cal.\nI built it.\n\nOpen to a quick chat?", "I built it."],
    ["I built it. I'll send my résumé. It shipped.", "I built it. It shipped."],
    ["I'd love to connect. I built it.", "I built it."],
    ["I built it. Applying now.", "I built it."],
    ["Open to connecting?", ""],
    ["Hey Alex:\n\nI built it.", "I built it."],
    ["Hello Alex! I built it.", "I built it."],
  ])("keeps only the factual middle of %j", (body, expected) => {
    expect(reviewedLinkedinMiddle(body)).toBe(expected);
  });
  it.each([
    "Hi Dr. Patel, I built it.",
    "I built it. Alex, open to connecting?",
    "I built it. Thanks for offering me the role!",
    "Morning, I built it.",
    // Boundaries carried over from the removed withoutUncorroboratedGreeting tests.
    "Hi team, I built it.",
    "Hi Cal I built it.",
    "I built it. Hi Alex, thanks.",
    "Hello Mr. Chen, I built it.",
    "Hi Prof. Ng, I built it.",
  ])("leaves unlisted framing in %j for the verifier", (body) => {
    expect(reviewedLinkedinMiddle(body)).toBe(body);
  });
  // Review finding: the greeting hid an invented commitment from the sentence filter.
  it.each([
    ["Hi Cal, Applying now. I built it.", "I built it."],
    ["Hi Cal, I'll send my resume. I built it.", "I built it."],
    ["Hello, I'd love to join your team. I built it.", "I built it."],
    ["Hi there, I'm excited to apply. I built it.", "I built it."],
    ["Hi Cal, I'd love to join your team.", ""],
    ["Hi Cal, I'd love to connect. Thanks!", ""],
    ["Hi Cal, I built it. I'll send my resume. Thanks!", "I built it."],
  ])("removes a commitment that follows a greeting in %j", (body, expected) => {
    expect(reviewedLinkedinMiddle(body)).toBe(expected);
  });
  it.each([
    ["Hi Cal, I built it.", "I built it."],
    [
      "Hi Cal, I built an audit log for the Harbor Audit prototype.",
      "I built an audit log for the Harbor Audit prototype.",
    ],
    [
      "Hello, Your post about operational toil resonated with me. I built it.",
      "Your post about operational toil resonated with me. I built it.",
    ],
    [
      "Hi Cal, I built it, which is close to the operational toil you describe.",
      "I built it, which is close to the operational toil you describe.",
    ],
  ])("keeps the factual sentences after a greeting in %j", (body, expected) => {
    expect(reviewedLinkedinMiddle(body)).toBe(expected);
  });
});

describe("LinkedIn closings stay LinkedIn-only framing (ALE-85 v14 addendum)", () => {
  const original = [
    "Open to connecting?",
    "Would you be open to a brief conversation?",
    "Open to a brief chat?",
    "Would you be open to a brief chat?",
    "Would you be open to discussing the role?",
    "May I ask you a question?",
    "I'd welcome a conversation.",
    "Thank you for considering my application.",
    "Professional introduction",
    "A brief introduction",
    "Following up",
    "Hi there,",
    "Hello,",
    "Best,",
    "Thanks,",
    "Thank you.",
    "A quick look at my background:",
  ];
  const linkedinOnly = LINKEDIN_CLOSINGS.filter(
    (closing) => !original.includes(closing),
  );
  it("leaves the shared NEUTRAL_FRAMING list unchanged", () => {
    expect([...NEUTRAL_FRAMING]).toEqual(original);
    expect(linkedinOnly).toEqual([
      "Would love to connect and learn more about the role.",
      "Would love to connect.",
      "Open to a quick chat?",
    ]);
    for (const closing of linkedinOnly)
      expect(NEUTRAL_FRAMING).not.toContain(closing);
  });
  const content = "I built a prototype review queue for support operators.";
  const constraints = {
    linkedin_connection: {
      category: "linkedin_connection",
      unit: "characters",
      minimum: 1,
      maximum: 300,
    },
  } as const;
  const draft = (category: keyof typeof constraints, ending: string) =>
    validateReviewedDraft({
      item: {
        id: "q1",
        body: content + " " + ending,
        claims: [{ id: reviewed.id, text: content }],
      },
      facts: [{ ...reviewed, content }],
      excludedClaims: [],
      constraint: constraints[category],
    });
  it.each(
    // The exact-wording path for email and YC already rejects even shared invitations here,
    // so the cross-channel check for those uses finalizeGroundedOutput's default list.
    (["linkedin_connection"] as const).flatMap((category) =>
      linkedinOnly.map((closing) => [category, closing] as const),
    ),
  )(
    "still rejects a %s exact-wording draft ending with %j",
    (category, closing) => {
      expect(() => draft(category, closing)).toThrow(
        AtomicClaimValidationError,
      );
    },
  );
  it("accepts the shared invitation on the exact-wording path as before", () => {
    expect(draft("linkedin_connection", "Open to connecting?").body).toBe(
      content + " Open to connecting?",
    );
  });
});

describe("LinkedIn sender reactions (ALE-85 Q2)", () => {
  it("keeps the fixed reaction list", () => {
    expect(REACTION_PHRASES).toEqual([
      "resonated with me",
      "caught my eye",
      "stood out to me",
    ]);
  });
  it.each([
    "resonated with me",
    "resonated with me.",
    "Caught my eye.",
    "STOOD OUT TO ME",
    "  stood out to me.  ",
  ])("accepts the listed reaction %j", (text) => {
    expect(isReactionPhrase(text)).toBe(true);
  });
  it.each([
    "really resonated with me.",
    "resonated with me!",
    "resonated with me,",
    "resonated with me..",
    "hit home and I solved it.",
    "hit home for me.",
    "caught my eye because I built it.",
    "",
  ])("treats the unlisted reaction %j as unverified", (text) => {
    expect(isReactionPhrase(text)).toBe(false);
  });
  it("keeps reactions out of every framing list the server strips or appends", () => {
    for (const phrase of REACTION_PHRASES) {
      for (const list of [
        LINKEDIN_CLOSINGS as readonly string[],
        NEUTRAL_FRAMING,
        reviewedLinkedinFraming("Cal", "# Cal Carlisle"),
      ])
        expect(list.some((entry) => entry.toLowerCase().includes(phrase))).toBe(
          false,
        );
    }
  });
  it.each(REACTION_PHRASES.map((phrase) => [phrase] as const))(
    "never strips the reaction %j as a commitment or trailing framing",
    (phrase) => {
      const reference = `Your post about operational toil ${phrase}.`;
      const fact = "I automated BIOS setup on enterprise devices.";
      expect(isSenderCommitment(reference)).toBe(false);
      for (const body of [
        `${reference} ${fact}`,
        `${fact} ${reference}`,
        `Hi Cal, ${reference} ${fact} Open to connecting?`,
      ])
        expect(reviewedLinkedinMiddle(body)).toBe(
          body.startsWith("Hi Cal, ") ? `${reference} ${fact}` : body,
        );
      // A reaction written as its own sentence is left for the verifier, not stripped.
      const standalone = `${fact} ${phrase[0]!.toUpperCase()}${phrase.slice(1)}.`;
      expect(reviewedLinkedinMiddle(standalone)).toBe(standalone);
    },
  );
});

describe("LinkedIn link connectives (ALE-85 Q3)", () => {
  it("keeps the fixed connective list", () => {
    expect(LINK_CONNECTIVES).toEqual([
      "which is close to",
      "which relates to",
      "relevant to",
      "the same kind of",
    ]);
  });
  it.each([
    "which is close to",
    "Which Is Close To",
    "  which relates to  ",
    "relevant to",
    "RELEVANT TO",
    "the same kind of",
  ])("accepts the listed connective %j", (text) => {
    expect(isLinkConnective(text)).toBe(true);
  });
  it.each([
    "which removed",
    "which solved",
    "which reduced",
    "which is similar to",
    "close to",
    "which is close to the",
    "which is very close to",
    "which is close to,",
    "relevant to, and I solved",
    "resonated with me",
    "",
  ])("treats the unlisted connective %j as unverified", (text) => {
    expect(isLinkConnective(text)).toBe(false);
  });
  it("keeps connectives out of every framing list the server strips or appends", () => {
    for (const phrase of LINK_CONNECTIVES) {
      for (const list of [
        LINKEDIN_CLOSINGS as readonly string[],
        NEUTRAL_FRAMING,
        reviewedLinkedinFraming("Cal", "# Cal Carlisle"),
        REACTION_PHRASES as readonly string[],
      ])
        expect(list.some((entry) => entry.toLowerCase().includes(phrase))).toBe(
          false,
        );
    }
  });
  it.each(LINK_CONNECTIVES.map((phrase) => [phrase] as const))(
    "never strips a linking sentence using %j",
    (phrase) => {
      const link = `At HP I automated enterprise BIOS and device-provisioning workflows, ${phrase} the operational toil you describe.`;
      const reference = "Your post about operational toil resonated with me.";
      expect(isSenderCommitment(link)).toBe(false);
      for (const body of [
        link,
        `${reference} ${link}`,
        `${link} Open to connecting?`,
        `Hi Cal, ${reference} ${link} Would love to connect.`,
      ])
        expect(reviewedLinkedinMiddle(body)).toBe(
          body.includes(reference) ? `${reference} ${link}` : link,
        );
    },
  );
});

describe("approved claims over the input limit", () => {
  const CLAIMS = 12;
  const entry = (project: number, special?: string) => ({
    ...candidateEvidenceInputSchema.parse({
      title: `System ${project}`,
      kind: "technical_project",
      actions: `I worked on system ${project}.`,
      confirmed: true,
    }),
    id: `project-${project}`,
    sortOrder: project,
    approvedClaims: Array.from({ length: CLAIMS }, (_, c) => ({
      id: `claim-${project}-${c}`,
      shortId: `short-${project}-${c}`,
      kind: "action" as const,
      // The relevant claim is last, so keeping the first ones would lose it.
      statement:
        special && c === CLAIMS - 1
          ? special
          : `I tidied cupboard ${c} in building ${project}.`,
      shortStatement: `Tidied cupboard ${c} of ${project}.`,
    })),
  });
  const candidateWith = (
    confirmedEvidence: CandidateGroundingData["confirmedEvidence"],
  ) => ({
    identity: { fullName: "", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({}),
    resume: { text: "", source: "none" as const },
    confirmedEvidence,
  });
  const KAFKA = "I built a Kafka streaming pipeline for ticket scans.";
  const projects = Array.from({ length: 10 }, (_, p) =>
    entry(p, p === 9 ? KAFKA : undefined),
  );
  const target = { primary: "Build Kafka streaming pipelines." };

  it("keeps the claims that match the post instead of failing", () => {
    const { facts, sources } = collectReviewedEvidence(
      candidateWith(projects),
      undefined,
      { target },
    );
    expect(facts.length).toBeLessThanOrEqual(48);
    expect(facts.length).toBeGreaterThan(40);
    expect(facts.map(({ content }) => content)).toContain(KAFKA);
    // Every project keeps a claim, and a claim keeps both of its forms.
    expect(new Set(facts.map(({ rootId }) => rootId)).size).toBe(10);
    for (const { id } of facts)
      if (id.includes("claim-"))
        expect(facts.map((fact) => fact.id)).toContain(
          id.replace("claim-", "short-"),
        );
    // A source holds exactly its kept facts.
    expect(sources.map(({ content }) => content).join("\n")).toBe(
      facts.map(({ content }) => content).join("\n"),
    );
  });

  it("stays within the character limit with long statements", () => {
    const long = projects.map((project) => ({
      ...project,
      approvedClaims: project.approvedClaims.map((claim) => ({
        ...claim,
        statement: `${claim.statement} ${"under a stated condition ".repeat(14)}`,
      })),
    }));
    const { facts } = collectReviewedEvidence(candidateWith(long), undefined, {
      target,
    });
    expect(facts.length).toBeGreaterThan(0);
    expect(
      facts.reduce((sum, fact) => sum + JSON.stringify(fact).length, 0),
    ).toBeLessThanOrEqual(18_000);
  });

  it("changes nothing under the limit", () => {
    const small = candidateWith(projects.slice(8));
    expect(collectReviewedEvidence(small, undefined, { target })).toEqual(
      collectReviewedEvidence(small),
    );
  });

  it("keeps both selected projects", () => {
    const ids = [projects[0]!.id, projects[9]!.id];
    const { facts } = collectReviewedEvidence(candidateWith(projects), ids, {
      target,
    });
    expect(new Set(facts.map(({ rootId }) => rootId))).toEqual(
      new Set(ids.map((id) => `evidence:${id}`)),
    );
  });

  it("still approves used facts on recheck when their projects exceed the limit", async () => {
    const candidate = candidateWith(projects);
    const { facts } = collectReviewedEvidence(candidate, undefined, { target });
    await expect(
      recheckReviewedEvidence(async () => candidate)(facts),
    ).resolves.toBeUndefined();
    const withdrawn = candidateWith(projects.slice(0, 9));
    await expect(
      recheckReviewedEvidence(async () => withdrawn)(facts),
    ).rejects.toThrow();
  });
});
