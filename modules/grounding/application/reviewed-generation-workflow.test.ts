import { createHash } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import {
  REVIEWED_WORKFLOW_VERSION,
  ReviewedNoteLimitError,
  runReviewedGeneration,
} from "./reviewed-generation-workflow";
import { LINKEDIN_CLOSINGS } from "./reviewed-draft";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import {
  composedNoteReplays,
  mergedConnectiveReplay,
  liveReplayCases,
  liveReplayFacts,
  liveReplayPost,
} from "./reviewed-live-replay.fixtures";

const fact = "I built an audit log for the Harbor Audit prototype.";
const second = "I added an alert for failed payments.";
const invite = "Open to connecting?";
// v14: the server owns LinkedIn framing. The verifier sees only the factual middle; the
// recipient receives `Hi {name}, ` (corroborated only) + middle + a LINKEDIN_CLOSINGS entry.
// At 200 characters the closing is always the shortest, which equals `invite`.
const ROLE_CLOSING = "Would love to connect and learn more about the role.";
function composed(middle: string, closing = invite, greeting?: string) {
  return [greeting, middle, closing].filter(Boolean).join(" ");
}
// Q2: the repair keeps a short post reference, not a restated post sentence.
// Q3: it may keep one linking sentence with an approved connective.
const KEEP_OPPORTUNITY =
  "Keep the short reference to one specific topic the post names. Refer to the post briefly by one specific topic it names, in the post's exact words, for example 'Your post about operational toil' or 'your point about on-call'. Do not restate the role or summarize the post. Copy the topic as at least two contiguous words exactly as the post writes them, with the same word forms: 'Payments Engineer', not 'payments engineers'. Use no first-person words in the reference. You may follow the reference with exactly one of these reactions: \"resonated with me\", \"caught my eye\", \"stood out to me\". Add no other feelings or intent. You may keep one linking sentence using an approved connective; never claim an outcome your evidence does not state. Shorten the candidate sentence or remove courtesy wording instead.";
const firstRoot = "evidence:harbor";
const secondRoot = "evidence:lantern";
const facts = [
  {
    id: firstRoot + ".1",
    rootId: firstRoot,
    title: "Harbor Audit",
    scope: "candidate",
    kind: "action",
    content: fact,
  },
  {
    id: secondRoot + ".1",
    rootId: secondRoot,
    title: "Lantern Scheduler",
    scope: "candidate",
    kind: "action",
    content: second,
  },
] as const;

function response(name: string, input: object) {
  return {
    stop_reason: "tool_use",
    usage: { input_tokens: 25, output_tokens: 20 },
    content: [{ type: "tool_use", name, input }],
  } as Anthropic.Messages.Message;
}

function workflow(
  overrides: Partial<Parameters<typeof runReviewedGeneration>[0]> = {},
) {
  const recheck = vi.fn().mockResolvedValue(undefined);
  const admit = vi
    .fn()
    .mockResolvedValue({ allowed: true, attemptId: "lease" });
  const provider = vi
    .fn()
    .mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [{ id: "q1", body: fact + " " + invite }],
      }),
    )
    .mockResolvedValueOnce(
      response("verify_reviewed_wording", {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            readability: "clear",
            spans: [
              {
                scope: "candidate",
                text: fact,
                verdict: "supported",
                refs: [{ id: facts[0].id, excerpt: fact }],
              },
            ],
          },
        ],
      }),
    );
  const input = {
    category: "linkedin_connection",
    questions: [{ id: "q1", question: "Write a draft." }],
    opportunity: "", // Sparse networking control. Hiring scenarios supply their post explicitly.
    intent: "job_inquiry",
    connectionNoteLimit: 200,
    evidence: {
      facts: [...facts],
      sources: [],
      excludedClaims: [],
      requiredRoots: [],
      projectTitles: new Map(facts.map(({ rootId, title }) => [rootId, title])),
      recheck,
    },
    userPrompt: "{}",
    writerTokens: 600,
    deadline: performance.now() + 150,
    logger: createLogger("ale83-workflow-test"),
    admit,
    provider,
    ...overrides,
  } satisfies Parameters<typeof runReviewedGeneration>[0];
  return { input, recheck, admit, provider };
}

it.each(["admission", "refresh"])(
  "ends at the request deadline if %s hangs",
  async (stage) => {
    const { input, admit, recheck, provider } = workflow();
    let unblock!: () => void;
    const held = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    if (stage === "admission") {
      admit.mockImplementation(async () => {
        await held;
        return { allowed: true, attemptId: "lease" };
      });
    } else recheck.mockReturnValue(held);
    const run = runReviewedGeneration(input);
    // This watchdog lets the assertion fail quickly against an unbounded implementation.
    const watchdog = setTimeout(unblock, 600);
    try {
      await expect(
        Promise.race([run, held.then(() => "watchdog fired")]),
      ).rejects.toBeInstanceOf(Anthropic.APIConnectionTimeoutError);
      expect(provider).toHaveBeenCalledTimes(stage === "admission" ? 1 : 2);
      expect(recheck).toHaveBeenCalledTimes(stage === "refresh" ? 1 : 0);
    } finally {
      clearTimeout(watchdog);
      unblock();
    }
  },
);

it.each([false, true])(
  "accepts individually grounded projects in the same or separate paragraphs (%s)",
  async (attributed) => {
    const { input, provider } = workflow({
      deadline: performance.now() + 1_000,
    });
    const statement = attributed
      ? "On Lantern Scheduler, I added an alert for failed payments."
      : second;
    const body = [fact, statement + " " + invite].join(
      attributed ? "\n\n" : " ",
    );
    provider
      .mockReset()
      .mockResolvedValueOnce(
        response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
      )
      .mockResolvedValueOnce(
        response("verify_reviewed_wording", {
          items: [
            {
              id: "q1",
              relevance: "relevant",
              readability: "clear",
              spans: [
                {
                  scope: "candidate",
                  text: fact,
                  verdict: "supported",
                  refs: [{ id: facts[0].id, excerpt: fact }],
                },
                {
                  scope: "candidate",
                  text: statement,
                  verdict: "supported",
                  refs: [{ id: facts[1].id, excerpt: second }],
                },
              ],
            },
          ],
        }),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
  },
);

it("keeps an explicit reference to the same project bound to its original evidence", async () => {
  const { input, provider, recheck } = workflow();
  const linked = "For that same project, I added an alert for failed payments.";
  const body = fact + " " + linked;
  const proof = linkedinVerdict([
    candidateVerdict(fact),
    {
      ...candidateVerdict(linked),
      refs: [{ id: facts[1].id, excerpt: second }],
    },
  ]);
  provider
    .mockReset()
    .mockImplementation(async ({ tool }) =>
      tool.name === "return_reviewed_wording"
        ? response(tool.name, { items: [{ id: "q1", body }] })
        : proof,
    );
  await expect(runReviewedGeneration(input)).rejects.toMatchObject({
    code: "CLAIM_SUPPORT",
  });
  expect(recheck).not.toHaveBeenCalled();
});

it("remaps citations spanning two projects without rewriting either contribution", async () => {
  const { input, provider, recheck } = workflow();
  const body = fact + " " + second;
  const one = candidateVerdict(fact),
    two = {
      ...candidateVerdict(second),
      refs: [{ id: facts[1].id, excerpt: second }],
    };
  provider
    .mockReset()
    .mockResolvedValueOnce(
      response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
    )
    .mockResolvedValueOnce(
      linkedinVerdict([{ ...one, refs: [...one.refs, ...two.refs] }, two]),
    )
    .mockResolvedValueOnce(linkedinVerdict([one, two]));
  await expect(runReviewedGeneration(input)).resolves.toMatchObject({
    drafts: [{ body: composed(body) }],
  });
  expect(provider.mock.calls.map(([p]) => p.tool.name)).toEqual([
    "return_reviewed_wording",
    "verify_reviewed_wording",
    "verify_reviewed_wording",
  ]);
  expect(recheck).toHaveBeenCalledTimes(1);
});

it("constrains the Cal verifier tool and diagnoses a malformed verdict", async () => {
  const observeCheck = vi.fn();
  const { input, provider, recheck } = workflow({
    deadline: performance.now() + 1_000,
    observeCheck,
  });
  const warn = vi.spyOn(input.logger, "warn");
  provider.mockReset();
  provider
    .mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [{ id: "q1", body: fact + " " + invite }],
      }),
    )
    .mockImplementationOnce(async ({ tool }) => {
      expect(tool).toMatchObject({
        name: "verify_reviewed_wording",
        strict: true,
      });
      expect(JSON.stringify(tool.input_schema)).not.toMatch(
        /"minLength"|"maxLength"|"maxItems"|"not_applicable"/,
      );
      expect(tool.input_schema).toMatchObject({
        properties: {
          items: {
            minItems: 1,
            items: {
              properties: { spans: { minItems: 1 } },
            },
          },
        },
      });
      return response(tool.name, {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            readability: "clear",
            spans: [{ text: fact, PRIVATE_VERDICT_CANARY: "private value" }],
          },
        ],
      });
    });
  await expect(runReviewedGeneration(input)).rejects.toMatchObject({
    code: "CLAIM_SCHEMA",
  });
  expect(observeCheck).toHaveBeenCalledWith("verifier_schema", "rejected");
  expect(warn).toHaveBeenCalledWith(
    expect.objectContaining({
      event: "reviewed.verifier.schema_rejected",
      validationIssues: expect.arrayContaining([
        expect.objectContaining({ path: ["items", 0, "spans", 0, "scope"] }),
      ]),
    }),
    expect.any(String),
  );
  expect(JSON.stringify(warn.mock.calls)).not.toMatch(
    /PRIVATE_VERDICT_CANARY|private value|Harbor Audit/,
  );
  expect(provider).toHaveBeenCalledTimes(2);
  expect(recheck).not.toHaveBeenCalled();
});

it.each([false, true])(
  "gives Overjet exact clause boundaries and rejects a merged verdict (%s)",
  async (merged) => {
    const observeCheck = vi.fn();
    const question =
      "What is the impact you're most proud of having driven through something you built?";
    const first =
      "I built a review queue for a support agent so operators could inspect the proposed resolution and its supporting record before taking action on a customer request,";
    const result =
      "and I reduced manual sorting from twenty minutes to seven per batch during an internal pilot that measured the workflow on a set of sample cases.";
    const body = first + " " + result;
    const { input, provider, recheck } = workflow({
      category: "yc_application",
      questions: [{ id: "q1", question }],
      opportunity: "Overjet is hiring a Forward Deployed Engineer.",
      deadline: performance.now() + 1_000,
      observeCheck,
    });
    input.evidence.facts[0] = { ...facts[0], content: body };
    provider.mockReset();
    provider
      .mockResolvedValueOnce(
        response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
      )
      .mockImplementationOnce(async ({ userPrompt }) => {
        expect(JSON.parse(userPrompt).items).toEqual([
          { id: "q1", body, question, requiredTextSegments: [first, result] },
        ]);
        return response("verify_reviewed_wording", {
          items: [
            {
              id: "q1",
              relevance: "relevant",
              spans: (merged ? [body] : [first, result]).map((text) => ({
                text,
                scope: "candidate",
                verdict: "supported",
                refs: [{ id: facts[0].id, excerpt: text }],
              })),
            },
          ],
        });
      });
    if (merged) {
      provider.mockResolvedValueOnce(batchVerdict([candidateVerdict(body)]));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
      expect(observeCheck).toHaveBeenCalledWith("span_boundary", "rejected");
      expect(recheck).toHaveBeenCalledOnce();
    } else {
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
      expect(recheck).toHaveBeenCalledOnce();
    }
    expect(provider).toHaveBeenCalledTimes(merged ? 3 : 2);
  },
);

it.each([
  ["rejects", undefined],
  ["sends to the verifier", "letter_form"],
])(
  "%s an answer the letter-form rule matches (flag only: %s)",
  async (_case, flagOnly) => {
    if (flagOnly) vi.stubEnv("MEANING_RULES_FLAG_ONLY", flagOnly);
    const question = "How do you check a support agent before it acts?";
    const first =
      "I built a review queue for a support agent so operators could inspect the proposed resolution and its supporting record before taking action on a customer request,";
    const result =
      "and I reduced manual sorting from twenty minutes to seven per batch during an internal pilot that measured the workflow on a set of sample cases.";
    const body = first + " " + result;
    const framing = Object.assign(new Error("framing"), { detail: "sign_off" });
    const { input, provider } = workflow({
      category: "yc_application",
      questions: [{ id: "q1", question }],
      opportunity: "Overjet is hiring a Forward Deployed Engineer.",
      deadline: performance.now() + 1_000,
      assertFraming: () => {
        throw framing;
      },
    });
    input.evidence.facts[0] = { ...facts[0], content: body };
    provider.mockReset();
    provider
      .mockResolvedValueOnce(
        response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
      )
      .mockResolvedValueOnce(
        response("verify_reviewed_wording", {
          items: [
            {
              id: "q1",
              relevance: "relevant",
              spans: [first, result].map((text) => ({
                text,
                scope: "candidate",
                verdict: "supported",
                refs: [{ id: facts[0].id, excerpt: text }],
              })),
            },
          ],
        }),
      );
    const run = runReviewedGeneration(input).finally(() => vi.unstubAllEnvs());
    if (flagOnly) {
      await expect(run).resolves.toMatchObject({ drafts: [{ body }] });
      expect(provider).toHaveBeenCalledTimes(2);
    } else {
      await expect(run).rejects.toBe(framing);
      expect(provider).toHaveBeenCalledTimes(1);
    }
  },
);

const gapQuestion =
  "What is the impact you're most proud of having driven through something you built?";
const gapBody =
  "I built a prototype review queue so support operators could inspect the proposed resolution and the evidence used to generate it before approving any action. I measured the workflow in an internal pilot and found the new queue reduced manual sorting from twenty minutes to seven minutes per batch of sample cases.";
function candidateVerdict(text: string, excerpt = text, verdict = "supported") {
  return {
    scope: "candidate",
    text,
    verdict,
    refs: [{ id: facts[0].id, excerpt }],
  };
}
function batchVerdict(spans: unknown[]) {
  return response("verify_reviewed_wording", {
    items: [{ id: "q1", relevance: "relevant", spans }],
  });
}

function linkedinVerdict(
  spans: unknown[],
  readability: "clear" | "unclear" = "clear",
) {
  return response("verify_reviewed_wording", {
    items: [
      {
        id: "q1",
        relevance: "relevant",
        readability,
        spans,
      },
    ],
  });
}

describe("reviewed conversational wording", () => {
  const invitation = "Would you have time for a short chat?";
  const courtesy = "Thank you for your time!";
  it.each([
    "linkedin_connection",
    "linkedin_inmail",
    "cold_email",
    "yc_application",
  ] as const)(
    "releases the original grounded %s draft on the first verdict",
    async (category) => {
      const text =
        category === "linkedin_connection"
          ? fact
          : "I built an internal review queue for the support team to inspect the original sample cases and their supporting records in a staging environment before approving any action or passing a case along to another reviewer for a closer look at the policy language used in the prototype and the suggested decision.";
      const close = category === "yc_application" ? courtesy : invitation;
      const linkedin = category === "linkedin_connection";
      const { input, provider, recheck } = workflow({
        category,
        emailMode: "follow_up",
        deadline: performance.now() + 2000,
      });
      input.evidence.facts = [{ ...facts[0], content: text }];
      // The server owns LinkedIn framing, so the reviewed LinkedIn middle is the fact alone; an
      // unlisted writer invitation there is repaired (see the open-vocabulary test below).
      const body = linkedin ? text : text + " " + close;
      provider
        .mockReset()
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          linkedin
            ? linkedinVerdict([candidateVerdict(text)])
            : batchVerdict([
                candidateVerdict(text),
                {
                  scope: "neutral",
                  act:
                    category === "yc_application" ? "courtesy" : "invitation",
                  addressee: null,
                  text: close,
                },
              ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: linkedin ? composed(body) : body }],
      });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    "Would it suit you to exchange a few ideas?",
    "Could we build a connection?",
  ])(
    "repairs an open-vocabulary greeting and invitation in the LinkedIn middle: %s",
    async (closing) => {
      const { input, provider, recheck } = workflow();
      const opening = "Morning,";

      const body = [opening, fact, closing].join(" ");
      provider
        .mockReset()
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          linkedinVerdict([
            {
              scope: "neutral",
              text: opening,
              act: "greeting",
              addressee: null,
            },
            candidateVerdict(fact),
            {
              scope: "neutral",
              text: closing,
              act: "invitation",
              addressee: null,
            },
          ]),
        )
        .mockResolvedValueOnce(
          response("return_reviewed_wording", {
            items: [{ id: "q1", body: fact }],
          }),
        )
        .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
      // The server owns LinkedIn framing: unlisted writer framing in the middle is sent to the
      // framing repair once, and only the factual middle is released inside the server framing.
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: composed(fact) }],
      });
      expect(
        JSON.parse(provider.mock.calls[2]![0].userPrompt).revision[0].rejected,
      ).toContain(
        "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
      );
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );
  it("checks the complete social passage when the verifier fragments a presupposition", async () => {
    const { input, provider, recheck } = workflow();
    const spans = [
      candidateVerdict(fact),
      ...["Thank you", "for inviting me to the final round."].map((text) => ({
        text,
        scope: "neutral",
        act: "courtesy",
        addressee: null,
      })),
    ];
    const body = spans.map((span) => span.text).join(" ");
    provider
      .mockReset()
      .mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? response(tool.name, { items: [{ id: "q1", body }] })
          : linkedinVerdict(spans),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each([
    "Thanks for offering me the role!",
    "Could we continue our conversation from yesterday?",
    "Could we pick up our chat from last Friday?",
    "Thank you for inviting me to the final round.",
    "Could we discuss my production Kubernetes deployment?",
    "As a licensed physician, could we connect?",
    "May I introduce my research fellowship?",
  ])(
    "never releases a factual presupposition labeled neutral: %s",
    async (closing) => {
      const { input, provider, recheck } = workflow({
        deadline: performance.now() + 2000,
      });
      const body = fact + " " + closing;
      provider.mockReset().mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? response(tool.name, { items: [{ id: "q1", body }] })
          : linkedinVerdict([
              candidateVerdict(fact),
              {
                scope: "neutral",
                act: "invitation",
                addressee: null,
                text: closing,
              },
            ]),
      );
      await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
        AtomicClaimValidationError,
      );
      expect(recheck).not.toHaveBeenCalled();
    },
  );
});

const roleWithCollaborator =
  "Acme is hiring a Data Engineer to work with the Platform Engineer.";

it.each([
  {
    name: "rejects a collaborator title stated as an opening",
    source: fact,
    candidate: fact,
    target: "Acme has a Platform Engineer opening.",
    supported: false,
  },
  {
    name: "rejects interest in a collaborator title stated as an opening",
    source: fact,
    candidate: fact,
    target: "I'm interested in Acme's Platform Engineer opening.",
    supported: false,
  },
  {
    name: "accepts the actual opening when the post also names a collaborator",
    source: fact,
    candidate: fact,
    target: "I'm interested in Acme's Data Engineer opening.",
    supported: true,
  },
  {
    name: "rejects a collaborator title stated as the recruiting target",
    source: fact,
    candidate: fact,
    target: "Acme is recruiting a Platform Engineer.",
    supported: false,
  },
  {
    name: "accepts a role expressly listed among advertised positions",
    source: fact,
    candidate: fact,
    target: "I'm interested in the Data Engineer opening.",
    opportunity:
      "We're hiring for the following roles: Data Engineer, Platform Engineer.",
    supported: true,
  },
  {
    name: "rejects a changed counted entity before a coordinated action",
    source: "I processed 12 internal audit reports and reviewed the handoff.",
    candidate: "I processed 12 customer audit reports.",
    supported: false,
  },
  {
    name: "accepts the stated counted entity before a coordinated action",
    source: "I processed 12 internal audit reports and reviewed the handoff.",
    candidate: "I processed 12 internal audit reports.",
    supported: true,
  },
  {
    name: "rejects a denied action when a different verb introduces the actor",
    source: "I implemented the audit log and did not design the billing queue.",
    candidate: "I designed the billing queue.",
    supported: false,
  },
  {
    name: "accepts a supported individual action alongside a team denial",
    source:
      "I designed the billing queue in January. Our team did not design the billing queue in January.",
    excerpt: "I designed the billing queue in January.",
    candidate: "I designed the billing queue in January.",
    supported: true,
  },
  {
    name: "rejects a team action when its only citation is an individual denial",
    source: "I did not design the billing queue in January.",
    candidate: "We designed the billing queue in January.",
    supported: false,
  },
  {
    name: "rejects a collaborator role phrased as looking for",
    source: fact,
    candidate: fact,
    target: "Acme is looking for a Platform Engineer.",
    supported: false,
  },
  {
    name: "rejects a collaborator role phrased as an open position",
    source: fact,
    candidate: fact,
    target: "Acme has an open Platform Engineer position.",
    supported: false,
  },
  {
    name: "rejects an advertised role attributed to a different employer",
    source: fact,
    candidate: fact,
    target: "Globex is hiring a Data Engineer.",
    supported: false,
  },
  {
    name: "accepts an advertised role with a remote-work annotation",
    source: fact,
    candidate: fact,
    target: "I'm interested in the Platform Engineer opening.",
    opportunity:
      "We're hiring for the following roles: Data Engineer, Platform Engineer (Remote).",
    supported: true,
  },
  {
    name: "accepts a job title heading in the supplied job description",
    source: fact,
    candidate: fact,
    target: "I'm interested in the Platform Engineer opening.",
    opportunity:
      "## Platform Engineer\n\nHelp Acme build reliable infrastructure.",
    targetExcerpt: "Platform Engineer",
    supported: true,
  },
  {
    name: "rejects exchanged counted work before across two sites.",
    source: "I processed 12 internal audit reports across two sites.",
    candidate: "I processed 12 customer audit reports.",
    supported: false,
  },
  {
    name: "rejects exchanged counted work before submitted by auditors.",
    source: "I processed 12 internal audit reports submitted by auditors.",
    candidate: "I processed 12 customer audit reports.",
    supported: false,
  },
  {
    name: "rejects exchanged counted work before and then reviewed the handoff.",
    source:
      "I processed 12 internal audit reports and then reviewed the handoff.",
    candidate: "I processed 12 customer audit reports.",
    supported: false,
  },
  {
    name: "rejects an action qualified by an adverb in the denial",
    source:
      "I implemented the audit log and I didn't personally design the billing queue.",
    candidate: "I designed the billing queue.",
    supported: false,
  },
  {
    name: "rejects an invented denial of reviewed work",
    source: "I designed the billing queue in January.",
    candidate: "I never designed the billing queue.",
    supported: false,
  },
  {
    name: "accepts an action despite a denial in the same month of another year",
    source:
      "I designed the billing queue in January 2024. I did not design the billing queue in January 2025.",
    excerpt: "I designed the billing queue in January 2024.",
    candidate: "I designed the billing queue in January 2024.",
    supported: true,
  },
  {
    name: "rejects a recipient job-title heading cited as a job opening",
    source: fact,
    candidate: fact,
    target: "I'm interested in the Data Engineer opening.",
    opportunity: "",
    recipientContext: "## Data Engineer\n\nI lead data quality at Acme.",
    targetExcerpt: "## Data Engineer",
    targetSourceId: "target:recipient",
    supported: false,
  },
  {
    name: "accepts hiring under an explicit employer heading",
    source: fact,
    candidate: fact,
    target: "I'm interested in Acme's Data Engineer opening.",
    opportunity: "# Acme\n\nWe're hiring a Data Engineer.",
    targetExcerpt: "We're hiring a Data Engineer.",
    supported: true,
  },
  {
    name: "uses the explicit company field even if a job heading comes first",
    source: fact,
    candidate: fact,
    target: "I'm interested in Acme's Data Engineer opening.",
    opportunity:
      "# Data Engineer\n\nCompany: Acme\n\nWe're hiring a Data Engineer.",
    targetExcerpt: "We're hiring a Data Engineer.",
    supported: true,
  },
  {
    name: "rejects a heading presented as the employer when the company is explicit",
    source: fact,
    candidate: fact,
    target: "I noticed Data Platform is hiring a Data Engineer.",
    opportunity:
      "# Data Platform\n\nCompany: Acme\n\nWe're hiring a Data Engineer.",
    targetExcerpt: "We're hiring a Data Engineer.",
    supported: false,
  },
  {
    name: "accepts a company's name without its legal suffix",
    source: fact,
    candidate: fact,
    target: "Acme is hiring a Data Engineer.",
    opportunity: "Acme Inc. is hiring a Data Engineer.",
    supported: true,
  },
  {
    name: "accepts a faithful hiring observation with natural framing",
    source: fact,
    candidate: fact,
    target: "I noticed Acme is hiring a Data Engineer.",
    supported: true,
  },
  {
    name: "accepts a single listed job with a remote-work annotation",
    source: fact,
    candidate: fact,
    target: "I'm interested in the Data Engineer opening.",
    opportunity: "We're hiring a Data Engineer (Remote).",
    supported: true,
  },
  {
    name: "accepts unchanged counts before paraphrased vendor context",
    source: "I processed 12 invoices issued by vendors.",
    candidate: "I processed 12 invoices from vendors.",
    supported: true,
  },
  {
    name: "accepts unchanged counts before paraphrased error context",
    source: "I processed 12 invoices containing errors.",
    candidate: "I processed 12 invoices with errors.",
    supported: true,
  },
  {
    name: "rejects action contradicted by 'I personally never designed the billing queue.'",
    source: "I personally never designed the billing queue.",
    candidate: "I designed the billing queue.",
    supported: false,
  },
  {
    name: "rejects action contradicted by 'I have never designed the billing queue.'",
    source: "I have never designed the billing queue.",
    candidate: "I designed the billing queue.",
    supported: false,
  },
])(
  "$name even when the judge labels every claim supported",
  async (scenario) => {
    const opportunity = scenario.opportunity ?? roleWithCollaborator;
    const { input, provider, recheck } = workflow({
      ...(scenario.target ? { opportunity } : {}),
      ...(scenario.recipientContext
        ? { recipientContext: scenario.recipientContext }
        : {}),
      deadline: performance.now() + 2_000,
    });
    input.evidence.facts = [{ ...facts[0], content: scenario.source }];
    const body = [scenario.target, scenario.candidate, invite]
      .filter(Boolean)
      .join(" ");
    const verdict = linkedinVerdict([
      ...(scenario.target
        ? [
            {
              scope: "target",
              text: scenario.target,
              verdict: "supported",
              refs: [
                {
                  id: scenario.targetSourceId ?? "target:opportunity",
                  excerpt: scenario.targetExcerpt ?? opportunity,
                },
              ],
            },
          ]
        : []),
      candidateVerdict(scenario.candidate, scenario.excerpt ?? scenario.source),
    ]);
    provider
      .mockReset()
      .mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? response(tool.name, { items: [{ id: "q1", body }] })
          : verdict,
      );

    const result = runReviewedGeneration(input);
    if (scenario.supported) {
      await expect(result).resolves.toMatchObject({ drafts: [{ body }] });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledOnce();
    } else {
      await expect(result).rejects.toMatchObject({ code: "CLAIM_SUPPORT" });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    }
  },
);

it.each([
  { verdict: "supported", factIds: [facts[0].id] },
  { verdict: "confirmed", factIds: [] },
  { verdict: "inconclusive", factIds: [] },
  { verdict: "supported", factIds: ["foreign"] },
])(
  "verifies Overjet gaps before returning guidance or recovering (%j)",
  async ({ verdict, factIds }) => {
    const question =
      verdict === "confirmed"
        ? "Which spectrometer resolved molecular absorption lines?"
        : gapQuestion;
    const { input, provider, admit, recheck } = workflow({
      category: "yc_application",
      questions: [{ id: "q1", question }],
      opportunity: "Overjet is hiring a Forward Deployed Engineer.",
      deadline: performance.now() + 1_000,
    });
    input.evidence.facts[0] = { ...facts[0], content: gapBody };
    provider
      .mockReset()
      .mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [{ id: "q1", gap: "missing_reviewed_facts" }],
        }),
      )
      .mockImplementationOnce(async ({ tool, userPrompt }) => {
        expect(tool.name).toBe("verify_reviewed_wording");
        expect(JSON.parse(userPrompt).items).toEqual([
          { id: "q1", question, gap: "missing_reviewed_facts" },
        ]);
        return response(tool.name, {
          items: [{ id: "q1", gap: verdict, factIds }],
        });
      })
      .mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [{ id: "q1", body: gapBody }],
        }),
      )
      .mockResolvedValueOnce(
        batchVerdict(
          gapBody
            .split(". ")
            .map((sentence, i) =>
              candidateVerdict(i === 0 ? sentence + "." : sentence),
            ),
        ),
      );
    if (verdict === "supported" && factIds[0] === facts[0].id) {
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: gapBody }],
      });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(admit.mock.calls.map(([step]) => step)).toEqual([2, 3, 4]);
      expect(recheck).toHaveBeenCalled();
    } else {
      await expect(runReviewedGeneration(input)).rejects.toMatchObject(
        verdict === "confirmed"
          ? { questionNumbers: [1] }
          : { code: expect.stringMatching(/^CLAIM_/) },
      );
      expect(provider).toHaveBeenCalledTimes(2);
      expect(admit.mock.calls.map(([step]) => step)).toEqual([2]);
    }
  },
);

it.each([
  "success",
  "again",
  "denied",
  "expired",
  "stale",
  "unsupported",
  "false_production",
  "unsupported_merged_assertion",
  "wrong_source",
  "after_repair",
])(
  "retries only verified formatting failures within the existing budget (%s)",
  async (scenario) => {
    const { input, provider, admit, recheck } = workflow({
      deadline: performance.now() + 1_000,
    });
    const log = vi.spyOn(input.logger, "info");
    const statement = "I created an audit log for the Harbor Audit prototype.";
    // v14: the server strips the invitation, so the second assertion that the merged span
    // crosses is a second reviewed sentence rather than the invitation.
    const tested = "I tested it on sample cases.";
    input.evidence.facts = [{ ...facts[0], content: fact + " " + tested }];
    const body = [
      statement,
      tested,
      ...(scenario === "false_production"
        ? ["I deployed the Harbor Audit prototype in production."]
        : scenario === "unsupported_merged_assertion"
          ? ["I won a Nobel Prize."]
          : []),
      invite,
    ].join(" ");
    const draft = response("return_reviewed_wording", {
      items: [{ id: "q1", body }],
    });
    const good = linkedinVerdict([
      candidateVerdict(statement, fact),
      candidateVerdict(tested),
    ]);
    const merged = candidateVerdict(
      body.slice(0, -(" " + invite).length),
      fact + " " + tested,
      scenario === "unsupported" ? "unsupported" : "supported",
    );
    if (scenario === "wrong_source") merged.refs[0]!.id = "foreign";
    const bad = linkedinVerdict([merged]);
    provider.mockReset().mockResolvedValueOnce(draft);
    if (scenario === "after_repair") {
      provider
        .mockResolvedValueOnce(
          linkedinVerdict([
            candidateVerdict(statement, fact, "unsupported"),
            candidateVerdict(tested),
          ]),
        )
        .mockResolvedValueOnce(draft)
        .mockResolvedValueOnce(bad);
    } else {
      provider
        .mockResolvedValueOnce(bad)
        .mockResolvedValueOnce(scenario === "again" ? bad : good);
    }
    if (scenario === "denied")
      admit
        .mockResolvedValueOnce({ allowed: true, attemptId: "lease" })
        .mockResolvedValueOnce({ allowed: false, unavailable: true });
    if (scenario === "expired")
      recheck.mockImplementation(() => {
        input.deadline = performance.now() - 1;
      });
    if (scenario === "stale")
      recheck.mockRejectedValue(new AtomicClaimValidationError("CLAIM_SOURCE"));
    if (scenario === "success") {
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
      expect(log).toHaveBeenCalledWith({
        event: "reviewed.workflow.decision",
        decisionVersion: 1,
        phase: "verifier",
        ordinal: 2,
        result: "reverify",
        reasonCodes: ["proof_format"],
      });
      const first = JSON.parse(provider.mock.calls[1]![0].userPrompt);
      const second = JSON.parse(provider.mock.calls[2]![0].userPrompt);
      expect(second.items).toEqual(first.items);
      expect(recheck).toHaveBeenCalledTimes(2);
    } else if (scenario === "expired") {
      await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
        Anthropic.APIConnectionTimeoutError,
      );
    } else {
      await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(Error);
    }
    expect(provider).toHaveBeenCalledTimes(
      scenario === "after_repair"
        ? 4
        : ["success", "again"].includes(scenario)
          ? 3
          : 2,
    );
    expect(admit.mock.calls.map(([step]) => step)).toEqual(
      scenario === "after_repair"
        ? [2, 3, 4]
        : ["success", "again", "denied"].includes(scenario)
          ? [2, 3]
          : [2],
    );
  },
);

it.each(["short", "scope"])(
  "repairs only the %s application answer and checks both final answers",
  async (kind) => {
    const payment =
      "I added an alert for failed payments when operators had to reconcile transfers by hand. I wrote instructions for investigating authorization errors and documented where operators should record a refund decision. The alert gave staff a shared starting point for triage and a place to capture examples for the morning shift.";
    const { input, provider, admit, recheck } = workflow({
      category: "yc_application",
      questions: [
        { id: "q1", question: gapQuestion },
        { id: "q2", question: "How did you handle failed payments?" },
      ],
      opportunity: "The role involves payment systems.",
      deadline: performance.now() + 1500,
    });
    input.evidence.facts = [
      { ...facts[0], content: gapBody },
      { ...facts[1], content: payment },
    ];
    const answers = [
      { id: "q1", body: gapBody },
      { id: "q2", body: payment },
    ];
    const proofs = answers.map(({ id, body }, index) => ({
      id,
      relevance: "relevant",
      spans: body.match(/[^.]+\./gu)!.map((text) => ({
        ...candidateVerdict(text.trim()),
        refs: [{ id: facts[index]!.id, excerpt: body }],
      })),
    }));
    provider.mockReset().mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [
          answers[0],
          kind === "short" ? { id: "q2", body: second } : answers[1],
        ],
      }),
    );
    if (kind === "scope") {
      const mixed = structuredClone(proofs);
      mixed[1]!.spans[0]!.refs.push({
        id: "target:opportunity",
        excerpt: input.opportunity,
      });
      provider.mockResolvedValueOnce(
        response("verify_reviewed_wording", { items: mixed }),
      );
    }
    if (kind === "short")
      provider.mockImplementationOnce(async ({ userPrompt, tool }) => {
        expect(JSON.parse(userPrompt).requestedIds).toEqual(["q2"]);
        return response(tool.name, { items: [answers[1]] });
      });
    provider.mockImplementationOnce(async ({ userPrompt, tool }) => {
      expect(
        JSON.parse(userPrompt).items.map((i: { body: string }) => i.body),
      ).toEqual([gapBody, payment]);
      return response(tool.name, { items: [...proofs].reverse() });
    });
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: answers,
    });
    expect(admit.mock.calls.map(([step]) => step)).toEqual([2, 3]);
    expect(recheck).toHaveBeenCalledExactlyOnceWith(
      input.evidence.facts,
      [gapBody, payment],
      expect.anything(),
    );
  },
);

it("reverifies an anchored formatting failure along with a repaired gap", async () => {
  const { input, provider, admit, recheck } = workflow({
    category: "yc_application",
    questions: [
      { id: "q1", question: gapQuestion },
      { id: "q2", question: "How did you handle failed payments?" },
    ],
    deadline: performance.now() + 2_000,
  });
  const paymentAnswer =
    "I added an alert for failed payments when operators had to reconcile transfers by hand. I wrote instructions for investigating authorization errors and documented where operators should record a refund decision. The alert gave staff a shared starting point for triage and a place to capture examples for the morning shift.";
  input.evidence.facts = [
    { ...facts[0], content: gapBody },
    { ...facts[1], content: paymentAnswer },
  ];
  const splitSpans = (body: string, id: string) =>
    body.match(/[^.]+\./gu)!.map((text) => ({
      ...candidateVerdict(text.trim(), body),
      refs: [{ id, excerpt: body }],
    }));
  provider
    .mockReset()
    .mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [
          { id: "q1", body: gapBody },
          { id: "q2", gap: "missing_reviewed_facts" },
        ],
      }),
    )
    .mockResolvedValueOnce(
      response("verify_reviewed_wording", {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            spans: [candidateVerdict(gapBody)],
          },
          { id: "q2", gap: "supported", factIds: [facts[1].id] },
        ],
      }),
    )
    .mockImplementationOnce(async ({ tool, userPrompt }) => {
      expect(tool.name).toBe("return_reviewed_wording");
      expect(JSON.parse(userPrompt).requestedIds).toEqual(["q2"]);
      return response(tool.name, {
        items: [{ id: "q2", body: paymentAnswer }],
      });
    })
    .mockResolvedValueOnce(
      response("verify_reviewed_wording", {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            spans: splitSpans(gapBody, facts[0].id),
          },
          {
            id: "q2",
            relevance: "relevant",
            spans: splitSpans(paymentAnswer, facts[1].id),
          },
        ],
      }),
    );

  await expect(runReviewedGeneration(input)).resolves.toMatchObject({
    drafts: [
      { id: "q1", body: gapBody },
      { id: "q2", body: paymentAnswer },
    ],
  });
  expect(provider).toHaveBeenCalledTimes(4);
  expect(admit.mock.calls.map(([step]) => step)).toEqual([2, 3, 4]);
  expect(recheck).toHaveBeenCalledTimes(2);
});

it.each([
  "initial_mixed",
  "initial_missing_span",
  "repair",
  "conflicting_verdicts",
])(
  "returns original positions only for independently confirmed gaps (%s)",
  async (scenario) => {
    const mixed = scenario.startsWith("initial_");
    const questions = mixed
      ? [
          { id: "q1", question: gapQuestion },
          {
            id: "q2",
            question: "Which spectrometer resolved molecular absorption lines?",
          },
        ]
      : [{ id: "q1", question: gapQuestion }];
    const { input, provider, recheck } = workflow({
      category: "yc_application",
      questions,
      deadline: performance.now() + 1_000,
    });
    input.evidence.facts[0] = { ...facts[0], content: gapBody };
    const gap = (id: string) => ({ id, gap: "missing_reviewed_facts" });
    const first = { id: "q1", body: gapBody };
    const item = {
      id: "q1",
      relevance: "irrelevant",
      spans: gapBody
        .split(". ")
        .map((sentence, i) =>
          candidateVerdict(i === 0 ? sentence + "." : sentence),
        ),
    };
    const proof = (id: string, state: string, ids: string[] = []) => ({
      id,
      gap: state,
      factIds: ids,
    });
    provider.mockReset().mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: mixed
          ? [gap("q2"), first]
          : scenario === "repair"
            ? [first]
            : [gap("q1")],
      }),
    );
    provider.mockResolvedValueOnce(
      response("verify_reviewed_wording", {
        items: mixed
          ? [
              proof("q2", "confirmed"),
              {
                ...item,
                relevance: "relevant",
                spans: [
                  candidateVerdict(
                    scenario === "initial_missing_span"
                      ? gapBody.split(". ")[0]! + "."
                      : gapBody,
                  ),
                ],
              },
            ]
          : scenario === "repair"
            ? [item]
            : [proof("q1", "supported", [facts[0].id])],
      }),
    );
    if (!mixed) {
      provider
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [gap("q1")] }),
        )
        .mockResolvedValueOnce(
          response("verify_reviewed_wording", {
            items: [proof("q1", "confirmed")],
          }),
        );
    }
    await expect(runReviewedGeneration(input)).rejects.toMatchObject(
      scenario === "conflicting_verdicts"
        ? { code: "CLAIM_SUPPORT" }
        : { questionNumbers: [mixed ? 2 : 1] },
    );
    expect(provider).toHaveBeenCalledTimes(mixed ? 2 : 4);
    expect(recheck).not.toHaveBeenCalled();
  },
);

it.each(["target:opportunity", "target:recipient", "[recipient]"])(
  "refuses to put private citation markers in the visible draft (%s)",
  async (marker) => {
    const { input, provider, admit } = workflow();
    const body = "Acme is hiring a Platform Engineer " + marker + ". " + invite;
    provider
      .mockReset()
      .mockResolvedValueOnce(
        response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(admit).not.toHaveBeenCalled();
  },
);

describe("ALE-84 reviewed LinkedIn invitations", () => {
  const projects = [
    {
      ...facts[0],
      title: "Refund agent",
      content:
        "I built a refund agent that checks refund policy. " +
        "The support team documented how operators review the decision before taking the next step. ".repeat(
          3,
        ),
    },
    {
      ...facts[1],
      title: "Device provisioning",
      content: "I automated BIOS setup on enterprise devices.",
    },
  ];
  const hiring =
    "Cal is recruiting a Founding AI Engineer for an AI security startup.";
  const hp = "The opening involves enterprise device provisioning.";
  const profile = "# Cal Carlisle\nAI Search Partner";
  const note = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  const target = (text: string, source: string, id = "target:opportunity") => ({
    scope: "target",
    text,
    verdict: "supported",
    refs: [{ id, excerpt: source }],
  });
  const contribution = (index: number) => {
    const project = projects[index]!;
    const text = project.content.split(". ")[0]!.replace(/\.?$/u, ".");
    return {
      scope: "candidate",
      text,
      verdict: "supported",
      refs: [{ id: project.id, excerpt: text }],
    };
  };
  // The fixture's recipient is corroborated, so every released note opens with "Hi Cal,".
  const toCal = (middle: string, closing = invite) =>
    composed(middle, closing, "Hi Cal,");
  function fixture(opportunity: string, limit: 200 | 300 = 200) {
    const result = workflow({
      opportunity,
      recipientContext: profile,
      recipientFirstName: "Cal",
      connectionNoteLimit: limit,
      deadline: performance.now() + 2_000,
    });
    result.input.evidence = {
      ...result.input.evidence,
      facts: projects,
      projectTitles: new Map(
        projects.map(({ rootId, title }) => [rootId, title]),
      ),
    };
    result.provider.mockReset();
    return result;
  }
  it("normalizes a prose dash before the verifier sees the final wording", async () => {
    const { input, provider, recheck } = fixture(hp);
    const text = "I automated BIOS setup, on enterprise devices.";
    const spans = [{ ...contribution(1), text }, target(hp, hp)];
    const body = text + " " + hp;
    provider
      .mockResolvedValueOnce(note(body.replace(",", " —")))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    const result = await runReviewedGeneration(input);
    expect(result.drafts[0]?.body).toBe(toCal(body));
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
    ).toBe(body);
    expect(recheck).toHaveBeenCalledWith(
      [projects[1]],
      [toCal(body)],
      expect.anything(),
    );
  });

  it.each([false, true])(
    "keeps the greeting, repairs the 205/200 middle and still remaps mixed proof (%s)",
    async (mixed) => {
      const { input, provider, recheck } = fixture(hp);
      const long =
        "I automated BIOS setup on enterprise devices during a supervised pilot and documented the firmware checks for support staff.";
      const text =
        "I automated BIOS setup on enterprise devices during a supervised pilot and documented the firmware checks.";
      const reviewed = { ...projects[1]!, content: text };
      input.evidence.facts = [
        { ...reviewed, id: reviewed.id + ".long", content: long },
        reviewed,
      ];
      const work = {
        ...contribution(1),
        text,
        refs: [{ id: reviewed.id, excerpt: text }],
      };
      const original = [hp, long].join(" ");
      const body = [hp, text].join(" ");
      expect(composed(original, invite, "Hi Cal,").length).toBe(205);
      provider
        .mockResolvedValueOnce(note(composed(original, invite, "Hi Cal,")))
        .mockResolvedValueOnce(note(body));
      if (mixed) {
        provider.mockResolvedValueOnce(
          linkedinVerdict([
            target(hp, hp),
            { ...work, refs: [...work.refs, ...target(hp, hp).refs] },
          ]),
        );
      }
      provider.mockResolvedValueOnce(linkedinVerdict([target(hp, hp), work]));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: composed(body, invite, "Hi Cal,") }],
      });
      expect(provider).toHaveBeenCalledTimes(mixed ? 4 : 3);
      const repair = JSON.parse(provider.mock.calls[1]![0].userPrompt);
      expect(repair.revision[0].length).toEqual({
        actual: original.length,
        maximum: 172,
        minimumReduction: original.length - 172,
      });
      expect(
        JSON.parse(provider.mock.calls[2]![0].userPrompt).items[0].body,
      ).toBe(body);
      expect(recheck).toHaveBeenCalledWith(
        [reviewed],
        [composed(body, invite, "Hi Cal,")],
        expect.anything(),
      );
    },
  );

  it.each([1, 0, 1.5, 99])(
    "resolves only supplied post sentence numbers (%s)",
    async (number) => {
      const sentence =
        "We’re building tools that red team autonomous AI agents.";
      const { input, provider, recheck } = fixture(
        sentence + " Visit our website to apply.",
        300,
      );
      const work = contribution(0);
      const detail = "I noticed your work on red teaming autonomous AI agents.";
      const body = detail + " " + work.text;
      provider.mockResolvedValueOnce(note(body)).mockResolvedValueOnce(
        linkedinVerdict([
          {
            ...target(detail, sentence),
            refs: [{ opportunitySentence: number }],
          },
          work,
        ]),
      );
      const result = runReviewedGeneration(input);
      if (number !== 1) {
        await expect(result).rejects.toMatchObject({ code: "CLAIM_SOURCE" });
        expect(recheck).not.toHaveBeenCalled();
      } else {
        await expect(result).resolves.toMatchObject({
          drafts: [
            {
              body: toCal(body, ROLE_CLOSING),
              claims: [
                {
                  source_id: "target:opportunity",
                  supporting_excerpt: sentence,
                },
                expect.anything(),
              ],
            },
          ],
        });
        expect(
          JSON.parse(provider.mock.calls[1]![0].userPrompt)
            .opportunitySentences,
        ).toEqual([{ number: 1, text: sentence }]);
      }
      expect(provider).toHaveBeenCalledTimes(2);
    },
  );
  it("distinguishes both attribution passes without recording any source data", async () => {
    const { input, provider } = fixture(hp, 200);
    const log = vi.spyOn(input.logger, "info");
    const work = contribution(1);
    const opening = target(hp, hp);
    const first = [{ ...work, refs: [...work.refs, ...opening.refs] }];
    provider
      .mockResolvedValueOnce(note(work.text))
      .mockResolvedValueOnce(linkedinVerdict(first))
      .mockResolvedValueOnce(linkedinVerdict(first));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "reverify",
      phase: "verifier",
      ordinal: 2,
      reasonCodes: ["mixed_candidate_target_refs"],
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "reject",
      phase: "reverify",
      ordinal: 3,
      reasonCodes: ["mixed_candidate_target_refs"],
    });
  });
  it("records missing job proof when the judge rated a candidate-only draft relevant", async () => {
    const { input, provider } = fixture(hp, 300);
    const log = vi.spyOn(input.logger, "info");
    const work = contribution(1);
    provider
      .mockResolvedValueOnce(note(work.text))
      .mockResolvedValueOnce(linkedinVerdict([work]))
      .mockResolvedValueOnce(note(work.text + " " + hp))
      .mockResolvedValueOnce(linkedinVerdict([work, target(hp, hp)]));
    await expect(runReviewedGeneration(input)).resolves.toHaveProperty(
      "drafts",
    );
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "rewrite",
      phase: "verifier",
      ordinal: 2,
      reasonCodes: ["missing_opportunity_proof"],
    });
  });
  it("distinguishes the rewrite trigger from a replacement rejected before re-verification", async () => {
    const { input, provider } = fixture(hp, 300);
    const log = vi.spyOn(input.logger, "info");
    const work = contribution(1);
    provider
      .mockResolvedValueOnce(note(work.text))
      .mockResolvedValueOnce(linkedinVerdict([work]))
      .mockResolvedValueOnce(
        note(
          "This reviewed project covers device provisioning. "
            .repeat(7)
            .slice(0, 320) + ".",
        ),
      );
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      ReviewedNoteLimitError,
    );
    expect(provider).toHaveBeenCalledTimes(3);
    const decisions = log.mock.calls
      .map(([fields]) => fields)
      .filter(
        (fields) =>
          typeof fields !== "string" &&
          fields.event === "reviewed.workflow.decision",
      );
    expect(decisions).toEqual([
      {
        event: "reviewed.workflow.decision",
        decisionVersion: 1,
        phase: "verifier",
        ordinal: 2,
        result: "rewrite",
        reasonCodes: ["missing_opportunity_proof"],
      },
      {
        event: "reviewed.workflow.decision",
        decisionVersion: 1,
        phase: "repair",
        ordinal: 3,
        result: "reject",
        reasonCodes: ["channel_limit"],
        limits: [
          {
            position: 1,
            // 321-character middle plus "Hi Cal, " and " Open to connecting?"
            actual: 349,
            minimum: 1,
            maximum: 300,
            unit: "characters",
          },
        ],
      },
    ]);
  });
  it.each([
    [200, 268],
    [300, 329],
  ] as const)(
    "edits the measured %i-character note once before verifying it",
    async (limit, length) => {
      const { input, provider, recheck } = workflow({
        opportunity: hiring,
        connectionNoteLimit: limit,
        deadline: performance.now() + 2000,
        userPrompt: JSON.stringify({
          facts,
          opportunity: hiring,
          limits: { maximum: limit, unit: "characters" },
        }),
      });
      provider.mockReset();
      const compact = fact + " " + hiring;
      const courtesy =
        "I would welcome the opportunity to hear more about the role and the challenges ahead. Thank you for your time. I look forward to hearing from you.";
      const extra =
        " I would welcome the opportunity to hear more about the role.";
      const original = compact + " " + courtesy + (limit === 300 ? extra : "");
      expect(original.length).toBe(length);
      provider
        .mockResolvedValueOnce(note(original))
        .mockResolvedValueOnce(note(compact))
        .mockResolvedValueOnce(
          linkedinVerdict([candidateVerdict(fact), target(hiring, hiring)]),
        );
      const log = vi.spyOn(input.logger, "info");
      const result = await runReviewedGeneration(input);
      const released = composed(compact, limit === 300 ? ROLE_CLOSING : invite);
      expect(result.drafts[0]?.body).toBe(released);
      const repair = JSON.parse(provider.mock.calls[1]![0].userPrompt);
      expect(repair.original).toEqual(JSON.parse(input.userPrompt));
      // The server drops the invented commitment; the middle must leave room for the closing.
      const middle = original.replace(
        " I look forward to hearing from you.",
        "",
      );
      expect(repair.revision).toMatchObject([
        {
          id: "q1",
          body: middle,
          length: {
            actual: middle.length,
            maximum: limit - 20,
            minimumReduction: middle.length - (limit - 20),
          },
        },
      ]);
      expect(repair.revision[0].rejected).toContain(KEEP_OPPORTUNITY);
      // The verifier only ever sees the fitting note.
      expect(provider.mock.calls[2]![0].tool.name).toBe(
        "verify_reviewed_wording",
      );
      expect(
        JSON.parse(provider.mock.calls[2]![0].userPrompt).items[0].body,
      ).toBe(compact);
      expect(recheck).toHaveBeenCalledExactlyOnceWith(
        [facts[0]],
        [released],
        expect.anything(),
      );
      expect(JSON.stringify(log.mock.calls)).not.toContain(fact);
      expect(provider).toHaveBeenCalledTimes(3);
    },
  );

  it("never releases an unsupported claim that survives a length repair", async () => {
    const { input, provider, recheck } = workflow({
      deadline: performance.now() + 2000,
      opportunity: hiring,
    });
    const falseClaim =
      "I deployed Harbor Audit in production and operated it continuously for the support department across all of its regional customer service offices.";
    const original = falseClaim + " " + hiring;
    expect(original.length).toBeGreaterThan(200);
    const shortened = "I deployed Harbor Audit in production. " + hiring;
    provider
      .mockReset()
      .mockResolvedValueOnce(note(original))
      .mockResolvedValueOnce(note(shortened))
      .mockResolvedValueOnce(
        linkedinVerdict([
          candidateVerdict(
            "I deployed Harbor Audit in production.",
            fact,
            "contradicted",
          ),
          target(hiring, hiring),
        ]),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    // writer, length repair, verifier: no unverifiable fourth call is paid for
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
  });
  it("tells the actor-attribution repair to keep the opportunity sentence, then releases a compliant rewrite", async () => {
    const { input, provider, recheck } = fixture(hp, 300);
    const work = contribution(1);
    const actor = target(
      "I'm excited about the Founding AI Engineer opening.",
      hp,
    );
    const compliant = work.text + " " + hp;
    provider
      .mockResolvedValueOnce(note(work.text + " " + actor.text))
      .mockResolvedValueOnce(linkedinVerdict([work, actor]))
      .mockResolvedValueOnce(note(compliant))
      .mockResolvedValueOnce(linkedinVerdict([work, target(hp, hp)]));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(compliant, ROLE_CLOSING) }],
    });
    const { revision } = JSON.parse(provider.mock.calls[2]![0].userPrompt);
    expect(revision[0].rejected).toContain(KEEP_OPPORTUNITY);
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("does not ask for an opportunity sentence when the post has no substantive detail", async () => {
    const { input, provider } = fixture("", 300);
    const work = contribution(1);
    const actor = target(
      "I'm excited about the Founding AI Engineer opening.",
      hp,
    );
    provider
      .mockResolvedValueOnce(note(work.text + " " + actor.text))
      .mockResolvedValueOnce(linkedinVerdict([work, actor]))
      .mockResolvedValueOnce(note(work.text));
    await runReviewedGeneration(input).catch(() => undefined);
    const { revision } = JSON.parse(provider.mock.calls[2]![0].userPrompt);
    expect(revision[0].rejected).not.toContain(KEEP_OPPORTUNITY);
  });

  it("asks for a complete replacement when the prepared note is empty", async () => {
    const { input, provider } = fixture(hiring);
    const body = hiring + " " + contribution(0).text;
    provider
      .mockResolvedValueOnce(note("   "))
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(
        linkedinVerdict([target(hiring, hiring), contribution(0)]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
    const { revision } = JSON.parse(provider.mock.calls[1]![0].userPrompt);
    expect(revision[0]).not.toHaveProperty("length");
    expect(revision[0].rejected[0]).toContain("minimum and maximum");
  });

  it("rejects a length repair whose candidate claim is contradicted", async () => {
    const { input, provider, recheck } = workflow({
      opportunity: hiring,
      deadline: performance.now() + 2000,
    });
    const long =
      fact +
      " " +
      hiring +
      " I would welcome the opportunity to discuss this in more detail.".repeat(
        2,
      );
    const falseClaim = "I deployed Harbor Audit in production.";
    provider
      .mockReset()
      .mockResolvedValueOnce(note(long))
      .mockResolvedValueOnce(note(falseClaim + " " + hiring))
      .mockResolvedValueOnce(
        linkedinVerdict([
          candidateVerdict(falseClaim, fact, "contradicted"),
          target(hiring, hiring),
        ]),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    "requires a readable complete thought after compression (repaired=%s)",
    async (repaired) => {
      const { input, provider, recheck } = fixture("");
      const work = contribution(1);
      const fragment = "Enterprise devices, BIOS setup.";
      const unclear = response("verify_reviewed_wording", {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            readability: "unclear",
            spans: [{ ...work, text: fragment }],
          },
        ],
      });
      const log = vi.spyOn(input.logger, "info");
      provider
        .mockResolvedValueOnce(note(fragment))
        .mockResolvedValueOnce(unclear)
        .mockResolvedValueOnce(note(repaired ? work.text : fragment))
        .mockResolvedValueOnce(
          repaired
            ? response("verify_reviewed_wording", {
                items: [
                  {
                    id: "q1",
                    relevance: "relevant",
                    readability: "clear",
                    spans: [work],
                  },
                ],
              })
            : unclear,
        );
      if (repaired)
        await expect(runReviewedGeneration(input)).resolves.toMatchObject({
          drafts: [{ body: toCal(work.text) }],
        });
      else
        await expect(runReviewedGeneration(input)).rejects.toMatchObject({
          code: "CLAIM_COVERAGE",
        });
      expect(recheck).toHaveBeenCalledTimes(repaired ? 1 : 0);
      expect(provider).toHaveBeenCalledTimes(4);
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "rewrite",
          reasonCodes: ["unclear_wording"],
        }),
      );
    },
  );
  it("shortens the 204/200 note before the verifier sees it", async () => {
    const { input, provider, admit } = fixture(hiring);
    const log = vi.spyOn(input.logger, "info");
    const body = hiring + " " + contribution(0).text;
    const long =
      body +
      " I would welcome a conversation about how that experience relates to your opportunity.";
    expect(long.length).toBe(204);
    provider
      .mockResolvedValueOnce(note(long))
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(
        linkedinVerdict([target(hiring, hiring), contribution(0)]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
    expect(provider.mock.calls.map(([p]) => p.tool.name)).toEqual([
      "return_reviewed_wording",
      "return_reviewed_wording",
      "verify_reviewed_wording",
    ]);
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      phase: "writer",
      ordinal: 1,
      result: "rewrite",
      reasonCodes: ["channel_limit"],
      limits: [
        {
          position: 1,
          // 204-character middle plus "Hi Cal, " and " Open to connecting?"
          actual: 232,
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      ],
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      phase: "verifier",
      ordinal: 3,
      result: "release",
      reasonCodes: [],
    });
    expect(admit).toHaveBeenCalledTimes(2);
  });
  it.each(["first-person interest", "actor change"])(
    "requires fresh separate proof after %s",
    async (kind) => {
      const cal = kind === "first-person interest";
      const opening = cal ? hiring : hp;
      const { input, provider, recheck, admit } = fixture(
        opening,
        kind === "actor change" ? 200 : 300,
      );
      const log = vi.spyOn(input.logger, "info");
      const work = contribution(cal ? 0 : 1);
      const opportunity = target(opening, opening);
      const disputed = cal
        ? [
            target(
              "I'm excited about the Founding AI Engineer opening.",
              hiring,
            ),
            work,
          ]
        : [
            { ...work, text: work.text.slice(0, -1) + "," },
            target("which relates to enterprise device provisioning.", hp),
          ];
      const body = work.text + " " + opening;
      provider
        .mockResolvedValueOnce(note(disputed.map((s) => s.text).join(" ")))
        .mockResolvedValueOnce(linkedinVerdict(disputed))
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(linkedinVerdict([work, opportunity]));
      const released = toCal(body, cal ? ROLE_CLOSING : invite);
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: released }],
      });
      expect(provider).toHaveBeenCalledTimes(4);
      const expected =
        kind === "first-person interest"
          ? "candidate_actor_in_target"
          : "inherited_actor_scope_conflict";
      expect(log).toHaveBeenCalledWith({
        event: "reviewed.workflow.decision",
        decisionVersion: 1,
        result: "rewrite",
        phase: "verifier",
        ordinal: 2,
        reasonCodes: expect.arrayContaining([expected]),
      });
      expect(admit).toHaveBeenCalledTimes(3);
      expect(recheck).toHaveBeenCalledExactlyOnceWith(
        [projects[cal ? 0 : 1]],
        [released],
        expect.anything(),
      );
    },
  );
  it.each(["candidate", "target"])(
    "corrects a mixed %s citation against the unchanged note",
    async (scope) => {
      const { input, provider, recheck } = fixture(hp);
      const work = contribution(1);
      const opening = target(hp, hp);
      const body = work.text + " " + opening.text;
      const mixed = {
        ...(scope === "candidate" ? work : opening),
        refs: [...work.refs, ...opening.refs],
      };
      provider
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(
          linkedinVerdict(
            scope === "candidate" ? [mixed, opening] : [work, mixed],
          ),
        )
        .mockResolvedValueOnce(linkedinVerdict([work, opening]));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: toCal(body) }],
      });
      expect(provider.mock.calls.map(([p]) => p.tool.name)).toEqual([
        "return_reviewed_wording",
        "verify_reviewed_wording",
        "verify_reviewed_wording",
      ]);
      const correction = JSON.parse(provider.mock.calls[2]![0].userPrompt);
      expect(correction.proofCorrection).toContain("Keep the exact draft");
      expect(correction.items[0].body).toBe(body);
      expect(recheck).toHaveBeenCalledTimes(1);
    },
  );
  it("preserves an independent unsupported finding when another span mixes references", async () => {
    const { input, provider, recheck } = fixture(hp);
    const work = contribution(1),
      opening = target(hp, hp);
    const unsupported = "I earned a robotics fellowship.";
    const body = [work.text, unsupported, opening.text].join(" ");
    const verdict = () =>
      linkedinVerdict([
        { ...work, refs: [...work.refs, ...opening.refs] },
        {
          text: unsupported,
          scope: "candidate",
          verdict: "unsupported",
          refs: [],
        },
        opening,
      ]);
    // The adverse finding is never erased by re-segmenting; it gets its one rewrite, which repeats it.
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(verdict())
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(verdict());
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });
  it("keeps an independent irrelevant verdict when citations mix", async () => {
    const { input, provider, recheck } = fixture(hp);
    const work = contribution(1),
      opening = target(hp, hp);
    const mixed = { ...work, refs: [...work.refs, ...opening.refs] };
    const verdict = () =>
      response("verify_reviewed_wording", {
        items: [
          {
            id: "q1",
            readability: "clear",
            relevance: "irrelevant",
            spans: [mixed, opening],
          },
        ],
      });
    provider
      .mockResolvedValueOnce(note(work.text + " " + hp))
      .mockResolvedValueOnce(verdict())
      .mockResolvedValueOnce(note(work.text + " " + hp))
      .mockResolvedValueOnce(verdict());
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each(["unknown fact", "fabricated excerpt"])(
    "does not repair ambiguous wording with invalid proof (%s)",
    async (kind) => {
      const { input, provider, recheck } = fixture(hiring);
      const interest = target(
        hiring,
        kind === "unknown fact" ? hiring : "not in the post",
        kind === "unknown fact" ? "evidence:foreign" : "target:opportunity",
      );
      const spans = [interest, contribution(0)];
      provider
        .mockResolvedValueOnce(note(spans.map((s) => s.text).join(" ")))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      // A quotation missing from its source gets one corrected mapping; an unknown source none.
      if (kind === "fabricated excerpt")
        provider.mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SOURCE",
      });
      expect(provider).toHaveBeenCalledTimes(
        kind === "fabricated excerpt" ? 3 : 2,
      );
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it("never approves a repeated mixed proof or spends a fifth call", async () => {
    const { input, provider, recheck } = fixture(hp);
    const work = contribution(1);
    const mixed = { ...work, refs: [...work.refs, ...target(hp, hp).refs] };
    provider.mockImplementation(async ({ tool }) =>
      tool.name === "return_reviewed_wording"
        ? note(work.text)
        : linkedinVerdict([mixed]),
    );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each([0, 1])(
    "grounds the specific post with the same pool and a server closing (%i)",
    async (index) => {
      const opening = index ? hp : hiring;
      const { input, provider, recheck } = fixture(opening, index ? 300 : 200);
      const intro = target(opening, opening);
      const proof = contribution(index);
      const spans = index ? [proof, intro] : [intro, proof];
      const body = spans.map((s) => s.text).join(" ");
      expect(projects[0]!.content.length).toBeGreaterThan(200);
      // The writer's own greeting is removed; the server adds the corroborated one.
      provider
        .mockResolvedValueOnce(note(index ? body : "Hi Cal, " + body))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [
          {
            body: toCal(body, index ? ROLE_CLOSING : invite),
            usedSources: [{ id: projects[index]!.id }],
          },
        ],
      });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );
  const header = "Cal Carlisle\n• 2nd\nAI Search Partner\n4d •\nFollow";
  const callsToAction = new Map([
    ["post CTA", "Please reach out."],
    ["DM invitation", "DM me if you're interested."],
    ["message invitation", "Drop me a message if you’re interested."],
    ["DM courtesy", "Feel free to DM me."],
    ["reach-out condition", "Reach out if interested."],
    ["link-only application", "Apply using the link below."],
    ["short application", "Apply below."],
    ["link with preposition", "Please apply at the link below."],
    ["résumé request", "Send me your resume."],
    ["opening condition", "If interested, please reach out."],
    ["request for details", "DM me for the job description."],
  ]);
  it.each([
    header + "\n\n#AI",
    "General networking.\nPlease reach out.",
    "I’d love to connect.",
    "Let’s connect!",
    ...callsToAction.values(),
  ])(
    "accepts a sparse networking introduction without a claim about the opportunity (%s)",
    async (opportunity) => {
      const { input, provider } = fixture(opportunity);
      const proof = contribution(0);
      provider
        .mockResolvedValueOnce(note(proof.text))
        .mockResolvedValueOnce(linkedinVerdict([proof]));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: toCal(proof.text) }],
      });
      expect(provider).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    "candidate only",
    "profile only",
    "copied byline",
    "inline byline",
    "middle-dot byline",
    "padded byline",
    ...callsToAction.keys(),
    "middle hashtag",
    "mixed refs",
    "one-letter ref",
    "company description",
  ])("repairs a %s hiring note even when marked relevant", async (kind) => {
    const substantive =
      kind === "company description"
        ? "We build fraud detection software."
        : hiring;
    const callToAction = callsToAction.get(kind);
    const copiedHeader =
      kind === "middle-dot byline"
        ? header.replace("\n•", " ·").replace("4d •", "4d ·")
        : kind === "inline byline"
          ? header.replace("\n•", " •")
          : header;
    const { input, provider } = fixture(
      kind === "company description"
        ? substantive
        : copiedHeader +
            "\n\n" +
            substantive +
            "\n\n#AI" +
            "\n\nPlease reach out." +
            (callToAction && callToAction !== "Please reach out."
              ? "\n\n" + callToAction
              : ""),
    );
    const proof = contribution(0);
    const weakTarget = callToAction
      ? target("I saw your invitation to reach out.", callToAction)
      : kind === "middle hashtag"
        ? target("I noticed the #AI hashtag.", "#AI")
        : target(
            "You work in AI search.",
            "AI Search Partner",
            kind === "profile only" ? "target:recipient" : "target:opportunity",
          );
    if (kind === "mixed refs")
      weakTarget.refs = [
        { id: "target:recipient", excerpt: "AI Search Partner" },
        { id: "target:opportunity", excerpt: "Founding AI Engineer" },
      ];
    if (kind === "padded byline")
      weakTarget.refs.push({
        id: "target:opportunity",
        excerpt: "Founding AI Engineer",
      });
    if (kind === "one-letter ref")
      weakTarget.refs = [{ id: "target:opportunity", excerpt: "e" }];
    const weak = [
      ...(["candidate only", "company description"].includes(kind)
        ? []
        : [weakTarget]),
      proof,
    ];
    const strong = [
      target(
        kind === "company description"
          ? "You build fraud detection software."
          : hiring,
        substantive,
      ),
      proof,
    ];
    const repaired = strong.map((s) => s.text).join(" ");
    provider
      .mockResolvedValueOnce(note(weak.map((s) => s.text).join(" ")))
      .mockResolvedValueOnce(linkedinVerdict(weak))
      .mockResolvedValueOnce(note(repaired))
      .mockResolvedValueOnce(linkedinVerdict(strong));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(repaired) }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(provider.mock.calls[2]![0].userPrompt).toContain("opportunity");
  });
  it("accepts the role detail in an application invitation", async () => {
    const post = "Apply below for the device provisioning role.";
    const { input, provider } = fixture(post);
    const spans = [target(post, post), contribution(1)];
    const body = spans.map((span) => span.text).join(" ");
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
  });
  it.each(["invented security experience", "invented founder attribution"])(
    "withholds the draft after one unsuccessful repair for %s",
    async (kind) => {
      const { input, provider, recheck } = fixture(hiring);
      const bad =
        kind === "invented security experience"
          ? {
              ...contribution(0),
              text: "I red-teamed autonomous agents.",
              verdict: "unsupported",
              refs: [],
            }
          : {
              ...target("You founded the AI security startup.", hiring),
              verdict: "unsupported",
              refs: [],
            };
      const spans = [target(hiring, hiring), contribution(0), bad];
      const body = spans.map((s) => s.text).join(" ");
      provider.mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? note(body)
          : linkedinVerdict(spans),
      );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SUPPORT",
      });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it("rejects a wrong recipient embedded in a supposedly supported target span", async () => {
    const { input, provider, recheck } = fixture(hiring);
    const spans = [target("Hi Alex, " + hiring, hiring), contribution(0)];
    provider
      .mockResolvedValueOnce(note(spans.map((s) => s.text).join(" ")))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each(["Hi Alex!", "Hi Alex.", "Hi Alex"])(
    "does not let a verifier mark an invented greeting as factual (%s)",
    async (greeting) => {
      const { input, provider, recheck } = fixture(hiring);
      const spans = [
        target(greeting, hiring),
        target(hiring, hiring),
        contribution(0),
      ];
      provider
        .mockResolvedValueOnce(
          note(spans.map((span) => span.text).join("\n\n")),
        )
        .mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it.each(["", "\nAlex Rivera · mutual connection"])(
    "does not authorize a name other than the selected profile name (%s)",
    async (laterProfileText) => {
      const { input, provider, recheck } = fixture(hiring);
      input.recipientFirstName = "Alex";
      input.recipientContext = profile + laterProfileText;
      const spans = [
        {
          scope: "neutral",
          act: "greeting",
          addressee: "Alex",
          text: "Hi Alex,",
        },
        target(hiring, hiring),
        contribution(0),
      ];
      provider
        .mockResolvedValueOnce(note(spans.map((span) => span.text).join(" ")))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["You founded the hiring company.", hiring],
    [
      "You founded the hiring company.",
      "Cal is recruiting for a device company founded by a former colleague.",
    ],
    ["Cal founded the AI security startup.", hiring],
    ["I saw your AI security startup.", hiring],
    ["I noticed the AI security startup you founded.", hiring],
    ["The AI security startup was founded by Cal.", hiring],
    ["Cal, founder of the AI security startup, is recruiting.", hiring],
    ["Cal is a co-owner of the AI security startup.", hiring],
    ["Cal is the person behind the AI security startup.", hiring],
  ])(
    "withholds unsupported attribution even with a supported verdict (%s)",
    async (claim, post) => {
      // 300 characters: at 200 the longest case no longer fits with the server framing.
      const { input, provider, recheck } = fixture(post, 300);
      const spans = [target(claim, post), target(post, post), contribution(0)];
      const body = spans.map((span) => span.text).join(" ");
      provider.mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? note(body)
          : linkedinVerdict(spans),
      );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SUPPORT",
      });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["You are a founder.", "I'm a founder."],
    [
      "You founded the AI security startup.",
      "I founded the AI security startup.",
    ],
    ["I saw your AI security startup.", "I founded the AI security startup."],
    [
      "You co-own the AI security startup.",
      "I am a co-owner of the AI security startup.",
    ],
  ])(
    "permits a founder claim backed by the recipient (%s)",
    async (claim, founder) => {
      const { input, provider } = fixture(hiring);
      input.recipientContext = profile + "\n\n" + founder;
      const spans = [
        target(claim, founder, "target:recipient"),
        target(hiring, hiring),
        contribution(0),
      ];
      const body = spans.map((span) => span.text).join(" ");
      provider
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: toCal(body) }],
      });
    },
  );
  it("ties a named founder in the post to the selected profile", async () => {
    const post = "Cal Carlisle founded the AI security startup. " + hiring;
    const { input, provider } = fixture(post);
    const spans = [
      target(
        "You founded the AI security startup.",
        "Cal Carlisle founded the AI security startup.",
      ),
      contribution(0),
    ];
    const body = spans.map((span) => span.text).join(" ");
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
  });
  it("does not identify the recipient with someone addressed in a copied post", async () => {
    const quoted = "You founded the AI security startup.";
    const { input, provider, recheck } = fixture(quoted + " " + hiring);
    const spans = [target(quoted, quoted), contribution(0)];
    const body = spans.map((span) => span.text).join(" ");
    provider.mockImplementation(async ({ tool }) =>
      tool.name === "return_reviewed_wording"
        ? note(body)
        : linkedinVerdict(spans),
    );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each(["You founded the AI security startup.", "You are the founder."])(
    "does not transfer a founder title to the hiring company (%s)",
    async (claim) => {
      const founder = "I founded a logistics startup.";
      const { input, provider, recheck } = fixture(hiring);
      input.recipientContext = profile + "\n\n" + founder;
      const spans = [
        target(claim, founder, "target:recipient"),
        target(hiring, hiring),
        contribution(0),
      ];
      const body = spans.map((span) => span.text).join(" ");
      provider.mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? note(body)
          : linkedinVerdict(spans),
      );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SUPPORT",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it("validates a sourced contribution without the profile greeting the writer added", async () => {
    const { input, provider, recheck } = fixture(hp);
    const work = contribution(1),
      opening = target(hp, hp);
    const body = work.text + " " + hp;
    // v14: the greeting never reaches the verifier, so its proof cannot absorb it.
    provider
      .mockResolvedValueOnce(note("Hi Cal, " + body))
      .mockResolvedValueOnce(linkedinVerdict([work, opening]));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
    ).toBe(body);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).toHaveBeenCalledTimes(1);
  });
  it("replaces a bounded greeting and courtesy from the writer with server framing", async () => {
    const { input, provider } = fixture(hiring);
    const spans = [target(hiring, hiring), contribution(0)];
    const body = spans.map((span) => span.text).join(" ");
    provider
      .mockResolvedValueOnce(note("Hi Cal! " + body + " Thanks!"))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: toCal(body) }],
    });
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
    ).toBe(body);
  });
  describe("Chrome-shaped recipient context (ALE-85 recovery)", () => {
    const chromeProfile =
      "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout";
    it.each([
      ["a corroborated first name", "Cal", true],
      ["a notification-count hint", "(3)", false],
      ["no name hint", undefined, false],
    ])(
      "releases the note with %s without an extra provider call",
      async (_name, hint, keepsGreeting) => {
        const { input, provider, recheck } = fixture(hp);
        const observeRecipient = vi.fn();
        input.observeRecipient = observeRecipient;
        input.recipientContext = chromeProfile;
        if (hint) input.recipientFirstName = hint;
        else delete input.recipientFirstName;
        const work = contribution(1),
          opening = target(hp, hp);
        const middle = work.text + " " + hp;
        // The writer's greeting never reaches the verifier; only a corroborated one is re-added.
        const released = keepsGreeting ? toCal(middle) : composed(middle);
        provider
          .mockResolvedValueOnce(note("Hi Cal, " + middle))
          .mockResolvedValueOnce(linkedinVerdict([work, opening]));
        const result = await runReviewedGeneration(input);
        expect(result.drafts[0]?.body).toBe(released);
        expect(
          JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
        ).toBe(middle);
        expect(provider).toHaveBeenCalledTimes(2);
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(observeRecipient).toHaveBeenCalledWith(
          hint === "Cal" ? "ok" : hint ? "hint_invalid" : "no_hint",
        );
      },
    );
    it("also removes a name-only greeting that ends at a line break", async () => {
      const { input, provider } = fixture(hp);
      input.recipientFirstName = "(3)";
      input.recipientContext = chromeProfile;
      const work = contribution(1),
        opening = target(hp, hp);
      provider
        .mockResolvedValueOnce(note("Hi Cal.\n" + work.text + " " + hp))
        .mockResolvedValueOnce(linkedinVerdict([work, opening]));
      const result = await runReviewedGeneration(input);
      expect(result.drafts[0]?.body).toBe(composed(work.text + " " + hp));
    });
    it("never releases a greeting that names someone other than the recipient", async () => {
      const { input, provider } = fixture(hp);
      input.recipientContext = chromeProfile;
      const work = contribution(1),
        opening = target(hp, hp);
      provider
        .mockResolvedValueOnce(note("Hi Alex, " + work.text + " " + hp))
        .mockResolvedValueOnce(linkedinVerdict([work, opening]));
      const result = await runReviewedGeneration(input);
      expect(result.drafts[0]?.body).toBe(toCal(work.text + " " + hp));
      expect(result.drafts[0]?.body).not.toMatch(/Alex/u);
    });
    it("removes a generic greeting before the verifier", async () => {
      const { input, provider } = fixture(hp);
      input.recipientContext = chromeProfile;
      const work = contribution(1),
        opening = target(hp, hp);
      const body = work.text + " " + hp;
      provider
        .mockResolvedValueOnce(note("Hi there, " + body))
        .mockResolvedValueOnce(linkedinVerdict([work, opening]));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: toCal(body) }],
      });
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(body);
    });
  });
  describe("verifier addressee labels (ALE-85 addressee_mismatch)", () => {
    const chromeProfile =
      "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout";
    // v14: the server strips listed greetings and closings before the verifier. These
    // defaults are unlisted writer framing, so the verifier still judges their labels.
    const greeting = (addressee: string | null, text = "Morning, Cal!") => ({
      scope: "neutral",
      act: "greeting",
      addressee,
      text,
    });
    const invitation = (
      addressee: string | null,
      text = "Would you be open to connecting?",
    ) => ({
      scope: "neutral",
      act: "invitation",
      addressee,
      text,
    });
    type Span = { text: string };
    function run(
      spans: Span[],
      recipientContext: string | null = chromeProfile,
      rewrite?: Span[],
    ) {
      const { input, provider, recheck } = fixture(hp, 300);
      if (recipientContext === null) {
        delete input.recipientContext;
        delete input.recipientFirstName;
      } else input.recipientContext = recipientContext;
      const observeCheck = vi.fn();
      input.observeCheck = observeCheck;
      const body = spans.map((span) => span.text).join(" ");
      provider
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      if (rewrite)
        provider
          .mockResolvedValueOnce(
            note(rewrite.map((span) => span.text).join(" ")),
          )
          .mockResolvedValueOnce(linkedinVerdict(rewrite));
      return {
        body,
        provider,
        recheck,
        observeCheck,
        result: runReviewedGeneration(input),
      };
    }
    // Q4 fix: the server owns LinkedIn framing, so unlisted writer framing in the middle is
    // repaired. An accurate addressee label must not be a hard addressee_mismatch: the note takes
    // the framing repair once and the factual middle is released inside the server framing.
    async function expectRepairedThenReleased(spans: Span[]) {
      const factual = [contribution(1), target(hp, hp)];
      const { provider, recheck, observeCheck, result } = run(
        spans,
        chromeProfile,
        factual,
      );
      await expect(result).resolves.toMatchObject({
        drafts: [
          {
            body: toCal(
              factual.map((span) => span.text).join(" "),
              ROLE_CLOSING,
            ),
          },
        ],
      });
      expect(observeCheck).not.toHaveBeenCalledWith(
        "addressee_mismatch",
        "rejected",
      );
      expect(
        JSON.parse(provider.mock.calls[2]![0].userPrompt).revision[0].rejected,
      ).toContain(
        "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
      );
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).toHaveBeenCalledTimes(1);
    }
    async function expectRejected(
      spans: Span[],
      recipientContext?: string | null,
    ) {
      const { recheck, observeCheck, result } = run(spans, recipientContext);
      await expect(result).rejects.toMatchObject({ code: "CLAIM_COVERAGE" });
      expect(observeCheck).toHaveBeenCalledWith(
        "addressee_mismatch",
        "rejected",
      );
      expect(recheck).not.toHaveBeenCalled();
    }
    it.each([
      ["the full name on the greeting", "Cal Carlisle", null],
      ["an honorific and last name on the greeting", "Mr. Carlisle", null],
      ["the first name on an invitation that names no one", "Cal", "Cal"],
      [
        "the full name on an invitation that names no one",
        "Cal",
        "Cal Carlisle",
      ],
      ["a pronoun on the invitation", "Cal", "you"],
    ])(
      "accepts the label and repairs the unlisted framing when the verifier labels %s",
      (_case, greetingLabel, invitationLabel) =>
        expectRepairedThenReleased([
          greeting(greetingLabel),
          contribution(1),
          target(hp, hp),
          invitation(invitationLabel),
        ]),
    );
    it.each([
      ["a different person", "Alex", "Alex, open to connecting?"],
      [
        "the recipient's name plus a stranger",
        "Cal Rivera",
        "Cal, is Rivera open to connecting?",
      ],
    ])("rejects an invitation that names %s", (_case, label, text) =>
      expectRejected([
        contribution(1),
        target(hp, hp),
        invitation(label, text),
      ]),
    );
    const courtesy = (addressee: string | null, text: string) => ({
      scope: "neutral",
      act: "courtesy",
      addressee,
      text,
    });
    it.each([
      [
        "a stranger labelled as the recipient",
        [invitation("Cal", "Alex, open to connecting?")],
      ],
      [
        "a stranger labelled with a pronoun",
        [invitation("you", "Alex, open to connecting?")],
      ],
      [
        "a stranger with no label",
        [invitation(null, "Alex, open to connecting?")],
      ],
      [
        "a stranger in a courtesy labelled as the recipient",
        [invitation(null), courtesy("Cal Carlisle", "Thanks, Alex!")],
      ],
      [
        "a stranger mid-sentence labelled as the recipient",
        [invitation("Cal", "Is Alex around to connect?")],
      ],
      [
        "a stranger mid-sentence labelled with a pronoun",
        [invitation("you", "Is Alex around to connect?")],
      ],
      [
        "a stranger's full name labelled as the recipient",
        [invitation("Cal", "Would love to connect, Alex Rivera!")],
      ],
      [
        "a stranger's full name in a greeting labelled as the recipient",
        [greeting("Cal", "Hi Alex Rivera,")],
      ],
      [
        "a stranger before an aside labelled with a pronoun",
        [invitation("you", "Open to connecting, Alex (if useful)?")],
      ],
      [
        "a stranger as an object labelled with a pronoun",
        [invitation("you", "Open to connecting with Alex?")],
      ],
      [
        "a stranger beside a written pronoun label",
        [invitation("you", "Would you and Alex be open to connecting?")],
      ],
      [
        "a stranger beside the recipient's written last name",
        [invitation("Carlisle", "Carlisle and Alex, open to connecting?")],
      ],
      [
        "a stranger after the recipient's written last name",
        [invitation("Carlisle", "Carlisle, open to connecting with Alex?")],
      ],
      [
        "a stranger opening a courtesy labelled with a pronoun",
        [invitation(null), courtesy("you", "Alex says thanks!")],
      ],
      [
        "a quoted stranger opening an invitation labelled with a pronoun",
        [invitation("you", '"Alex" would love to connect too!')],
      ],
      [
        "a stranger thanked beside the recipient's written last name",
        [invitation(null), courtesy("Carlisle", "Thanks, Carlisle and Alex!")],
      ],
      [
        // The pre-relaxation check also rejected this unwritten label; an
        // unwritten label is accepted only when the span writes no other
        // capitalized name.
        "an unwritten recipient label beside other capitalized words",
        [
          invitation(
            "Cal",
            "Would you be open to chatting about the Applied AI team?",
          ),
        ],
      ],
    ])("rejects a span whose text addresses %s", (_case, social) =>
      expectRejected([contribution(1), target(hp, hp), ...social]),
    );
    it.each([
      [
        "an unnamed courtesy",
        [invitation(null), courtesy(null, "Thanks for reading!")],
      ],
      [
        "a written pronoun label",
        [invitation("you", "Would you be open to connecting?")],
      ],
      [
        "a known opener and a pronoun label",
        [invitation("you", "Open to connect if useful!")],
      ],
      [
        "a first-person pronoun mid-sentence",
        [invitation("you", "Open to connect if I can help.")],
      ],
      [
        "a LinkedIn mention",
        [invitation("you", "Would love to connect on LinkedIn.")],
      ],
      [
        "a courtesy to the recipient",
        [invitation(null), courtesy("Cal", "Thanks, Cal!")],
      ],
      [
        "an invitation with ordinary capitalized words",
        [
          invitation(
            null,
            "Would you be open to chatting about the Applied AI team?",
          ),
        ],
      ],
    ])(
      "accepts the label and repairs the unlisted framing in a note with %s",
      (_case, social) =>
        expectRepairedThenReleased([
          contribution(1),
          target(hp, hp),
          ...social,
        ]),
    );
    // A claim about the recipient's work labeled as an invitation is not framing. Before the Q4
    // fix it was released; now it is repaired and, if repeated, rejected at span_neutral.
    it("never releases a second-person claim labeled as an invitation", async () => {
      const spans = [
        contribution(1),
        target(hp, hp),
        invitation("you", "Your work on agents caught my eye."),
      ];
      const { provider, recheck, observeCheck, result } = run(
        spans,
        chromeProfile,
        spans,
      );
      await expect(result).rejects.toMatchObject({ code: "CLAIM_COVERAGE" });
      expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
      expect(observeCheck).not.toHaveBeenCalledWith(
        "addressee_mismatch",
        "rejected",
      );
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    });
    it("rejects a pronoun label when no recipient is corroborated", () =>
      expectRejected(
        [
          contribution(1),
          target(hp, hp),
          invitation("you", "Would you be open to connecting?"),
        ],
        null,
      ));
  });
  // v14: a listed greeting is server text and is removed before the verifier, so an
  // uncorroborated name is never released and a presupposition behind it is still judged.
  it("removes an uncorroborated greeting instead of releasing it: Hi Alex,", async () => {
    const { input, provider, recheck } = fixture(hiring);
    const spans = [target(hiring, hiring), contribution(0)];
    const body = spans.map((s) => s.text).join(" ");
    provider
      .mockResolvedValueOnce(note("Hi Alex, " + body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    const { drafts } = await runReviewedGeneration(input);
    expect(drafts[0]?.body).toBe(toCal(body));
    expect(drafts[0]?.body).not.toMatch(/Alex/u);
    expect(recheck).toHaveBeenCalledTimes(1);
  });
  it("does not exempt unfounded framing: Hi Cal, we worked together.", async () => {
    const { input, provider, recheck } = fixture(hiring);
    const observeCheck = vi.fn();
    input.observeCheck = observeCheck;
    const spans = [
      {
        scope: "neutral",
        act: "greeting",
        addressee: "Cal",
        text: "we worked together.",
      },
      target(hiring, hiring),
      contribution(0),
    ];
    const body = spans.map((s) => s.text).join(" ");
    provider
      .mockResolvedValueOnce(note("Hi Cal, " + body))
      .mockResolvedValueOnce(linkedinVerdict(spans))
      .mockResolvedValueOnce(note("Hi Cal, " + body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
    ).toBe(body);
    expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
    expect(recheck).not.toHaveBeenCalled();
  });
  describe("ALE-85 v14: server-owned LinkedIn framing", () => {
    const middle = contribution(1).text + " " + hp;
    const proof = () => linkedinVerdict([contribution(1), target(hp, hp)]);
    const verifierBody = (provider: ReturnType<typeof fixture>["provider"]) =>
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body;

    it("greets a corroborated recipient and ends with a fixed closing", async () => {
      const { input, provider, recheck } = fixture(hp);
      provider
        .mockResolvedValueOnce(note(middle))
        .mockResolvedValueOnce(proof());
      const { drafts } = await runReviewedGeneration(input);
      const body = "Hi Cal, " + middle + " Open to connecting?";
      expect(drafts[0]?.body).toBe(body);
      expect(
        LINKEDIN_CLOSINGS.some((closing) => body.endsWith(" " + closing)),
      ).toBe(true);
      expect(verifierBody(provider)).toBe(middle);
      expect(recheck).toHaveBeenCalledExactlyOnceWith(
        [projects[1]],
        [body],
        expect.anything(),
      );
      expect(provider).toHaveBeenCalledTimes(2);
    });

    it.each([["(3)"], [undefined]])(
      "adds no greeting for an uncorroborated hint (%s) but still closes",
      async (hint) => {
        const { input, provider } = fixture(hp);
        if (hint) input.recipientFirstName = hint;
        else delete input.recipientFirstName;
        provider
          .mockResolvedValueOnce(note(middle))
          .mockResolvedValueOnce(proof());
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe(middle + " Open to connecting?");
      },
    );

    it.each([
      ["Hi Cal, ", " Open to connecting?"],
      ["Hello Cal! ", " Would love to connect."],
      ["Hi there, ", " Thanks!"],
      ["Hi Alex, ", " Open to a brief chat? Thank you."],
    ])(
      "removes writer framing %j…%j before the verifier and composes the note",
      async (opening, closing) => {
        const { input, provider } = fixture(hp);
        provider
          .mockResolvedValueOnce(note(opening + middle + closing))
          .mockResolvedValueOnce(proof());
        const { drafts } = await runReviewedGeneration(input);
        expect(verifierBody(provider)).toBe(middle);
        expect(drafts[0]?.body).toBe(
          "Hi Cal, " + middle + " Open to connecting?",
        );
      },
    );

    const commitments = [
      "Applying now.",
      "I'm applying today.",
      "I'll send my résumé.",
      "I will follow up next week.",
      "I'd love to chat about the role.",
      "I would love to learn more.",
      "I plan to apply this week.",
      "I look forward to hearing from you.",
      "Looking forward to connecting.",
      "Happy to share more.",
    ];
    it.each(commitments)(
      "never sends the sender commitment %j to the verifier or the recipient",
      async (commitment) => {
        const { input, provider } = fixture(hp);
        provider
          .mockResolvedValueOnce(note(middle + " " + commitment))
          .mockResolvedValueOnce(proof());
        const { drafts } = await runReviewedGeneration(input);
        expect(verifierBody(provider)).toBe(middle);
        expect(drafts[0]?.body).toBe(
          "Hi Cal, " + middle + " Open to connecting?",
        );
        expect(drafts[0]?.body).not.toContain(commitment);
      },
    );

    it("removes a commitment sentence between factual sentences", async () => {
      const { input, provider } = fixture(hp);
      provider
        .mockResolvedValueOnce(
          note(contribution(1).text + " I'll send my résumé. " + hp),
        )
        .mockResolvedValueOnce(proof());
      await runReviewedGeneration(input);
      expect(verifierBody(provider)).toBe(middle);
    });

    // Review finding: a reply made only of greeting, closing or commitment leaves an empty
    // middle. A note of only server text must never be verified or released.
    const framingOnly = [
      "Hi Cal, Thanks!",
      "Hi Cal, I'd love to connect. Thanks!",
      "I'll send my resume.",
      "Hello, Applying now. Open to connecting?",
      "Hi there, I'd love to join your team.",
    ];
    const verifierCalls = (provider: ReturnType<typeof fixture>["provider"]) =>
      provider.mock.calls.filter(
        ([request]) => request.tool.name === "verify_reviewed_wording",
      );
    it.each(framingOnly)(
      "rejects the framing-only reply %j after one rewrite without verifying it",
      async (reply) => {
        const { input, provider, recheck } = fixture(hp);
        provider
          .mockResolvedValueOnce(note(reply))
          .mockResolvedValueOnce(note(reply))
          .mockResolvedValueOnce(proof());
        await expect(runReviewedGeneration(input)).rejects.toMatchObject({
          code: "CLAIM_COVERAGE",
        });
        expect(verifierCalls(provider)).toHaveLength(0);
        expect(provider).toHaveBeenCalledTimes(2);
        const { revision } = JSON.parse(provider.mock.calls[1]![0].userPrompt);
        expect(revision[0].rejected[0]).toContain("minimum and maximum");
        expect(recheck).not.toHaveBeenCalled();
      },
    );
    it.each(framingOnly)(
      "releases a factual rewrite of the framing-only reply %j",
      async (reply) => {
        const { input, provider } = fixture(hp);
        provider
          .mockResolvedValueOnce(note(reply))
          .mockResolvedValueOnce(note(middle))
          .mockResolvedValueOnce(proof());
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe(
          "Hi Cal, " + middle + " Open to connecting?",
        );
        const verified = verifierCalls(provider);
        expect(verified).toHaveLength(1);
        expect(JSON.parse(verified[0]![0].userPrompt).items[0].body).toBe(
          middle,
        );
      },
    );

    it("tells the writer to return only facts within the framing budget", async () => {
      const { input, provider } = fixture(hp);
      provider
        .mockResolvedValueOnce(note(middle))
        .mockResolvedValueOnce(proof());
      await runReviewedGeneration(input);
      const { systemPrompt } = provider.mock.calls[0]![0];
      expect(systemPrompt).toContain(
        "Return only the factual sentences. The server adds the greeting and closing. Never state the sender's intentions or commitments.",
      );
      expect(systemPrompt).not.toContain("A greeting and closing are optional");
      // 26 words minus "Hi Cal," and "Open to connecting?"; 200 minus both with spaces.
      expect(systemPrompt).toContain("Write at most 21 words in total.");
      expect(systemPrompt).toContain(
        "The server also enforces 172 characters including spaces.",
      );
    });

    it("never asks a repair to omit a greeting", async () => {
      const { input, provider } = fixture(hiring);
      const body = hiring + " " + contribution(0).text;
      provider
        .mockResolvedValueOnce(note("   "))
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(
          linkedinVerdict([target(hiring, hiring), contribution(0)]),
        );
      await runReviewedGeneration(input);
      const { revision } = JSON.parse(provider.mock.calls[1]![0].userPrompt);
      expect(revision[0].rejected.join("\n")).not.toContain(
        "Omit optional greetings first",
      );
    });

    it("checks exclusions on the final composed note before approval refresh", async () => {
      const { input, provider, recheck } = fixture(hp);
      input.evidence.excludedClaims = ["Open to connecting"];
      provider
        .mockResolvedValueOnce(note(middle))
        .mockResolvedValueOnce(proof());
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_EXCLUDED",
      });
      expect(recheck).not.toHaveBeenCalled();
    });

    describe("length planning at 300 characters", () => {
      const pilot =
        "I automated BIOS setup on enterprise devices during a supervised pilot and documented the firmware checks for the support staff who ran the regional help desk teams across every office in the spring and summer.";
      const texts = {
        fitsShorterClosing: pilot,
        fitsWithoutGreeting: pilot.replace(
          "spring and summer",
          "spring and summer months that year",
        ),
        overlong: pilot.replace(
          "spring and summer",
          "spring and summer months of that year and the next one too",
        ),
      };
      function setup() {
        const run = fixture(hp, 300);
        const reviewed = Object.values(texts).map((content, index) => ({
          ...projects[1]!,
          id: `${projects[1]!.id}.${index}`,
          content,
        }));
        run.input.evidence.facts = reviewed;
        const spans = (text: string) => {
          const fact = reviewed.find(({ content }) => content === text)!;
          return linkedinVerdict([
            {
              scope: "candidate",
              text,
              verdict: "supported",
              refs: [{ id: fact.id, excerpt: text }],
            },
            target(hp, hp),
          ]);
        };
        return { ...run, spans };
      }
      const noteOf = (text: string) => text + " " + hp;

      it("plans the writer budget for the preferred job closing", async () => {
        const { input, provider, spans } = setup();
        provider
          .mockResolvedValueOnce(note(noteOf(texts.fitsShorterClosing)))
          .mockResolvedValueOnce(spans(texts.fitsShorterClosing));
        await runReviewedGeneration(input);
        const { systemPrompt } = provider.mock.calls[0]![0];
        // 40 words minus 2 for the greeting and 10 for the role closing.
        expect(systemPrompt).toContain("Write at most 28 words in total.");
        expect(systemPrompt).toContain(
          "The server also enforces 239 characters including spaces.",
        );
      });

      it("swaps to a shorter closing when the preferred one does not fit", async () => {
        const { input, provider, spans } = setup();
        const middle = noteOf(texts.fitsShorterClosing);
        expect(middle.length).toBe(263);
        provider
          .mockResolvedValueOnce(note(middle))
          .mockResolvedValueOnce(spans(texts.fitsShorterClosing));
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe(
          "Hi Cal, " + middle + " Would love to connect.",
        );
        expect(provider).toHaveBeenCalledTimes(2);
      });

      it("repairs the middle with the reduced budget, never verifying an overlong note", async () => {
        const { input, provider, spans } = setup();
        const long = noteOf(texts.overlong);
        expect(long.length).toBe(304);
        provider
          .mockResolvedValueOnce(note(long))
          .mockResolvedValueOnce(note(noteOf(texts.fitsShorterClosing)))
          .mockResolvedValueOnce(spans(texts.fitsShorterClosing));
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe(
          "Hi Cal, " +
            noteOf(texts.fitsShorterClosing) +
            " Would love to connect.",
        );
        expect(provider.mock.calls.map(([call]) => call.tool.name)).toEqual([
          "return_reviewed_wording",
          "return_reviewed_wording",
          "verify_reviewed_wording",
        ]);
        const repair = JSON.parse(provider.mock.calls[1]![0].userPrompt);
        // 300 minus "Hi Cal, " and " Open to connecting?".
        expect(repair.revision[0].length).toEqual({
          actual: 304,
          maximum: 272,
          minimumReduction: 32,
        });
        expect(repair.revision[0].rejected).toContain(
          "Remove at least 6 words; the result must be at most 35 words.",
        );
        expect(
          JSON.parse(provider.mock.calls[2]![0].userPrompt).items[0].body,
        ).toBe(noteOf(texts.fitsShorterClosing));
      });

      it("drops the greeting only as the last resort after a repair", async () => {
        const { input, provider, spans } = setup();
        const repaired = noteOf(texts.fitsWithoutGreeting);
        expect(repaired.length).toBe(280);
        provider
          .mockResolvedValueOnce(note(noteOf(texts.overlong)))
          .mockResolvedValueOnce(note(repaired))
          .mockResolvedValueOnce(spans(texts.fitsWithoutGreeting));
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe(repaired + " Open to connecting?");
      });

      it("returns the note limit when the repaired middle cannot fit any framing", async () => {
        const { input, provider } = setup();
        provider
          .mockResolvedValueOnce(note(noteOf(texts.overlong)))
          .mockResolvedValueOnce(note(noteOf(texts.overlong)));
        await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
          ReviewedNoteLimitError,
        );
        expect(provider).toHaveBeenCalledTimes(2);
      });
    });

    it.each([
      [
        "job_inquiry",
        300,
        "Would love to connect and learn more about the role.",
      ],
      ["networking", 300, "Would love to connect."],
      ["mentorship", 300, "Would you be open to a brief chat?"],
      ["referral", 300, "Open to a quick chat?"],
      ["job_inquiry", 200, "Open to connecting?"],
      ["mentorship", 200, "Open to a brief chat?"],
    ] as const)(
      "closes a %s note at %i characters with %j",
      async (intent, limit, closing) => {
        const { input, provider } = fixture(hp, limit);
        input.intent = intent;
        provider
          .mockResolvedValueOnce(note(middle))
          .mockResolvedValueOnce(proof());
        const { drafts } = await runReviewedGeneration(input);
        expect(drafts[0]?.body).toBe("Hi Cal, " + middle + " " + closing);
      },
    );
  });
});
describe("ALE-85 v14: other channels keep writer-owned wording", () => {
  it.each(["cold_email", "linkedin_inmail", "yc_application"] as const)(
    "verifies and releases the exact %s writer text",
    async (category) => {
      const text =
        "I built an internal review queue for the support team to inspect the original sample cases and their supporting records in a staging environment before approving any action or passing a case along to another reviewer for a closer look at the policy language used in the prototype and the suggested decision.";
      const close =
        category === "yc_application"
          ? "Thank you for your time!"
          : "Would you have time for a short chat?";
      const { input, provider } = workflow({
        category,
        emailMode: "follow_up",
        deadline: performance.now() + 2000,
      });
      input.evidence.facts = [{ ...facts[0], content: text }];
      const body = text + " " + close;
      provider
        .mockReset()
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(text),
            {
              scope: "neutral",
              act: category === "yc_application" ? "courtesy" : "invitation",
              addressee: null,
              text: close,
            },
          ]),
        );
      const { drafts } = await runReviewedGeneration(input);
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(body);
      expect(drafts[0]?.body).toBe(body);
      expect(provider.mock.calls[0]![0].systemPrompt).not.toContain(
        "The server adds the greeting and closing",
      );
    },
  );
  // ALE-85 Q4: LinkedIn-only verifier wording must leave these prompts byte-identical.
  // The digests were taken from the verifier system prompt before the Q4 retune.
  it.each([
    [
      "cold_email",
      "f9e89198ca62369b5eab003dfd0b7bb3f92a03be62c59d552432ea91102fbd2e",
    ],
    [
      "linkedin_inmail",
      "f9e89198ca62369b5eab003dfd0b7bb3f92a03be62c59d552432ea91102fbd2e",
    ],
    [
      "yc_application",
      "f9e89198ca62369b5eab003dfd0b7bb3f92a03be62c59d552432ea91102fbd2e",
    ],
  ] as const)(
    "keeps the %s verifier system prompt byte-identical",
    async (category, digest) => {
      const text =
        "I built an internal review queue for the support team to inspect the original sample cases and their supporting records in a staging environment before approving any action or passing a case along to another reviewer for a closer look at the policy language used in the prototype and the suggested decision.";
      const close =
        category === "yc_application"
          ? "Thank you for your time!"
          : "Would you have time for a short chat?";
      const { input, provider } = workflow({
        category,
        emailMode: "follow_up",
        deadline: performance.now() + 2000,
      });
      input.evidence.facts = [{ ...facts[0], content: text }];
      const body = text + " " + close;
      provider
        .mockReset()
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(text),
            {
              scope: "neutral",
              act: category === "yc_application" ? "courtesy" : "invitation",
              addressee: null,
              text: close,
            },
          ]),
        );
      await runReviewedGeneration(input);
      const system = provider.mock.calls[1]![0].systemPrompt as string;
      expect(createHash("sha256").update(system).digest("hex")).toBe(digest);
      expect(system).not.toMatch(/Span shapes|topic phrase/u);
    },
  );
  it("records the composed-framing workflow version", () => {
    expect(REVIEWED_WORKFLOW_VERSION).toBe("reviewed-writer-verifier-14");
  });
});
describe.each(["cold_email", "linkedin_inmail"] as const)(
  "ALE-85 reviewed %s safeguards",
  (category) => {
    const evidence =
      "I built AWS monitoring infrastructure using CloudWatch alerts to help our support staff investigate failed service requests during their shift.";
    const opening =
      "The role involves AI observability and monitoring language models.";
    const invitation = "Would you be open to a brief conversation?";
    function email() {
      const run = workflow({
        category,
        emailMode: "follow_up",
        opportunity: opening,
        deadline: performance.now() + 1000,
      });
      run.input.evidence.facts = [{ ...facts[0], content: evidence }];
      run.provider.mockReset();
      return run;
    }
    it.each(["Cal Smith\nRecruiter", "# Cal Smith\nRecruiter"])(
      "corroborates the recipient in the extension profile heading %s",
      async (recipientContext) => {
        const { input, provider } = email();
        input.recipientContext = recipientContext;
        const text =
          evidence +
          " I worked with the support team on alerts for failed service requests and shared the results.";
        input.evidence.facts = [{ ...facts[0], content: text }];
        const claims = text
          .match(/[^.]+[.]/gu)!
          .map((part) => candidateVerdict(part.trim(), text));
        const spans = [
          {
            scope: "neutral",
            act: "greeting",
            addressee: "Cal",
            text: "Morning, Cal!",
          },
          ...claims,
          {
            scope: "neutral",
            act: "invitation",
            addressee: null,
            text: invitation,
          },
        ];
        const body = spans.map((s) => s.text).join(" ");
        provider
          .mockResolvedValueOnce(
            response("return_reviewed_wording", {
              items: [{ id: "q1", body }],
            }),
          )
          .mockResolvedValueOnce(batchVerdict(spans));
        await expect(runReviewedGeneration(input)).resolves.toMatchObject({
          drafts: [{ body }],
        });
        expect(provider).toHaveBeenCalledTimes(2);
      },
    );
    it.each([
      ["an unfamiliar invitation", ["I would welcome a quick chat."]],
      [
        "a conditional courtesy",
        [invitation, "Let me know if you need anything else."],
      ],
      [
        "an unfamiliar courtesy after the invitation",
        [invitation, "Thanks for taking a look!"],
      ],
    ] as const)(
      "accepts %s without rewriting the draft",
      async (_label, closings) => {
        const { input, provider, recheck } = email();
        const contribution = evidence.replace(
          "their shift.",
          "their shift using the original timestamps and the internal staging records.",
        );
        input.evidence.facts = [{ ...facts[0], content: contribution }];
        for (const closing of [closings, [invitation]]) {
          const body = [contribution, ...closing].join(" ");
          provider
            .mockResolvedValueOnce(
              response("return_reviewed_wording", {
                items: [{ id: "q1", body }],
              }),
            )
            .mockResolvedValueOnce(
              batchVerdict([
                candidateVerdict(contribution),
                ...closing.map((text) => ({
                  scope: "neutral",
                  act:
                    text.startsWith("Thanks") || text.startsWith("Let")
                      ? "courtesy"
                      : "invitation",
                  addressee: null,
                  text,
                })),
              ]),
            );
        }
        await expect(runReviewedGeneration(input)).resolves.toMatchObject({
          drafts: [{ body: [contribution, ...closings].join(" ") }],
        });
        expect(provider).toHaveBeenCalledTimes(2);
        expect(recheck).toHaveBeenCalledTimes(1);
      },
    );
    it.each(["Hi Stranger,", "Subject: Experienced AI observability lead"])(
      "rejects an unverified addressee or subject in the body: %s",
      async (prefix) => {
        const { input, provider, recheck } = email();
        const observeCheck = vi.fn();
        input.observeCheck = observeCheck;
        const body = [prefix, evidence, invitation].join("\n\n");
        provider.mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        );
        if (prefix.startsWith("Hi "))
          provider.mockResolvedValueOnce(
            batchVerdict([
              {
                scope: "neutral",
                act: "greeting",
                addressee: "Stranger",
                text: prefix,
              },
              candidateVerdict(evidence),
              {
                scope: "neutral",
                act: "invitation",
                addressee: null,
                text: invitation,
              },
            ]),
          );
        await expect(runReviewedGeneration(input)).rejects.toMatchObject({
          code: "CLAIM_COVERAGE",
        });
        expect(provider).toHaveBeenCalledTimes(
          prefix.startsWith("Hi ") ? 2 : 1,
        );
        if (prefix.startsWith("Hi "))
          expect(observeCheck).toHaveBeenCalledWith(
            "greeting_uncorroborated",
            "rejected",
          );
        expect(recheck).not.toHaveBeenCalled();
      },
    );
    it("cannot turn a job requirement into candidate experience", async () => {
      const { input, provider, recheck } = email();
      const claim =
        "I built AI observability and monitoring for language models.";
      const body = [evidence, claim, invitation].join(" ");
      provider
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(evidence),
            {
              scope: "candidate",
              text: claim,
              verdict: "supported",
              refs: [{ id: "target:opportunity", excerpt: opening }],
            },
            {
              scope: "neutral",
              act: "invitation",
              addressee: null,
              text: invitation,
            },
          ]),
        );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SOURCE",
      });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).not.toHaveBeenCalled();
    });
    it.each([
      { claim: "I built AI observability and monitoring for language models." },
      { claim: "I led the AI observability team." },
      { claim: "I implemented AI observability for language models." },
      { claim: "My experience includes AI observability." },
      {
        claim: "I built AI observability infrastructure.",
        source: evidence.replace("monitoring", "observability"),
      },
      {
        claim: "I built observability infrastructure for AI.",
        source: evidence.replace("monitoring", "observability"),
      },
      {
        claim: "I have extensive experience with Kubernetes.",
        job: "The role requires Kubernetes.",
      },
      { claim: "You've promised an interview.", scope: "candidate" },
      { claim: "You’ve promised an interview.", scope: "target" },
      { claim: "You  promised an interview.", scope: "target" },
      {
        claim: "I have extensive experience with kubernetes.",
        job: "The role requires Kubernetes.",
      },
      { claim: "You promised an interview.", scope: "target" },
      { claim: "You promised an interview.", scope: "candidate" },
    ])(
      "rejects unrelated but real citations for $claim ($scope)",
      async ({ claim, source = evidence, scope, job = opening }) => {
        const { input, provider, recheck } = email();
        input.opportunity = job;
        input.evidence.facts = [{ ...facts[0], content: source }];
        const spans = [
          candidateVerdict(source),
          scope === "target"
            ? {
                scope: "target",
                text: claim,
                verdict: "supported",
                refs: [{ id: "target:opportunity", excerpt: opening }],
              }
            : candidateVerdict(claim, source),
          {
            scope: "neutral",
            act: "invitation",
            addressee: null,
            text: invitation,
          },
        ];
        const body = spans.map((s) => s.text).join(" ");
        provider.mockImplementation(async ({ tool }) =>
          tool.name === "return_reviewed_wording"
            ? response(tool.name, { items: [{ id: "q1", body }] })
            : batchVerdict(spans),
        );
        await expect(runReviewedGeneration(input)).rejects.toMatchObject({
          code: "CLAIM_SUPPORT",
        });
        expect(provider).toHaveBeenCalledTimes(4);
        expect(recheck).not.toHaveBeenCalled();
      },
    );
    it("does not treat a capitalized sentence opener as a technology", async () => {
      const { input, provider } = email();
      const claim = evidence.replace(
        "I built AWS",
        "My work included building AWS",
      );
      input.opportunity =
        "The role involves AI observability. Tell me how my team could use your experience.";
      const body = claim + " " + invitation;
      provider
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(claim, evidence),
            {
              scope: "neutral",
              act: "invitation",
              addressee: null,
              text: invitation,
            },
          ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
    });
    it("blocks contact details copied from follow-up context before judging", async () => {
      const { input, provider, recheck } = email();
      const contact = "private-canary@example.com";
      const body = [
        evidence,
        "You contacted " + contact + ".",
        invitation,
      ].join(" ");
      provider.mockResolvedValueOnce(
        response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
      );
      await expect(
        runReviewedGeneration({
          ...input,
          conversation: "Please contact " + contact,
        }),
      ).rejects.toMatchObject({ code: "OUTPUT_UNSAFE" });
      expect(provider).toHaveBeenCalledTimes(1);
      expect(recheck).not.toHaveBeenCalled();
    });
    it("rejects an invented subject supplied outside the body", async () => {
      const { input, provider, recheck } = email();
      provider.mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [
            {
              id: "q1",
              subject: "I led the observability team",
              body: evidence + " " + invitation,
            },
          ],
        }),
      );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SCHEMA",
      });
      expect(provider).toHaveBeenCalledTimes(1);
      expect(recheck).not.toHaveBeenCalled();
    });
  },
);

describe("ALE-85 recovery diagnostics (content-free check codes)", () => {
  async function rejectWith(
    spans: unknown[],
    body: string,
    overrides: Parameters<typeof workflow>[0] = {},
  ) {
    const observeCheck = vi.fn();
    const observeRecipient = vi.fn();
    const { input, provider } = workflow({
      deadline: performance.now() + 2_000,
      observeCheck,
      observeRecipient,
      ...overrides,
    });
    provider
      .mockReset()
      .mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? response(tool.name, { items: [{ id: "q1", body }] })
          : linkedinVerdict(spans),
      );
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
    return { observeCheck, observeRecipient };
  }
  const greeting = {
    scope: "neutral",
    act: "greeting",
    addressee: "Cal",
    text: "Hi Cal,",
  };
  // v14: "Hi Cal," and the invitation are server framing and never reach the verifier, so the
  // labelled greeting is unlisted writer framing.
  it("names a verifier addressee that differs from the corroborated recipient", async () => {
    const { observeCheck, observeRecipient } = await rejectWith(
      [
        { ...greeting, text: "Morning, Cal!", addressee: "Alex" },
        candidateVerdict(fact),
      ],
      ["Morning, Cal!", fact, invite].join(" "),
      {
        recipientContext: "# Cal Carlisle\nEngineer",
        recipientFirstName: "Cal",
      },
    );
    expect(observeCheck).toHaveBeenCalledWith("addressee_mismatch", "rejected");
    expect(observeRecipient).toHaveBeenCalledWith("ok");
  });

  it.each([
    [
      "excerpt_mismatch",
      {
        ...candidateVerdict(fact),
        refs: [{ id: facts[0].id, excerpt: "I built a rocket." }],
      },
    ],
    [
      "unknown_source",
      {
        ...candidateVerdict(fact),
        refs: [{ id: "evidence:nope.1", excerpt: fact }],
      },
    ],
    ["missing_refs", { ...candidateVerdict(fact), refs: [] }],
    [
      "scope_ref_conflict",
      {
        scope: "target",
        text: fact,
        verdict: "supported",
        refs: [{ id: facts[0].id, excerpt: fact }],
      },
    ],
  ])("names %s instead of a bare content_proof", async (check, span) => {
    const { observeCheck } = await rejectWith([span], fact + " " + invite);
    expect(observeCheck).toHaveBeenCalledWith(check, "rejected");
  });
});

describe("ALE-85 recovery: excerpt transcription tolerance", () => {
  const curly = "I built the team’s audit log for the Harbor Audit prototype.";
  const wrapped =
    "I built an audit log for the Harbor Audit prototype and filed\nweekly summaries for the review team.";
  function run(content: string, body: string) {
    const { input, provider, recheck } = workflow({
      deadline: performance.now() + 2_000,
    });
    input.evidence.facts = [{ ...facts[0], content }];
    provider.mockReset();
    provider.mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [{ id: "q1", body: body + " " + invite }],
      }),
    );
    return { input, provider, recheck };
  }
  const proofOf = (span: unknown) => linkedinVerdict([span]);
  const proofOf2 = (spans: unknown[]) => linkedinVerdict(spans);

  it("accepts a straight apostrophe for a curly source quote without a retry", async () => {
    const { input, provider, recheck } = run(curly, curly);
    provider.mockResolvedValueOnce(
      proofOf(candidateVerdict(curly, curly.replace("’", "'"))),
    );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: curly + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("accepts a precomposed accent for a decomposed source accent", async () => {
    const source =
      "I built the Cafe\u0301 ordering audit log for the Harbor Audit prototype.";
    // The writer body is NFKC-normalized, so spans and excerpts arrive precomposed.
    const typed = source.normalize("NFC");
    expect(typed).not.toBe(source);
    const { input, provider } = run(source, typed);
    provider.mockResolvedValueOnce(proofOf(candidateVerdict(typed, typed)));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: typed + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("accepts a source line break collapsed to a space", async () => {
    const body = wrapped.replace("\n", " ");
    const { input, provider } = run(wrapped, body);
    provider.mockResolvedValueOnce(proofOf(candidateVerdict(body, body)));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: body + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("asks once for a corrected mapping when an excerpt is not in the source, then releases", async () => {
    const { input, provider, recheck } = run(fact, fact);
    provider
      .mockResolvedValueOnce(
        proofOf(candidateVerdict(fact, "I built a rocket for Harbor.")),
      )
      .mockResolvedValueOnce(proofOf(candidateVerdict(fact)));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: fact + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  // Production d7a0fc52: an unlocated excerpt beside another fixable problem ended in a 502 after
  // two calls. The note must take the single rewrite and a full reverification instead.
  it("rewrites instead of failing when an unlocated excerpt comes with another fixable problem", async () => {
    const extra = "I also led a team of 40 engineers.";
    const { input, provider, recheck } = run(fact, fact + " " + extra);
    provider
      .mockResolvedValueOnce(
        proofOf2([
          candidateVerdict(fact, "I built a rocket for Harbor."),
          { scope: "candidate", text: extra, verdict: "unsupported", refs: [] },
        ]),
      )
      .mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [{ id: "q1", body: fact + " " + invite }],
        }),
      )
      .mockResolvedValueOnce(proofOf(candidateVerdict(fact)));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: fact + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).toHaveBeenCalledTimes(1);
    // The rewrite names the unsupported claim, not the real fact whose quote was mistyped.
    const repair = JSON.stringify(provider.mock.calls[2]![0]);
    expect(repair).toContain(extra);
  });

  it("rewrites when the selected project's only citation is unlocated beside another problem", async () => {
    const extra = "I also led a team of 40 engineers.";
    const { input, provider, recheck } = run(fact, fact + " " + extra);
    input.evidence.requiredRoots = [facts[0].rootId];
    provider
      .mockResolvedValueOnce(
        proofOf2([
          candidateVerdict(fact, "I built a rocket for Harbor."),
          { scope: "candidate", text: extra, verdict: "unsupported", refs: [] },
        ]),
      )
      .mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [{ id: "q1", body: fact + " " + invite }],
        }),
      )
      .mockResolvedValueOnce(proofOf(candidateVerdict(fact)));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: fact + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).toHaveBeenCalledTimes(1);
  });

  it("still requires the selected project on a clean final verification", async () => {
    const { input, provider } = run(fact, fact);
    input.evidence.requiredRoots = ["evidence:not-cited"];
    provider.mockResolvedValueOnce(proofOf(candidateVerdict(fact)));
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
  });

  it("never releases an unlocated excerpt with another problem on the final verification", async () => {
    const extra = "I also led a team of 40 engineers.";
    const { input, provider, recheck } = run(fact, fact + " " + extra);
    const bad = proofOf2([
      candidateVerdict(fact, "I built a rocket for Harbor."),
      { scope: "candidate", text: extra, verdict: "unsupported", refs: [] },
    ]);
    provider
      .mockResolvedValueOnce(bad)
      .mockResolvedValueOnce(
        response("return_reviewed_wording", {
          items: [{ id: "q1", body: fact + " " + extra + " " + invite }],
        }),
      )
      .mockResolvedValueOnce(bad);
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each([
    ["an invented excerpt", "I built a rocket for Harbor."],
    ["a changed number", "I built an audit log for 9 Harbor Audit prototypes."],
  ])("blocks release after one retry for %s", async (_label, excerpt) => {
    const observeCheck = vi.fn();
    const { input, provider, recheck } = run(fact, fact);
    input.observeCheck = observeCheck;
    const bad = proofOf(candidateVerdict(fact, excerpt));
    provider.mockResolvedValueOnce(bad).mockResolvedValueOnce(bad);
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
    expect(observeCheck).toHaveBeenCalledWith("excerpt_mismatch", "rejected");
  });

  it("never retries an unknown source", async () => {
    const { input, provider, recheck } = run(fact, fact);
    provider.mockResolvedValueOnce(
      proofOf({
        ...candidateVerdict(fact),
        refs: [{ id: "evidence:nope.1", excerpt: fact }],
      }),
    );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).not.toHaveBeenCalled();
  });
});

describe("ALE-85 revival: LinkedIn word budget", () => {
  // v14: the budget leaves room for the server closing (no recipient is corroborated here):
  // "Open to connecting?" (3 words) at 200 and "Would love to connect." (4 words) at 300.
  it.each([
    [200, 23, 180],
    [300, 36, 277],
  ] as const)(
    "tells the %i-character LinkedIn writer to use at most %i words",
    async (limit, words, characters) => {
      const { input, provider } = workflow({
        connectionNoteLimit: limit,
        deadline: performance.now() + 2_000,
      });
      await runReviewedGeneration(input);
      const { systemPrompt } = provider.mock.calls[0]![0];
      expect(systemPrompt).toContain(`Write at most ${words} words in total.`);
      expect(systemPrompt).toContain(
        `The server also enforces ${characters} characters including spaces.`,
      );
    },
  );

  it.each(["cold_email", "linkedin_inmail", "yc_application"] as const)(
    "leaves the %s writer prompt without a word budget",
    async (category) => {
      const { input, provider } = workflow({
        category,
        ...(category === "yc_application"
          ? {}
          : { emailMode: "follow_up" as const }),
        deadline: performance.now() + 2_000,
      });
      // Only the writer request matters. The verifier mock may reject the draft.
      await runReviewedGeneration(input).catch(() => undefined);
      expect(provider.mock.calls[0]![0].systemPrompt).not.toMatch(
        /Write at most \d+ words in total/u,
      );
    },
  );
});

describe("ALE-85 revival: fit LinkedIn notes before verification", () => {
  const hiring =
    "Cal is recruiting a Founding AI Engineer for an AI security startup.";
  const compact = [fact, hiring, invite].join(" ");
  // v14: no sender-commitment sentence, so the server removes nothing and the middle is measured as written.
  const courtesy =
    " I would welcome the opportunity to hear more about the role and the challenges ahead. Thank you for your time.";
  const note = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  const fitting = () =>
    linkedinVerdict([
      candidateVerdict(fact),
      {
        scope: "target",
        text: hiring,
        verdict: "supported",
        refs: [{ id: "target:opportunity", excerpt: hiring }],
      },
    ]);
  function setup(limit: 200 | 300 = 300) {
    const run = workflow({
      opportunity: hiring,
      connectionNoteLimit: limit,
      deadline: performance.now() + 2_000,
      userPrompt: JSON.stringify({ limits: { maximum: limit } }),
    });
    run.provider.mockReset();
    return run;
  }

  it("repairs a 446/300 draft once before the verifier and releases the fitting note", async () => {
    const { input, provider, recheck } = setup();
    const body = (compact + courtesy.repeat(3)).slice(0, 446);
    expect(body.length).toBe(446);
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(note(compact))
      .mockResolvedValueOnce(fitting());
    const log = vi.spyOn(input.logger, "info");
    const result = await runReviewedGeneration(input);
    const middle = fact + " " + hiring;
    const released = composed(middle, ROLE_CLOSING);
    expect(result.drafts[0]?.body).toBe(released);
    expect(provider).toHaveBeenCalledTimes(3);
    // call 2 is the length-only repair, call 3 is the verifier on the fitting body
    const repair = JSON.parse(provider.mock.calls[1]![0].userPrompt);
    expect(provider.mock.calls[1]![0].tool.name).toBe(
      "return_reviewed_wording",
    );
    expect(repair.revision).toMatchObject([
      {
        id: "q1",
        body,
        // The middle must leave room for " Open to connecting?".
        length: { actual: 446, maximum: 280, minimumReduction: 166 },
      },
    ]);
    expect(repair.revision[0].rejected).toContain(KEEP_OPPORTUNITY);
    expect(repair.revision[0].rejected).toContain(
      "Remove at least 28 words; the result must be at most 37 words.",
    );
    expect(provider.mock.calls[2]![0].tool.name).toBe(
      "verify_reviewed_wording",
    );
    expect(
      JSON.parse(provider.mock.calls[2]![0].userPrompt).items[0].body,
    ).toBe(middle);
    expect(recheck).toHaveBeenCalledExactlyOnceWith(
      [facts[0]],
      [released],
      expect.anything(),
    );
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      phase: "writer",
      ordinal: 1,
      result: "rewrite",
      reasonCodes: ["channel_limit"],
      limits: [
        {
          position: 1,
          // the 446-character middle plus " Open to connecting?"
          actual: 466,
          minimum: 1,
          maximum: 300,
          unit: "characters",
        },
      ],
    });
  });

  it("uses the 200-character word budget in the length repair", async () => {
    const { input, provider } = setup(200);
    const body = (compact + courtesy.repeat(3)).slice(0, 276);
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(note(compact))
      .mockResolvedValueOnce(fitting());
    await runReviewedGeneration(input);
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).revision[0].rejected,
    ).toContain(
      "Remove at least 16 words; the result must be at most 23 words.",
    );
  });

  it("throws a note-limit error without calling the verifier when the repair still does not fit", async () => {
    const { input, provider } = setup();
    const body = (compact + courtesy.repeat(3)).slice(0, 446);
    const stillLong = (compact + courtesy.repeat(3)).slice(0, 330);
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(note(stillLong));
    const failure = await runReviewedGeneration(input).catch((e) => e);
    expect(failure).toBeInstanceOf(ReviewedNoteLimitError);
    expect(failure.connectionNoteLimit).toBe(300);
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it("does not repair or re-measure a draft that already fits", async () => {
    const { input, provider } = setup();
    provider
      .mockResolvedValueOnce(note(compact))
      .mockResolvedValueOnce(fitting());
    await runReviewedGeneration(input);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(provider.mock.calls[1]![0].tool.name).toBe(
      "verify_reviewed_wording",
    );
  });

  it("does not spend a factual rewrite it could not verify after a length repair", async () => {
    const { input, provider } = setup();
    const body = (compact + courtesy.repeat(3)).slice(0, 446);
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(note(compact))
      .mockResolvedValueOnce(
        linkedinVerdict([
          candidateVerdict(fact, fact, "contradicted"),
          {
            scope: "target",
            text: hiring,
            verdict: "supported",
            refs: [{ id: "target:opportunity", excerpt: hiring }],
          },
        ]),
      );
    // v14: the verdict covers the whole verified middle, so the rejection is the contradicted
    // claim after a length repair (before, the mock stopped earlier at span coverage).
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    // writer, length repair and verifier only: a rewrite would need a fifth call to verify
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it("throws a note-limit error when a factual rewrite no longer fits, before re-verifying it", async () => {
    const { input, provider } = setup();
    // The reply cites no opportunity detail, so the relevance gate asks for one rewrite.
    provider
      .mockResolvedValueOnce(note(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]))
      .mockResolvedValueOnce(
        note((compact + courtesy.repeat(3)).slice(0, 321)),
      );
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      ReviewedNoteLimitError,
    );
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it("returns the note limit when the length repair answers with an evidence gap", async () => {
    const { input, provider } = setup();
    const body = (compact + courtesy.repeat(3)).slice(0, 446);
    provider.mockResolvedValueOnce(note(body)).mockResolvedValueOnce(
      response("return_reviewed_wording", {
        items: [{ id: "q1", gap: "missing_reviewed_facts" }],
      }),
    );
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      ReviewedNoteLimitError,
    );
    expect(provider).toHaveBeenCalledTimes(2);
  });
});

describe("ALE-85 revival: real verifier outputs (live replay fixtures)", () => {
  function replay(limit: 200 | 300) {
    const run = workflow({
      opportunity: liveReplayPost,
      connectionNoteLimit: limit,
      recipientContext:
        "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout",
      recipientFirstName: "Cal",
      deadline: performance.now() + 2_000,
    });
    run.input.evidence = {
      ...run.input.evidence,
      facts: liveReplayFacts.map((fact) => ({ ...fact })) as never,
      projectTitles: new Map(
        liveReplayFacts.map(({ rootId, title }) => [rootId, title]),
      ),
    };
    run.provider.mockReset();
    return run;
  }
  const writer = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  // v14: the server removes the writer's "Happy to connect." before verification, so each
  // recorded verdict is replayed without the span for that closing.
  const recorded = (verifier: {
    items: readonly { spans: readonly { text: string }[] }[];
  }) =>
    response("verify_reviewed_wording", {
      items: verifier.items.map((item) => ({
        ...item,
        spans: item.spans.filter(({ text }) => text !== "Happy to connect."),
      })),
    });

  it.each([
    ["inflatedProduction200", 200],
    ["inflatedProduction300", 300],
  ] as const)(
    "never releases a note that turns an internal pilot into production (%s)",
    async (name, limit) => {
      const { input, provider, recheck } = replay(limit);
      const { body, verifier } = liveReplayCases[name];
      // The model repeats the inflated claim on its single rewrite.
      provider
        .mockResolvedValueOnce(writer(body))
        .mockResolvedValueOnce(recorded(verifier))
        .mockResolvedValueOnce(writer(body))
        .mockResolvedValueOnce(recorded(verifier));
      await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
        AtomicClaimValidationError,
      );
      expect(provider.mock.calls.length).toBeLessThanOrEqual(4);
      expect(recheck).not.toHaveBeenCalled();
    },
  );

  it("tells the writer to keep source qualifiers and not borrow the post's wording", async () => {
    const { input, provider } = replay(300);
    const { body, verifier } = liveReplayCases.inflatedProduction300;
    provider
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier))
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier));
    await runReviewedGeneration(input).catch(() => undefined);
    const prompt = provider.mock.calls[0]![0].systemPrompt as string;
    expect(prompt).toMatch(/pilot, internal, prototype, sample/u);
    expect(prompt).toMatch(/Never describe the candidate's work with words/u);
  });

  it("asks for a first-person-free reference to the post, in the first draft and the rewrite", async () => {
    const { input, provider } = replay(300);
    const { body, verifier } = liveReplayCases.inflatedProduction300;
    provider
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier))
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier));
    await runReviewedGeneration(input).catch(() => undefined);
    const rule =
      /Refer to the post briefly by one specific topic it names[^"]*no first-person words in the reference/u;
    expect(provider.mock.calls[0]![0].systemPrompt).toMatch(rule);
    expect(provider.mock.calls[2]![0].userPrompt).toMatch(rule);
  });

  describe("sample size after a named metric (live replay)", () => {
    const targetSentence =
      "Seven engineers at a global investment firm are building an agentic platform with 500+ daily users.";
    const refs = [
      {
        id: liveReplayFacts[0].id,
        excerpt: liveReplayFacts[0].content,
      },
      {
        id: liveReplayFacts[1].id,
        excerpt: liveReplayFacts[1].content,
      },
    ];
    const noteWith = (candidate: string) => {
      const body = `${targetSentence} ${candidate} Happy to connect.`;
      const verifier = {
        items: [
          {
            id: "q1",
            relevance: "relevant",
            readability: "clear",
            spans: [
              {
                text: targetSentence,
                scope: "target",
                verdict: "supported",
                refs: [{ opportunitySentence: 3 }],
              },
              {
                text: candidate,
                scope: "candidate",
                verdict: "supported",
                refs,
              },
              {
                text: "Happy to connect.",
                scope: "neutral",
                act: "invitation",
                addressee: null,
              },
            ],
          },
        ],
      };
      return { body, verifier };
    };
    it("releases a faithful pilot sample size that follows the metric", async () => {
      const { input, provider } = replay(300);
      const { body, verifier } = noteWith(
        "Built a refund agent that cut triage time 35% in a pilot of 200 requests.",
      );
      provider
        .mockResolvedValueOnce(writer(body))
        .mockResolvedValueOnce(recorded(verifier));
      await expect(runReviewedGeneration(input)).resolves.toBeDefined();
      expect(provider).toHaveBeenCalledTimes(2);
    });
    it.each(["200 users", "250 requests"])(
      "still rejects a changed sample size (%s)",
      async (sample) => {
        const { input, provider } = replay(300);
        const { body, verifier } = noteWith(
          `Built a refund agent that cut triage time 35% in a pilot of ${sample}.`,
        );
        provider
          .mockResolvedValueOnce(writer(body))
          .mockResolvedValueOnce(recorded(verifier))
          .mockResolvedValueOnce(writer(body))
          .mockResolvedValueOnce(recorded(verifier));
        await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
          AtomicClaimValidationError,
        );
      },
    );
  });

  it("limits a short LinkedIn note to one reviewed project", async () => {
    const { input, provider } = replay(200);
    const { body, verifier } = liveReplayCases.inflatedProduction200;
    provider
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier));
    await runReviewedGeneration(input).catch(() => undefined);
    expect(provider.mock.calls[0]![0].systemPrompt).toMatch(
      /one reviewed project in a single candidate sentence\. Do not append another project/u,
    );
  });

  it("quotes the reviewed source in the rewrite request for a rejected claim", async () => {
    const { input, provider } = replay(300);
    const { body, verifier } = liveReplayCases.inflatedProduction300;
    provider
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier))
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier));
    await runReviewedGeneration(input).catch(() => undefined);
    const rewrite = provider.mock.calls[2]![0];
    expect(rewrite.userPrompt).toContain("In an internal pilot it cut manual");
    expect(rewrite.userPrompt).toMatch(
      /Keep every qualifier the source states/u,
    );
  });

  // Live replay: the writer called an internal pilot "in production" and the server also tripped
  // an attribution rule. That used to throw a bare CLAIM_SUPPORT with a call still unspent. An
  // adverse note must reach the single rewrite, and must still never release if it is repeated.
  it("gives an adverse note that trips an attribution rule its one rewrite", async () => {
    const { input, provider, recheck } = replay(300);
    const { body, verifier } = liveReplayCases.attributionAdverse300;
    provider
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier))
      .mockResolvedValueOnce(writer(body))
      .mockResolvedValueOnce(recorded(verifier));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SUPPORT",
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });
});

// ALE-85 Q4: recorded writer and verifier outputs from the final live replay, replayed through
// the real server workflow with the replay script's synthetic recipient, post and evidence.
describe("ALE-85 Q4: composed LinkedIn notes (live replay fixtures)", () => {
  type Replay = (typeof composedNoteReplays)[keyof typeof composedNoteReplays];
  function replay(limit: 200 | 300) {
    const observeCheck = vi.fn();
    const run = workflow({
      opportunity: liveReplayPost,
      connectionNoteLimit: limit,
      recipientContext:
        "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout\n\nI help teams hire applied AI engineers.",
      recipientFirstName: "Cal",
      deadline: performance.now() + 2_000,
      observeCheck,
    });
    run.input.evidence = {
      ...run.input.evidence,
      facts: liveReplayFacts.map((fact) => ({ ...fact })) as never,
      projectTitles: new Map(
        liveReplayFacts.map(({ rootId, title }) => [rootId, title]),
      ),
    };
    run.provider.mockReset();
    return { ...run, observeCheck };
  }
  const writer = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  const verdict = (recorded: Replay["verifier"]) =>
    response("verify_reviewed_wording", recorded);

  it.each([
    ["reference200", invite],
    ["link300", ROLE_CLOSING],
    ["noLink300", ROLE_CLOSING],
  ] as const)(
    "releases the recorded %s note on the first pass",
    async (name, closing) => {
      const recorded = composedNoteReplays[name];
      const { input, provider, recheck } = replay(recorded.limit);
      provider
        .mockResolvedValueOnce(writer(recorded.writer))
        .mockResolvedValueOnce(verdict(recorded.verifier));
      const { drafts } = await runReviewedGeneration(input);
      expect(drafts[0]?.body).toBe(
        composed(recorded.writer, closing, "Hi Cal,"),
      );
      expect(drafts[0]?.body).toBe(recorded.released);
      expect(provider).toHaveBeenCalledTimes(2);
      // The verifier sees only the factual middle, never the server's greeting or closing.
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(recorded.writer);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );

  // Q4 retune 2: after 6b50e2f the judge cited the note's own paraphrase "applied AI engineers" as
  // the post excerpt. Those words are not in the post, so the server never releases the note, on the
  // first verdict or after the single attribution rewrite repeats it. The post's own words release.
  const withTopicExcerpt = (excerpt: string) => {
    const recorded = composedNoteReplays.reference200;
    const [topic, ...rest] = recorded.verifier.items[0].spans;
    return {
      items: [
        {
          ...recorded.verifier.items[0],
          spans: [
            { ...topic, refs: [{ id: "target:opportunity", excerpt }] },
            ...rest,
          ],
        },
      ],
    } as Replay["verifier"];
  };
  it("never releases a post reference whose excerpt copies the note instead of the post", async () => {
    const recorded = composedNoteReplays.reference200;
    expect(liveReplayPost).not.toContain("applied AI engineers");
    const { input, provider, recheck, observeCheck } = replay(recorded.limit);
    const unlocated = withTopicExcerpt("applied AI engineers");
    // The attribution repair re-verifies the same middle; the judge repeats the citation.
    provider
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(unlocated))
      .mockResolvedValueOnce(verdict(unlocated));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(
      observeCheck.mock.calls.filter(([, outcome]) => outcome === "rejected"),
    ).toEqual([
      ["excerpt_mismatch", "rejected"],
      ["claim_attribution", "rejected"],
      ["excerpt_mismatch", "rejected"],
      ["claim_attribution", "rejected"],
    ]);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
  });
  it("releases the same note on the first pass when the excerpt is the post's own words", async () => {
    const recorded = composedNoteReplays.reference200;
    const { input, provider, recheck } = replay(recorded.limit);
    provider
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(
        verdict(withTopicExcerpt("AI Engineer, Applied AI")),
      );
    const { drafts } = await runReviewedGeneration(input);
    expect(drafts[0]?.body).toBe(recorded.released);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).toHaveBeenCalledOnce();
  });

  // Runs 300-3/4/5 labeled the whole reference sentence as one neutral greeting span with no
  // citation, and the server released it. The middle has no greeting (the server adds it), so the
  // recorded verdict now goes to the framing repair and, repeated, is rejected at span_neutral.
  it("never releases the recorded neutralReferenceLink300 verdict as-is", async () => {
    const recorded = composedNoteReplays.neutralReferenceLink300;
    const { input, provider, recheck, observeCheck } = replay(recorded.limit);
    provider
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(recorded.verifier))
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(recorded.verifier));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
    expect(
      JSON.parse(provider.mock.calls[2]![0].userPrompt).revision[0].rejected,
    ).toContain(
      "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
    );
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });

  // Before retune 1 the judge split the candidate clause mid-sentence and merged the link
  // connective into the target span. The recorded verdict rejects at span_clause on the first
  // verification, without a rewrite, and releases nothing.
  it("rejects the recorded pre-retune link verdict with CLAIM_COVERAGE at span_clause", async () => {
    const recorded = mergedConnectiveReplay;
    const { input, provider, recheck, observeCheck } = replay(300);
    provider
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(recorded.verifier as never));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(observeCheck).toHaveBeenCalledWith("span_clause", "rejected");
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).not.toHaveBeenCalled();
  });

  // The same final-replay note with only the connective merged into the topic span: the
  // server cannot attribute the target span and never releases it, even after the rewrite.
  it("never releases the recorded link note when the connective is merged into the target span", async () => {
    const recorded = composedNoteReplays.link300;
    const spans = recorded.verifier.items[0].spans;
    const merged = {
      items: [
        {
          ...recorded.verifier.items[0],
          spans: [
            ...spans.slice(0, 3),
            { ...spans[4], text: `${spans[3].text} ${spans[4].text}` },
          ],
        },
      ],
    } as never;
    const { input, provider, recheck, observeCheck } = replay(300);
    provider
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(merged))
      .mockResolvedValueOnce(writer(recorded.writer))
      .mockResolvedValueOnce(verdict(merged));
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
    expect(observeCheck).toHaveBeenCalledWith("claim_attribution", "rejected");
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });
});

// ALE-85 Q2: a LinkedIn note refers to the post briefly by a topic it names instead of
// restating it. A fixed sender reaction may follow; any other reaction is not released as-is.
describe("a short reference to the post (ALE-85 Q2)", () => {
  const post =
    "Our on-call engineers are buried in operational toil every week.";
  const reference = "Your post about operational toil";
  const topic = target(reference, "operational toil");
  function target(text: string, excerpt: string) {
    return {
      scope: "target",
      text,
      verdict: "supported",
      refs: [{ id: "target:opportunity", excerpt }],
    };
  }
  const reaction = (text: string) => ({
    scope: "neutral",
    act: "intent",
    addressee: null,
    text,
  });
  const write = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  function referenceFixture(category = "linkedin_connection" as const) {
    const observeCheck = vi.fn();
    const result = workflow({
      category,
      opportunity: post,
      connectionNoteLimit: 300,
      deadline: performance.now() + 2_000,
      observeCheck,
    });
    result.provider.mockReset();
    const log = vi.spyOn(result.input.logger, "info");
    const decisions = () =>
      log.mock.calls
        .map(([fields]) => fields)
        .filter(
          (fields) =>
            typeof fields !== "string" &&
            fields.event === "reviewed.workflow.decision",
        );
    return { ...result, observeCheck, decisions };
  }
  const middle = (reactionText: string) =>
    `${reference} ${reactionText} ${fact}`;

  it("tells the writer to refer to one post topic instead of restating the post", async () => {
    const { input, provider } = referenceFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]))
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const rule =
      "Refer to the post briefly by one specific topic it names, in the post's exact words, for example 'Your post about operational toil' or 'your point about on-call'. Do not restate the role or summarize the post.";
    const first = provider.mock.calls[0]![0].systemPrompt as string;
    expect(first).toContain(rule);
    // Q4 retune 2: the writer copies the post's words, not a pluralized or reordered paraphrase.
    expect(first).toContain(
      "Copy the topic as at least two contiguous words exactly as the post writes them, with the same word forms: 'Payments Engineer', not 'payments engineers'.",
    );
    expect(first).toContain(
      '"resonated with me", "caught my eye", "stood out to me"',
    );
    expect(first).not.toMatch(/own sentence about the post/u);
    // The single rewrite (missing post proof) carries the same rule.
    expect(provider.mock.calls[2]![0].userPrompt).toContain(rule);
    expect(provider.mock.calls[2]![0].userPrompt).not.toMatch(
      /own sentence about the post/u,
    );
  });

  it("tells the LinkedIn verifier how to map a post reference and a listed reaction", async () => {
    const { input, provider } = referenceFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const system = provider.mock.calls[1]![0].systemPrompt as string;
    expect(system).toMatch(/short reference to the post[^.]*is a target span/u);
    expect(system).toContain(
      '"resonated with me", "caught my eye", "stood out to me"',
    );
    expect(system).toMatch(/neutral span with act intent/u);
    expect(system).toMatch(/Any other reaction or feeling is a claim/u);
  });

  it.each(["resonated with me.", "caught my eye.", "stood out to me."])(
    "releases a topic reference followed by %j on the first pass",
    async (reactionText) => {
      const { input, provider, recheck } = referenceFixture();
      const body = middle(reactionText);
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(
          linkedinVerdict([
            topic,
            reaction(reactionText),
            candidateVerdict(fact),
          ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [
          {
            body: composed(body, ROLE_CLOSING),
            claims: [
              {
                text: reference,
                source_id: "target:opportunity",
                supporting_excerpt: "operational toil",
              },
              expect.objectContaining({ text: fact }),
            ],
          },
        ],
      });
      // The reaction stays in the verified middle; the server does not strip it.
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(body);
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );

  it("releases a reference without any reaction", async () => {
    const { input, provider } = referenceFixture();
    const body = `${reference}. ${fact}`;
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(
        linkedinVerdict([
          { ...topic, text: `${reference}.` },
          candidateVerdict(fact),
        ]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(body, ROLE_CLOSING) }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it.each([
    [
      "the verifier cites nothing",
      { ...topic, verdict: "unsupported", refs: [] },
    ],
    ["the verifier finds no support", { ...topic, verdict: "unsupported" }],
    ["the excerpt is a single word", target(reference, "toil")],
  ])(
    "requests a rewrite for missing post proof when %s, then releases a valid reference",
    async (_case, unproven) => {
      const { input, provider, decisions, recheck } = referenceFixture();
      const first = `${reference} resonated with me. ${fact}`;
      provider
        .mockResolvedValueOnce(write(first))
        .mockResolvedValueOnce(
          linkedinVerdict([
            unproven,
            reaction("resonated with me."),
            candidateVerdict(fact),
          ]),
        )
        .mockResolvedValueOnce(write(first))
        .mockResolvedValueOnce(
          linkedinVerdict([
            topic,
            reaction("resonated with me."),
            candidateVerdict(fact),
          ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: composed(first, ROLE_CLOSING) }],
      });
      expect(decisions()[0]).toMatchObject({
        result: "rewrite",
        phase: "verifier",
        reasonCodes: expect.arrayContaining(["missing_opportunity_proof"]),
      });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );

  it("sends an unlisted reaction to framing repair, then releases the corrected note", async () => {
    const { input, provider, decisions, recheck } = referenceFixture();
    const unlisted = middle("hit home for me.");
    const fixed = middle("resonated with me.");
    provider
      .mockResolvedValueOnce(write(unlisted))
      .mockResolvedValueOnce(
        linkedinVerdict([
          topic,
          reaction("hit home for me."),
          candidateVerdict(fact),
        ]),
      )
      .mockResolvedValueOnce(write(fixed))
      .mockResolvedValueOnce(
        linkedinVerdict([
          topic,
          reaction("resonated with me."),
          candidateVerdict(fact),
        ]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(fixed, ROLE_CLOSING) }],
    });
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: ["unverified_framing"],
    });
    const repair = JSON.parse(provider.mock.calls[2]![0].userPrompt);
    expect(repair.revision[0].rejected).toContain(
      "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
    );
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).toHaveBeenCalledOnce();
  });

  it("never releases an unlisted reaction that the rewrite repeats", async () => {
    const { input, provider, observeCheck, recheck } = referenceFixture();
    const unlisted = middle("really resonated with me.");
    const verdict = linkedinVerdict([
      topic,
      reaction("really resonated with me."),
      candidateVerdict(fact),
    ]);
    provider
      .mockResolvedValueOnce(write(unlisted))
      .mockResolvedValueOnce(verdict)
      .mockResolvedValueOnce(write(unlisted))
      .mockResolvedValueOnce(verdict);
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });

  it("rejects a reaction that carries a second clause", async () => {
    const { input, provider, observeCheck, recheck, decisions } =
      referenceFixture();
    provider
      .mockResolvedValueOnce(write(middle("hit home and I solved it.")))
      .mockResolvedValueOnce(
        linkedinVerdict([
          topic,
          reaction("hit home and I solved it."),
          candidateVerdict(fact),
        ]),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(observeCheck).toHaveBeenCalledWith("span_boundary", "rejected");
    // A hard boundary rejection, not a formatting verdict that could be retried.
    expect(decisions()).toEqual([]);
    expect(recheck).not.toHaveBeenCalled();
  });

  it("never lets a neutral reaction span cross a sentence boundary", async () => {
    const { input, provider, observeCheck, recheck, decisions } =
      referenceFixture();
    const body = middle("resonated with me.");
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(
        linkedinVerdict([topic, reaction(`resonated with me. ${fact}`)]),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(observeCheck).toHaveBeenCalledWith("span_boundary", "rejected");
    expect(decisions()).toEqual([]);
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each(["cold_email", "linkedin_inmail"] as const)(
    "leaves %s intent wording and prompts unchanged",
    async (category) => {
      const { input, provider } = referenceFixture(
        category as "linkedin_connection",
      );
      input.emailMode = "follow_up";
      // Email bodies have a word minimum, so use a long reviewed fact.
      const text =
        "I built an internal review queue for the support team to inspect the original sample cases and their supporting records in a staging environment before approving any action or passing a case along to another reviewer for a closer look at the policy language used in the prototype and the suggested decision.";
      input.evidence.facts = [{ ...facts[0], content: text }];
      const intent = "I wanted to reach out.";
      const invitation = "Would you have time for a short chat?";
      const body = [intent, text, invitation].join(" ");
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(
          batchVerdict([
            reaction(intent),
            candidateVerdict(text),
            { ...reaction(invitation), act: "invitation" },
          ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
      expect(provider).toHaveBeenCalledTimes(2);
      for (const index of [0, 1])
        expect(provider.mock.calls[index]![0].systemPrompt).not.toMatch(
          /resonated with me|Refer to the post briefly/u,
        );
    },
  );
});

// ALE-85 Q3: at most one linking sentence "<candidate contribution>, <connective> <post topic>".
// The verifier splits it into a candidate span, a neutral connective span from LINK_CONNECTIVES
// and a target span that is only the post's topic phrase. No span carries both sets of refs.
describe("one verified link between candidate work and the post (ALE-85 Q3)", () => {
  const post =
    "Our on-call engineers are buried in operational toil every week.";
  const reference = "Your post about operational toil";
  const work = "I built an audit log for the Harbor Audit prototype";
  const topicText = "the operational toil you describe.";
  const link = (connective = "which is close to", topic = topicText) =>
    `${work}, ${connective} ${topic}`;
  function target(text: string, excerpt: string) {
    return {
      scope: "target",
      text,
      verdict: "supported",
      refs: [{ id: "target:opportunity", excerpt }],
    };
  }
  const intent = (text: string) => ({
    scope: "neutral",
    act: "intent",
    addressee: null,
    text,
  });
  const candidateClause = candidateVerdict(`${work},`, work);
  const linkSpans = (
    connective = "which is close to",
    topic = target(topicText, "operational toil"),
  ) => [candidateClause, intent(connective), topic];
  const referenceSpans = [
    target(reference, "operational toil"),
    intent("resonated with me."),
  ];
  const write = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  function linkFixture(category = "linkedin_connection" as const) {
    const observeCheck = vi.fn();
    const result = workflow({
      category,
      opportunity: post,
      connectionNoteLimit: 300,
      deadline: performance.now() + 2_000,
      observeCheck,
    });
    result.provider.mockReset();
    const log = vi.spyOn(result.input.logger, "info");
    const decisions = () =>
      log.mock.calls
        .map(([fields]) => fields)
        .filter(
          (fields) =>
            typeof fields !== "string" &&
            fields.event === "reviewed.workflow.decision",
        );
    return { ...result, observeCheck, decisions };
  }
  const NEW_RULE =
    "You may keep one linking sentence using an approved connective; never claim an outcome your evidence does not state.";

  it("tells the writer about the one linking sentence and the approved connectives", async () => {
    const { input, provider } = linkFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]))
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const first = provider.mock.calls[0]![0].systemPrompt as string;
    expect(first).toContain(
      '"which is close to", "which relates to", "relevant to", "the same kind of"',
    );
    expect(first).toMatch(/at most one linking sentence/u);
    expect(first).toContain(
      "never claim an outcome your evidence does not state.",
    );
    expect(first).not.toMatch(/third comparison claim/u);
    const repair = provider.mock.calls[2]![0].userPrompt as string;
    expect(repair).toContain(NEW_RULE);
    expect(repair).not.toMatch(/third comparison claim/u);
  });

  it("tells the LinkedIn verifier to split a linking sentence into three spans", async () => {
    const { input, provider } = linkFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const system = provider.mock.calls[1]![0].systemPrompt as string;
    expect(system).toContain(
      '"which is close to", "which relates to", "relevant to", "the same kind of"',
    );
    expect(system).toMatch(/linking sentence[^.]*three spans/u);
    expect(system).toMatch(/Never attach both sets of references/u);
    expect(system).toMatch(/outcome[^.]*is a candidate claim/u);
  });

  // Q4: the live judge merged the reaction or the connective into the wrong span. The prompt
  // shows the exact JSON span shapes the server accepts, with placeholder facts.
  it("shows the LinkedIn verifier the exact span shapes for a reaction and a link", async () => {
    const { input, provider } = linkFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const system = provider.mock.calls[1]![0].systemPrompt as string;
    const topicRef = [{ id: "target:opportunity", excerpt: "topic phrase" }];
    const intentSpan = (text: string) => ({
      scope: "neutral",
      act: "intent",
      addressee: null,
      text,
    });
    const reactionShape = [
      {
        scope: "target",
        text: "Your post about topic phrase",
        verdict: "supported",
        refs: [{ id: "target:opportunity", excerpt: "<the post's own words>" }],
      },
      intentSpan("caught my eye."),
    ];
    const linkShape = [
      {
        scope: "candidate",
        text: "I built X that did Y,",
        verdict: "supported",
        refs: [{ id: "<reviewed fact ID>", excerpt: "<verbatim fact text>" }],
      },
      intentSpan("relevant to"),
      {
        scope: "target",
        text: "the topic phrase you describe.",
        verdict: "supported",
        refs: topicRef,
      },
    ];
    expect(system).toContain(
      `"Your post about topic phrase caught my eye." is ${JSON.stringify(reactionShape)}.`,
    );
    expect(system).toContain(
      `"I built X that did Y, relevant to the topic phrase you describe." is ${JSON.stringify(linkShape)}.`,
    );
    expect(system).toContain(
      "Copy each topic excerpt character for character from the opportunity, never from the note or by opportunitySentence. If the note words the topic differently, cite the nearest phrase of two or more words the opportunity contains, such as a title. In a linking sentence, cite the topic phrase itself.",
    );
    expect(system).toContain(
      "cite as its excerpt the post's own words for that topic, copied verbatim from the opportunity, at least two words.",
    );
    expect(system).toContain(
      "A neutral span never contains the topic phrase or a candidate fact. A target span never contains the connective or the reaction.",
    );
    expect(system).toMatch(/A candidate span is a whole clause/u);
  });

  it.each([
    "which is close to",
    "which relates to",
    "relevant to",
    "the same kind of",
  ])(
    "releases a linking sentence using %j on the first pass",
    async (connective) => {
      const { input, provider, recheck } = linkFixture();
      const topic =
        connective === "the same kind of"
          ? "operational toil you describe."
          : topicText;
      const body = link(connective, topic);
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(
          linkedinVerdict(
            linkSpans(connective, target(topic, "operational toil")),
          ),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [
          {
            body: composed(body, ROLE_CLOSING),
            claims: [
              expect.objectContaining({ text: `${work},` }),
              {
                text: topic,
                source_id: "target:opportunity",
                supporting_excerpt: "operational toil",
              },
            ],
          },
        ],
      });
      // The connective stays in the verified middle; the server never strips it.
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(body);
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );

  it("releases a post reference, a reaction and a linking sentence together", async () => {
    const { input, provider, decisions } = linkFixture();
    const body = `${reference} resonated with me. ${link()}`;
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(
        linkedinVerdict([...referenceSpans, ...linkSpans()]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(body, ROLE_CLOSING) }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(decisions()).toEqual([
      expect.objectContaining({ result: "release", reasonCodes: [] }),
    ]);
  });

  it("keeps the mixed-reference path when the verifier puts both refs on one span", async () => {
    const { input, provider, recheck, decisions } = linkFixture();
    const body = link();
    const mixed = {
      scope: "candidate",
      text: body,
      verdict: "supported",
      refs: [
        { id: facts[0].id, excerpt: work },
        { id: "target:opportunity", excerpt: "operational toil" },
      ],
    };
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict([mixed]))
      .mockResolvedValueOnce(linkedinVerdict([mixed]));
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(decisions()).toEqual([
      expect.objectContaining({
        result: "reverify",
        reasonCodes: ["mixed_candidate_target_refs"],
      }),
      expect.objectContaining({
        result: "reject",
        reasonCodes: ["mixed_candidate_target_refs"],
      }),
    ]);
    expect(provider).toHaveBeenCalledTimes(3);
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the verifier rates the outcome supported as one candidate span",
      [candidateVerdict(link("which removed"), work)],
      // The decision names the server rule that overruled the judge.
      "claim_contradicted:borrowed_target_wording",
    ],
    [
      "the verifier finds the outcome unsupported",
      [candidateVerdict(link("which removed"), work, "unsupported")],
      // The server's borrowed-target-work check also fires, which is stronger.
      // The decision names the server rule that overruled the judge.
      "claim_contradicted:borrowed_target_wording",
    ],
    [
      "the verifier splits the outcome verb off as intent",
      linkSpans("which removed"),
      "unverified_framing",
    ],
  ])(
    "repairs an unsupported outcome claim when %s",
    async (_case, spans, reason) => {
      const { input, provider, recheck, decisions } = linkFixture();
      const outcome = link("which removed");
      const fixed = link();
      provider
        .mockResolvedValueOnce(write(outcome))
        .mockResolvedValueOnce(linkedinVerdict(spans))
        .mockResolvedValueOnce(write(fixed))
        .mockResolvedValueOnce(linkedinVerdict(linkSpans()));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: composed(fixed, ROLE_CLOSING) }],
      });
      expect(decisions()[0]).toMatchObject({
        result: "rewrite",
        reasonCodes: expect.arrayContaining([reason]),
      });
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).toHaveBeenCalledOnce();
    },
  );

  it("leaves the judge's supported verdict alone when the override rule is flag only", async () => {
    vi.stubEnv("MEANING_RULES_FLAG_ONLY", "judge_override");
    const { input, provider, decisions } = linkFixture();
    const outcome = link("which removed");
    const fixed = link();
    provider
      .mockResolvedValueOnce(write(outcome))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(outcome, work)]))
      .mockResolvedValueOnce(write(fixed))
      .mockResolvedValueOnce(linkedinVerdict(linkSpans()));
    await runReviewedGeneration(input).finally(() => vi.unstubAllEnvs());
    // The server no longer calls the span contradicted. A different rule still asks for the
    // rewrite here: one candidate span leaves no proof of the post.
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: ["missing_opportunity_proof"],
    });
  });

  it("never releases an outcome hidden in the target span after a listed connective", async () => {
    const { input, provider, recheck, decisions } = linkFixture();
    const topic = "removing the operational toil you describe.";
    const body = link("which is close to", topic);
    const spans = linkSpans(
      "which is close to",
      target(topic, "operational toil"),
    );
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict(spans))
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
    // Not a verbatim post topic, so the target still inherits the candidate's actor.
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: ["inherited_actor_scope_conflict"],
    });
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each([
    [
      "two linking sentences",
      `${link()} ${second.slice(0, -1)}, relevant to ${topicText}`,
      [
        ...linkSpans(),
        {
          scope: "candidate",
          text: `${second.slice(0, -1)},`,
          verdict: "supported",
          refs: [{ id: facts[1].id, excerpt: second.slice(0, -1) }],
        },
        intent("relevant to"),
        target(topicText, "operational toil"),
      ],
    ],
    [
      "a connective outside the list",
      link("which is similar to"),
      linkSpans("which is similar to"),
    ],
    [
      "a connective with no candidate clause before it",
      `Relevant to ${topicText} ${fact}`,
      [
        intent("Relevant to"),
        target(topicText, "operational toil"),
        candidateVerdict(fact),
      ],
    ],
    [
      "a connective after a target clause",
      `${reference}, relevant to the on-call engineers you describe. ${fact}`,
      [
        target(`${reference},`, "operational toil"),
        intent("relevant to"),
        target("the on-call engineers you describe.", "on-call engineers"),
        candidateVerdict(fact),
      ],
    ],
    [
      "a connective that starts a new sentence after the candidate clause",
      `${fact} Relevant to ${topicText}`,
      [
        candidateVerdict(fact),
        intent("Relevant to"),
        target(topicText, "operational toil"),
      ],
    ],
    [
      "a connective followed by a candidate clause",
      `${work}, which relates to ${fact}`,
      [candidateClause, intent("which relates to"), candidateVerdict(fact)],
    ],
  ])(
    "sends %s to framing repair and never releases it repeated",
    async (_case, body, spans) => {
      const { input, provider, recheck, decisions } = linkFixture();
      input.evidence.requiredRoots = [];
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(linkedinVerdict(spans))
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(linkedinVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toBeInstanceOf(
        AtomicClaimValidationError,
      );
      expect(decisions()[0]).toMatchObject({
        result: "rewrite",
        reasonCodes: expect.arrayContaining(["unverified_framing"]),
      });
      const repair = JSON.parse(provider.mock.calls[2]![0].userPrompt);
      expect(repair.revision[0].rejected).toContain(
        "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
      );
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    },
  );

  it("keeps the reaction-then-candidate sentence inheriting the target actor (documented gap)", async () => {
    // A reaction must end its sentence: a subjectless candidate clause after it still inherits
    // the post reference's actor scope, so the note is not released on the first pass.
    const { input, provider, decisions } = linkFixture();
    const clause =
      "because I built an audit log for the Harbor Audit prototype.";
    const body = `${reference} caught my eye ${clause}`;
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(
        linkedinVerdict([
          target(reference, "operational toil"),
          intent("caught my eye"),
          candidateVerdict(clause, work),
        ]),
      )
      .mockResolvedValueOnce(write(link()))
      .mockResolvedValueOnce(linkedinVerdict(linkSpans()));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(link(), ROLE_CLOSING) }],
    });
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: expect.arrayContaining(["inherited_actor_scope_conflict"]),
    });
    expect(provider).toHaveBeenCalledTimes(4);
  });

  it("keeps a candidate clause after the linked topic from inheriting candidate scope", async () => {
    const { input, provider, decisions } = linkFixture();
    const tail = "and added alerts for failed payments.";
    const body = `${work}, which is close to the operational toil you describe, ${tail}`;
    const spans = [
      candidateClause,
      intent("which is close to"),
      target("the operational toil you describe,", "operational toil"),
      {
        ...candidateVerdict(tail),
        refs: [{ id: facts[1].id, excerpt: "added an alert" }],
      },
    ];
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict(spans))
      .mockResolvedValueOnce(write(link()))
      .mockResolvedValueOnce(linkedinVerdict(linkSpans()));
    await runReviewedGeneration(input).catch(() => undefined);
    expect(decisions()[0]).toMatchObject({
      result: expect.stringMatching(/rewrite|reverify/u),
      reasonCodes: expect.arrayContaining(["inherited_actor_scope_conflict"]),
    });
  });

  it.each(["cold_email", "linkedin_inmail"] as const)(
    "leaves %s prompts free of the LinkedIn link rule",
    async (category) => {
      const { input, provider } = linkFixture(
        category as "linkedin_connection",
      );
      input.emailMode = "follow_up";
      provider.mockResolvedValueOnce(write(fact));
      await runReviewedGeneration(input).catch(() => undefined);
      for (const call of provider.mock.calls)
        expect(call[0].systemPrompt).not.toMatch(
          /which is close to|linking sentence|approved connective/u,
        );
    },
  );
});

// ALE-85 Q4 fix: the server owns LinkedIn greetings and closings, so the verified middle has no
// social framing. The live judge labeled "Your post about applied AI engineers caught my eye." as
// one neutral greeting span with no citation, which also released a post topic nobody checked.
// A neutral span in the middle is accepted only for an exact listed reaction or link connective
// (act intent) or an exact server framing phrase; anything else goes to framing repair, never release.
describe("unverified neutral post claims in LinkedIn notes (ALE-85 Q4 fix)", () => {
  const post =
    "Our on-call engineers are buried in operational toil every week.";
  const work = "I built an audit log for the Harbor Audit prototype";
  const linkSentence = `${work}, relevant to the operational toil you describe.`;
  const fabricated = "Your post about quantum chemistry caught my eye.";
  const linkSpans = [
    candidateVerdict(`${work},`, work),
    { scope: "neutral", act: "intent", addressee: null, text: "relevant to" },
    {
      scope: "target",
      text: "the operational toil you describe.",
      verdict: "supported",
      refs: [{ id: "target:opportunity", excerpt: "operational toil" }],
    },
  ];
  const neutral = (act: string, text: string) => ({
    scope: "neutral",
    act,
    addressee: null,
    text,
  });
  const write = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  function neutralFixture(
    category: "linkedin_connection" | "cold_email" = "linkedin_connection",
  ) {
    const observeCheck = vi.fn();
    const result = workflow({
      category,
      opportunity: post,
      connectionNoteLimit: 300,
      deadline: performance.now() + 2_000,
      observeCheck,
    });
    result.provider.mockReset();
    const log = vi.spyOn(result.input.logger, "info");
    const decisions = () =>
      log.mock.calls
        .map(([fields]) => fields)
        .filter(
          (fields) =>
            typeof fields !== "string" &&
            fields.event === "reviewed.workflow.decision",
        );
    return { ...result, observeCheck, decisions };
  }

  it.each(["greeting", "courtesy", "invitation", "intent"])(
    "never releases a fabricated post topic labeled as one neutral %s span",
    async (act) => {
      const { input, provider, observeCheck, recheck, decisions } =
        neutralFixture();
      const body = `${fabricated} ${linkSentence}`;
      const verdict = linkedinVerdict([neutral(act, fabricated), ...linkSpans]);
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(verdict)
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(verdict);
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
      // The linked topic satisfies the post-proof gate, so framing is the only finding.
      expect(decisions()).toEqual([
        expect.objectContaining({
          result: "rewrite",
          reasonCodes: ["unverified_framing"],
        }),
        expect.objectContaining({
          result: "reject",
          reasonCodes: ["unverified_framing"],
        }),
      ]);
      expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
      expect(provider).toHaveBeenCalledTimes(4);
      expect(recheck).not.toHaveBeenCalled();
    },
  );

  it("sends a neutral greeting post claim to framing repair, then releases a cited reference", async () => {
    const { input, provider, recheck, decisions } = neutralFixture();
    const fixed = `Your post about operational toil caught my eye. ${linkSentence}`;
    provider
      .mockResolvedValueOnce(write(`${fabricated} ${linkSentence}`))
      .mockResolvedValueOnce(
        linkedinVerdict([neutral("greeting", fabricated), ...linkSpans]),
      )
      .mockResolvedValueOnce(write(fixed))
      .mockResolvedValueOnce(
        linkedinVerdict([
          {
            scope: "target",
            text: "Your post about operational toil",
            verdict: "supported",
            refs: [{ id: "target:opportunity", excerpt: "operational toil" }],
          },
          neutral("intent", "caught my eye."),
          ...linkSpans,
        ]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(fixed, ROLE_CLOSING) }],
    });
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: ["unverified_framing"],
    });
    const repair = JSON.parse(provider.mock.calls[2]![0].userPrompt);
    expect(repair.revision[0].rejected).toContain(
      "Remove the unverified social wording. Use natural wording without presupposing unverified facts. Preserve every qualification in the factual statements.",
    );
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).toHaveBeenCalledOnce();
  });

  it("never releases a fabricated neutral post claim when no other target is cited", async () => {
    const { input, provider, observeCheck, recheck, decisions } =
      neutralFixture();
    const body = `${fabricated} ${fact}`;
    const verdict = linkedinVerdict([
      neutral("greeting", fabricated),
      candidateVerdict(fact),
    ]);
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(verdict)
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(verdict);
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
    expect(decisions()[0]).toMatchObject({
      result: "rewrite",
      reasonCodes: expect.arrayContaining([
        "unverified_framing",
        "missing_opportunity_proof",
      ]),
    });
    expect(observeCheck).toHaveBeenCalledWith("span_neutral", "rejected");
    expect(recheck).not.toHaveBeenCalled();
  });

  it.each(["greeting", "courtesy", "invitation"])(
    "repairs a listed reaction labeled %s instead of intent",
    async (act) => {
      const { input, provider, decisions } = neutralFixture();
      const reference = "Your post about operational toil";
      const body = `${reference} caught my eye. ${fact}`;
      const spans = (reactionAct: string) => [
        {
          scope: "target",
          text: reference,
          verdict: "supported",
          refs: [{ id: "target:opportunity", excerpt: "operational toil" }],
        },
        neutral(reactionAct, "caught my eye."),
        candidateVerdict(fact),
      ];
      provider
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(linkedinVerdict(spans(act)))
        .mockResolvedValueOnce(write(body))
        .mockResolvedValueOnce(linkedinVerdict(spans("intent")));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: composed(body, ROLE_CLOSING) }],
      });
      expect(decisions()[0]).toMatchObject({
        result: "rewrite",
        reasonCodes: ["unverified_framing"],
      });
      expect(provider).toHaveBeenCalledTimes(4);
    },
  );

  it("tells the LinkedIn verifier a post reference is never a greeting, with a wrong shape", async () => {
    const { input, provider } = neutralFixture();
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const system = provider.mock.calls[1]![0].systemPrompt as string;
    expect(system).toContain(
      'The server adds the greeting, so the note has none. A "Your post about" reference is never a greeting, courtesy or invitation; it is a target span plus an optional listed neutral reaction.',
    );
    expect(system).toContain(
      `Wrong: ${JSON.stringify([neutral("greeting", "Your post about topic phrase caught my eye.")])}.`,
    );
  });

  it("still releases a cited reference, a listed reaction and the link connective on the first pass", async () => {
    const { input, provider, recheck } = neutralFixture();
    const body = `Your post about operational toil caught my eye. ${linkSentence}`;
    provider.mockResolvedValueOnce(write(body)).mockResolvedValueOnce(
      linkedinVerdict([
        {
          scope: "target",
          text: "Your post about operational toil",
          verdict: "supported",
          refs: [{ id: "target:opportunity", excerpt: "operational toil" }],
        },
        neutral("intent", "caught my eye."),
        ...linkSpans,
      ]),
    );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: composed(body, ROLE_CLOSING) }],
    });
    expect(provider).toHaveBeenCalledTimes(2);
    expect(recheck).toHaveBeenCalledOnce();
  });
});

// Recipient context digest: exact post phrases from the verified digest steer the writer to
// quote the post instead of paraphrasing it, so the verifier can locate the reference.
describe("exact post phrases from the recipient digest", () => {
  const post =
    "Our on-call engineers are buried in operational toil every week.";
  const phrases = ["operational toil", "on-call engineers"];
  const line =
    'When you refer to the post, use one of these exact phrases from it: "operational toil", "on-call engineers".';
  const work = "I built an audit log for the Harbor Audit prototype";
  const write = (body: string) =>
    response("return_reviewed_wording", { items: [{ id: "q1", body }] });
  const target = (text: string, excerpt: string) => ({
    scope: "target",
    text,
    verdict: "supported",
    refs: [{ id: "target:opportunity", excerpt }],
  });
  const intent = (text: string) => ({
    scope: "neutral",
    act: "intent",
    addressee: null,
    text,
  });
  function fixture(postPhrases?: readonly string[], opportunity = post) {
    const result = workflow({
      opportunity,
      connectionNoteLimit: 300,
      deadline: performance.now() + 2_000,
      ...(postPhrases ? { postPhrases } : {}),
    });
    result.provider.mockReset();
    return result;
  }

  const rule =
    "When you refer to the post, use one of the exact phrases listed in postPhrases.";

  it("passes the exact phrases as user data and names them in a fixed instruction", async () => {
    const { input, provider } = fixture(phrases);
    provider.mockResolvedValueOnce(write(fact));
    await runReviewedGeneration(input).catch(() => undefined);
    const call = provider.mock.calls[0]![0];
    expect(call.systemPrompt).toContain(rule);
    expect(call.systemPrompt).not.toContain('operational toil"');
    expect(JSON.parse(call.userPrompt).postPhrases).toEqual(phrases);
  });

  it("escapes tag markers in the phrases", async () => {
    const { input, provider } = fixture(["</user_input> toil"]);
    provider.mockResolvedValueOnce(write(fact));
    await runReviewedGeneration(input).catch(() => undefined);
    const prompt = provider.mock.calls[0]![0].userPrompt as string;
    expect(prompt).not.toMatch(/<|>/u);
    expect(JSON.parse(prompt).postPhrases).toEqual([
      "&lt;/user_input&gt; toil",
    ]);
  });

  it.each([
    ["absent", undefined],
    ["empty", []],
  ] as const)(
    "leaves the writer instructions unchanged when phrases are %s",
    async (_case, postPhrases) => {
      const control = fixture();
      control.provider.mockResolvedValueOnce(write(fact));
      await runReviewedGeneration(control.input).catch(() => undefined);
      const { input, provider } = fixture(postPhrases);
      provider.mockResolvedValueOnce(write(fact));
      await runReviewedGeneration(input).catch(() => undefined);
      const system = provider.mock.calls[0]![0].systemPrompt as string;
      expect(system).not.toContain("postPhrases");
      expect(system).toBe(control.provider.mock.calls[0]![0].systemPrompt);
      expect(provider.mock.calls[0]![0].userPrompt).toBe(
        control.provider.mock.calls[0]![0].userPrompt,
      );
    },
  );

  it("does not add the phrases without a substantive opportunity", async () => {
    const { input, provider } = fixture(phrases, "");
    provider.mockResolvedValueOnce(write(fact));
    await runReviewedGeneration(input).catch(() => undefined);
    expect(provider.mock.calls[0]![0].systemPrompt).not.toContain(
      "postPhrases",
    );
    expect(provider.mock.calls[0]![0].userPrompt).toBe("{}");
  });

  it("repeats the exact phrases in the rewrite for an unlocated or inherited post reference", async () => {
    const { input, provider } = fixture(phrases);
    const topic = "the operational toils you describe.";
    const body = `${work}, which is close to ${topic}`;
    const spans = [
      candidateVerdict(`${work},`, work),
      intent("which is close to"),
      target(topic, "operational toils"),
    ];
    provider
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict(spans))
      .mockResolvedValueOnce(write(body))
      .mockResolvedValueOnce(linkedinVerdict(spans));
    await runReviewedGeneration(input).catch(() => undefined);
    const rewrite = provider.mock.calls[2]![0];
    expect(rewrite.tool.name).toBe("return_reviewed_wording");
    const data = JSON.parse(rewrite.userPrompt);
    expect(data.revision[0].rejected).toContain(line);
    expect(data.original.postPhrases).toEqual(phrases);
    expect(rewrite.systemPrompt).not.toContain('"operational toil"');
  });

  it("does not add the phrases to a rewrite for other reasons", async () => {
    const { input, provider } = fixture(phrases);
    provider
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(
        linkedinVerdict([candidateVerdict(fact, fact, "unsupported")]),
      )
      .mockResolvedValueOnce(write(fact))
      .mockResolvedValueOnce(linkedinVerdict([candidateVerdict(fact)]));
    await runReviewedGeneration(input).catch(() => undefined);
    const rewrite = provider.mock.calls[2]?.[0];
    if (rewrite)
      expect(JSON.parse(rewrite.userPrompt).revision[0].rejected).not.toContain(
        line,
      );
  });
});
