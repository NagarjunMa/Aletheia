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
