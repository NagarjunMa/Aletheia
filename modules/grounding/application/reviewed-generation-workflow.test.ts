import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { runReviewedGeneration } from "./reviewed-generation-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";

const fact = "I built an audit log for the Harbor Audit prototype.";
const second = "I added an alert for failed payments.";
const invite = "Open to connecting?";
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
            spans: [
              {
                scope: "candidate",
                text: fact,
                verdict: "supported",
                refs: [{ id: facts[0].id, excerpt: fact }],
              },
              { scope: "neutral", text: invite },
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
  "requires explicit project attribution across paragraphs (%s)",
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
                { scope: "neutral", text: invite },
              ],
            },
          ],
        }),
      );
    if (attributed)
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
    else
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
    expect(provider).toHaveBeenCalledTimes(2);
  },
);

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
      const { input, provider, recheck } = workflow({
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
            { scope: "neutral", text: close },
          ]),
        );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
      expect(provider).toHaveBeenCalledTimes(2);
      expect(recheck).toHaveBeenCalledTimes(1);
    },
  );
  it("recovers an unrecognized closing within the existing correction budget", async () => {
    const { input, provider, recheck } = workflow({
      deadline: performance.now() + 2000,
    });
    const log = vi.spyOn(input.logger, "info");
    const original = "Would it suit you to exchange a few ideas?";
    provider.mockReset();
    for (const closing of [original, invite]) {
      const body = fact + " " + closing;
      provider
        .mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        )
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(fact),
            { scope: "neutral", text: closing },
          ]),
        );
    }
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: fact + " " + invite }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "rewrite",
      phase: "verifier",
      ordinal: 2,
      reasonCodes: ["unverified_framing"],
    });
    expect(recheck).toHaveBeenCalledTimes(1);
  });
  it.each([
    "Thanks for offering me the role!",
    "Could we discuss my production Kubernetes deployment?",
  ])(
    "never releases a factual presupposition labeled neutral: %s",
    async (closing) => {
      const { input, provider, recheck } = workflow({
        deadline: performance.now() + 2000,
      });
      const body = fact + " " + closing;
      provider
        .mockReset()
        .mockImplementation(async ({ tool }) =>
          tool.name === "return_reviewed_wording"
            ? response(tool.name, { items: [{ id: "q1", body }] })
            : batchVerdict([
                candidateVerdict(fact),
                { scope: "neutral", text: closing },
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
    const verdict = batchVerdict([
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
      { scope: "neutral", text: invite },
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
    const body = [
      statement,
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
    const good = batchVerdict([
      candidateVerdict(statement, fact),
      { scope: "neutral", text: invite },
    ]);
    const merged = candidateVerdict(
      body,
      fact,
      scenario === "unsupported" ? "unsupported" : "supported",
    );
    if (scenario === "wrong_source") merged.refs[0]!.id = "foreign";
    const bad = batchVerdict([merged]);
    provider.mockReset().mockResolvedValueOnce(draft);
    if (scenario === "after_repair") {
      provider
        .mockResolvedValueOnce(
          batchVerdict([
            candidateVerdict(statement, fact, "unsupported"),
            { scope: "neutral", text: invite },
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
    provider
      .mockImplementationOnce(async ({ userPrompt, tool }) => {
        expect(JSON.parse(userPrompt).requestedIds).toEqual(["q2"]);
        return response(tool.name, { items: [answers[1]] });
      })
      .mockImplementationOnce(async ({ userPrompt, tool }) => {
        expect(
          JSON.parse(userPrompt).items.map((i: { body: string }) => i.body),
        ).toEqual([gapBody, payment]);
        return response(tool.name, { items: [...proofs].reverse() });
      });
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: answers,
    });
    expect(admit.mock.calls.map(([step]) => step)).toEqual(
      kind === "short" ? [2, 3] : [2, 3, 4],
    );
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
      .mockResolvedValueOnce(batchVerdict(spans));
    const result = await runReviewedGeneration(input);
    expect(result.drafts[0]?.body).toBe(body);
    expect(
      JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
    ).toBe(body);
    expect(recheck).toHaveBeenCalledWith(
      [projects[1]],
      [body],
      expect.anything(),
    );
  });

  it.each([false, true])(
    "fits 205/200 by removing an approved greeting and preserves the rewrite for mixed proof (%s)",
    async (mixed) => {
      const { input, provider, recheck } = fixture(hp);
      const text =
        "I automated BIOS setup on enterprise devices during a supervised pilot and documented the firmware checks for support staff.";
      const reviewed = { ...projects[1]!, content: text };
      input.evidence.facts = [reviewed];
      const work = {
        ...contribution(1),
        text,
        refs: [{ id: reviewed.id, excerpt: text }],
      };
      const body = [hp, text, invite].join(" ");
      expect(("Hi Cal, " + body).length).toBe(205);
      provider.mockResolvedValueOnce(note("Hi Cal, " + body));
      if (mixed) {
        provider
          .mockResolvedValueOnce(
            batchVerdict([
              target(hp, hp),
              { ...work, refs: [...work.refs, ...target(hp, hp).refs] },
              { scope: "neutral", text: invite },
            ]),
          )
          .mockResolvedValueOnce(note(body));
      }
      provider.mockResolvedValueOnce(
        batchVerdict([
          target(hp, hp),
          work,
          { scope: "neutral", text: invite },
        ]),
      );
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
      });
      expect(provider).toHaveBeenCalledTimes(mixed ? 4 : 2);
      expect(
        JSON.parse(provider.mock.calls[1]![0].userPrompt).items[0].body,
      ).toBe(body);
      expect(recheck).toHaveBeenCalledWith(
        [reviewed],
        [body],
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
        batchVerdict([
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
              body,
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
    const next = [
      { ...work, text: work.text.slice(0, -1) + "," },
      target("which relates to enterprise device provisioning.", hp),
    ];
    for (const spans of [first, next]) {
      provider
        .mockResolvedValueOnce(note(spans.map((s) => s.text).join(" ")))
        .mockResolvedValueOnce(batchVerdict(spans));
    }
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "rewrite",
      phase: "verifier",
      ordinal: 2,
      reasonCodes: ["mixed_candidate_target_refs"],
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      result: "reject",
      phase: "reverify",
      ordinal: 4,
      reasonCodes: ["inherited_actor_scope_conflict"],
    });
  });
  it("records missing job proof when the judge rated a candidate-only draft relevant", async () => {
    const { input, provider } = fixture(hp, 300);
    const log = vi.spyOn(input.logger, "info");
    const work = contribution(1);
    provider
      .mockResolvedValueOnce(note(work.text))
      .mockResolvedValueOnce(batchVerdict([work]))
      .mockResolvedValueOnce(note(work.text + " " + hp))
      .mockResolvedValueOnce(batchVerdict([work, target(hp, hp)]));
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
      .mockResolvedValueOnce(batchVerdict([work]))
      .mockResolvedValueOnce(
        note(
          "This reviewed project covers device provisioning. "
            .repeat(7)
            .slice(0, 320) + ".",
        ),
      );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_COVERAGE",
    });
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
            actual: 321,
            minimum: 1,
            maximum: 300,
            unit: "characters",
          },
        ],
      },
    ]);
  });
  it("repairs 204/200 before judging, without cutting qualifications", async () => {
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
        batchVerdict([target(hiring, hiring), contribution(0)]),
      );
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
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
          actual: 204,
          minimum: 1,
          maximum: 200,
          unit: "characters",
        },
      ],
    });
    expect(log).toHaveBeenCalledWith({
      event: "reviewed.workflow.decision",
      decisionVersion: 1,
      phase: "reverify",
      ordinal: 3,
      result: "release",
      reasonCodes: [],
    });
    expect(admit).toHaveBeenCalledTimes(2);
  });

  it.each([
    "first-person interest",
    "actor change",
    "mixed sources",
    "target mixed sources",
  ])("requires fresh separate proof after %s", async (kind) => {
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
          target("I'm excited about the Founding AI Engineer opening.", hiring),
          work,
        ]
      : kind === "actor change"
        ? [
            { ...work, text: work.text.slice(0, -1) + "," },
            target("which relates to enterprise device provisioning.", hp),
          ]
        : [
            work,
            {
              ...work,
              scope: kind === "target mixed sources" ? "target" : "candidate",
              text: "This experience relates to enterprise device provisioning.",
              refs: [...opportunity.refs, ...work.refs],
            },
          ];
    const body = work.text + " " + opening;
    provider
      .mockResolvedValueOnce(note(disputed.map((s) => s.text).join(" ")))
      .mockResolvedValueOnce(batchVerdict(disputed))
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(batchVerdict([work, opportunity]));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
    });
    expect(provider).toHaveBeenCalledTimes(4);
    const expected =
      kind === "first-person interest"
        ? "candidate_actor_in_target"
        : kind === "actor change"
          ? "inherited_actor_scope_conflict"
          : "mixed_candidate_target_refs";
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
      [body],
      expect.anything(),
    );
  });
  it.each(["unknown fact", "fabricated excerpt"])(
    "does not repair ambiguous wording with invalid proof (%s)",
    async (kind) => {
      const { input, provider, recheck } = fixture(hiring);
      const interest = target(
        "I'm excited about the Founding AI Engineer opening.",
        kind === "unknown fact" ? hiring : "not in the post",
        kind === "unknown fact" ? "evidence:foreign" : "target:opportunity",
      );
      const spans = [interest, contribution(0)];
      provider
        .mockResolvedValueOnce(note(spans.map((s) => s.text).join(" ")))
        .mockResolvedValueOnce(batchVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SOURCE",
      });
      expect(provider).toHaveBeenCalledTimes(2);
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
        : batchVerdict([mixed]),
    );
    await expect(runReviewedGeneration(input)).rejects.toMatchObject({
      code: "CLAIM_SOURCE",
    });
    expect(provider).toHaveBeenCalledTimes(4);
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each([0, 1])(
    "grounds the specific post with the same pool and no fixed ending (%i)",
    async (index) => {
      const opening = index ? hp : hiring;
      const { input, provider, recheck } = fixture(opening, index ? 300 : 200);
      const intro = target(opening, opening);
      const proof = contribution(index);
      const spans = index
        ? [proof, intro]
        : [{ scope: "neutral", text: "Hi Cal," }, intro, proof];
      const body = spans.map((s) => s.text).join(" ");
      expect(projects[0]!.content.length).toBeGreaterThan(200);
      provider
        .mockResolvedValueOnce(note(body))
        .mockResolvedValueOnce(batchVerdict(spans));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body, usedSources: [{ id: projects[index]!.id }] }],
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
        .mockResolvedValueOnce(batchVerdict([proof]));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body: proof.text }],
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
      { scope: "neutral", text: invite },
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
      .mockResolvedValueOnce(batchVerdict(weak))
      .mockResolvedValueOnce(note(repaired))
      .mockResolvedValueOnce(batchVerdict(strong));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body: repaired }],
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
      .mockResolvedValueOnce(batchVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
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
          : batchVerdict(spans),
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
      .mockResolvedValueOnce(batchVerdict(spans));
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
        .mockResolvedValueOnce(batchVerdict(spans));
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
        { scope: "neutral", text: "Hi Alex," },
        target(hiring, hiring),
        contribution(0),
      ];
      provider
        .mockResolvedValueOnce(note(spans.map((span) => span.text).join(" ")))
        .mockResolvedValueOnce(batchVerdict(spans));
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
      const { input, provider, recheck } = fixture(post);
      const spans = [target(claim, post), target(post, post), contribution(0)];
      const body = spans.map((span) => span.text).join(" ");
      provider.mockImplementation(async ({ tool }) =>
        tool.name === "return_reviewed_wording"
          ? note(body)
          : batchVerdict(spans),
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
        .mockResolvedValueOnce(batchVerdict(spans));
      await expect(runReviewedGeneration(input)).resolves.toMatchObject({
        drafts: [{ body }],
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
      .mockResolvedValueOnce(batchVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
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
        : batchVerdict(spans),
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
          : batchVerdict(spans),
      );
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_SUPPORT",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );
  it("accepts a bounded greeting to the selected recipient with an exclamation mark", async () => {
    const { input, provider } = fixture(hiring);
    const spans = [
      { scope: "neutral", text: "Hi Cal!" },
      target(hiring, hiring),
      contribution(0),
      { scope: "neutral", text: "Thanks!" },
    ];
    const body = spans.map((span) => span.text).join(" ");
    provider
      .mockResolvedValueOnce(note(body))
      .mockResolvedValueOnce(batchVerdict(spans));
    await expect(runReviewedGeneration(input)).resolves.toMatchObject({
      drafts: [{ body }],
    });
  });
  it.each(["Hi Alex,", "Hi Cal, we worked together."])(
    "does not exempt unfounded framing: %s",
    async (text) => {
      const { input, provider, recheck } = fixture(hiring);
      const spans = [
        { scope: "neutral", text },
        target(hiring, hiring),
        contribution(0),
      ];
      provider
        .mockResolvedValueOnce(note(spans.map((s) => s.text).join(" ")))
        .mockResolvedValueOnce(batchVerdict(spans));
      await expect(runReviewedGeneration(input)).rejects.toMatchObject({
        code: "CLAIM_COVERAGE",
      });
      expect(recheck).not.toHaveBeenCalled();
    },
  );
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
    it.each([
      ["an unfamiliar invitation", ["I would welcome a quick chat."]],
      [
        "an unfamiliar courtesy after the invitation",
        [invitation, "Thanks for taking a look!"],
      ],
    ] as const)(
      "repairs %s and verifies the exact replacement",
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
                ...closing.map((text) => ({ scope: "neutral", text })),
              ]),
            );
        }
        await expect(runReviewedGeneration(input)).resolves.toMatchObject({
          drafts: [{ body: contribution + " " + invitation }],
        });
        expect(provider).toHaveBeenCalledTimes(4);
        expect(recheck).toHaveBeenCalledTimes(1);
      },
    );
    it.each(["Hi Stranger,", "Subject: Experienced AI observability lead"])(
      "rejects unverified framing before judging %s",
      async (prefix) => {
        const { input, provider, recheck } = email();
        const body = [prefix, evidence, invitation].join("\n\n");
        provider.mockResolvedValueOnce(
          response("return_reviewed_wording", { items: [{ id: "q1", body }] }),
        );
        await expect(runReviewedGeneration(input)).rejects.toMatchObject({
          code: "CLAIM_COVERAGE",
        });
        expect(provider).toHaveBeenCalledTimes(1);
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
            { scope: "neutral", text: invitation },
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
          { scope: "neutral", text: invitation },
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
            { scope: "neutral", text: invitation },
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
