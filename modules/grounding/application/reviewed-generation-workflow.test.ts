import Anthropic from "@anthropic-ai/sdk";
import { expect, it, vi } from "vitest";
import { createLogger } from "@/lib/logger";
import { runReviewedGeneration } from "./reviewed-generation-workflow";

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
    opportunity: "Acme is hiring a Platform Engineer.",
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
