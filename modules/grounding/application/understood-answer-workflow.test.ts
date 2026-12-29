import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MESSAGE_FORM_CHECK,
  SUPERLATIVE_CHECK,
  WITHHELD_ANSWER,
  WITHHELD_CHECK,
  type UnderstoodInput,
} from "./understood-answer";
import {
  coded,
  runUnderstoodAnswers,
  understoodAnswersApply,
  type UnderstoodCall,
} from "./understood-answer-workflow";
import { AtomicClaimValidationError } from "./validate-atomic-claims";
import { ReviewedContinuationDenied } from "./workflow-caller";

// All data is invented. No test reaches a provider.
const SOURCE =
  "Title: Ledger checks\nWhat I did: I wrote SQL checks that compare nightly ledger loads with bank files in a three-month pilot for 4 finance analysts. I built the alerting that told the analysts when a load failed.";
const understood: UnderstoodInput = {
  sources: [
    {
      key: "evidence:e1",
      kind: "evidence",
      title: "Ledger checks",
      text: SOURCE,
      claims: [],
    },
  ],
  personal: { motivation: "I want to work close to customers." },
  excludedClaims: [],
};
const questions = [
  { id: "q1", question: "Describe a system you built." },
  { id: "q2", question: "Why this company?" },
];
const GOOD1 =
  "I wrote SQL checks that compare nightly ledger loads with bank files. This ran in a three-month pilot for 4 finance analysts. I also built the alerting that told the analysts when a load failed.";
const INVENTED = "The pilot later became the company's main product.";
const GOOD2 =
  "I want to work close to customers, and this role puts engineers next to the finance teams they build for. My ledger checks were built for analysts I worked beside every day during the pilot.";

const usage = { input_tokens: 10, output_tokens: 5 };
const text = (value: string, stop = "end_turn") => ({
  content: [{ type: "text", text: value }],
  stop_reason: stop,
  usage,
});
const answers = (bodies: Record<string, string>, checks = "") =>
  text(
    Object.entries(bodies)
      .map(([id, body]) => `<answer id="${id}">${body}</answer>`)
      .join("\n") + checks,
  );
const review = (
  items: Record<string, { answersQuestion?: boolean; unsupported?: unknown[] }>,
) => ({
  content: [
    {
      type: "tool_use",
      name: "return_answer_review",
      input: {
        answers: Object.entries(items).map(([id, item]) => ({
          id,
          answersQuestion: item.answersQuestion ?? true,
          unsupported: item.unsupported ?? [],
        })),
      },
    },
  ],
  stop_reason: "tool_use",
  usage,
});
const passAll = review({ q1: {}, q2: {} });

function run(
  replies: unknown[],
  options: {
    budgetMs?: number;
    admit?: () => Promise<unknown>;
    maximum?: number;
    assertFraming?: (_body: string) => void;
    readsAsMessage?: (_body: string) => string | undefined | boolean;
    observeStep?: (_phase: string) => void;
    recheck?: () => Promise<void>;
  } = {},
) {
  const calls: UnderstoodCall[] = [];
  const info = vi.fn();
  const provider = vi.fn(async (call: UnderstoodCall) => {
    calls.push(call);
    const reply = replies[calls.length - 1];
    if (reply instanceof Error) throw reply;
    if (!reply) throw new Error("unexpected call");
    return reply as never;
  });
  const result = runUnderstoodAnswers({
    deadline: performance.now() + (options.budgetMs ?? 60_000),
    logger: { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    admit: (options.admit ?? (async () => ({ allowed: true }))) as never,
    questions,
    jobDescription: "Northwind builds agents for finance teams.",
    understood,
    words: { minimum: 1, maximum: options.maximum ?? 200 },
    writerTokens: 4_000,
    today: "2026-12-24",
    provider,
    ...(options.assertFraming ? { assertFraming: options.assertFraming } : {}),
    ...(options.readsAsMessage
      ? { readsAsMessage: options.readsAsMessage }
      : {}),
    ...(options.observeStep ? { observeStep: options.observeStep } : {}),
    ...(options.recheck ? { recheck: options.recheck } : {}),
  });
  return { result, calls, info };
}
const decisions = (info: ReturnType<typeof vi.fn>) =>
  info.mock.calls
    .map(([fields]) => fields)
    .filter((fields) => fields?.event === "understood.answer.decision");

afterEach(() => vi.unstubAllEnvs());

describe("understoodAnswersApply", () => {
  const base = {
    hasSources: true,
    answerChecks: true,
    questions: ["Why us?"],
    words: { minimum: 1, maximum: 200 },
  };
  const enable = () => {
    vi.stubEnv("UNDERSTOOD_ANSWERS_ENABLED", "true");
    vi.stubEnv("REVIEWED_DRAFTS_ENABLED", "true");
  };

  it("is off by default and needs reviewed drafts", () => {
    expect(understoodAnswersApply(base)).toBe(false);
    vi.stubEnv("UNDERSTOOD_ANSWERS_ENABLED", "true");
    vi.stubEnv("REVIEWED_DRAFTS_ENABLED", "false");
    expect(understoodAnswersApply(base)).toBe(false);
    enable();
    expect(understoodAnswersApply(base)).toBe(true);
  });

  it("needs sources, an extension that shows checks, and room to answer", () => {
    enable();
    expect(understoodAnswersApply({ ...base, hasSources: false })).toBe(false);
    expect(understoodAnswersApply({ ...base, answerChecks: false })).toBe(
      false,
    );
    expect(
      understoodAnswersApply({
        ...base,
        questions: ["Answer in at most 10 words: why us?"],
      }),
    ).toBe(false);
  });
});

describe("runUnderstoodAnswers", () => {
  it("writes once, judges once and releases supported answers", async () => {
    const { result, calls, info } = run([
      answers({ q1: GOOD1, q2: GOOD2 }),
      passAll,
    ]);
    const { drafts, message } = await result;
    expect(drafts).toEqual([
      { id: "q1", body: GOOD1, checks: [], withheld: false, removed: 0 },
      { id: "q2", body: GOOD2, checks: [], withheld: false, removed: 0 },
    ]);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      model: "claude-sonnet-5-6",
      maxTokens: 4_000,
    });
    expect(calls[0]!.tool).toBeUndefined();
    expect(calls[0]!.content).toContain("Today's date: 2026-12-24");
    expect(calls[0]!.content).toContain("q1 (at most 200 words)");
    expect(calls[1]!.tool?.name).toBe("return_answer_review");
    expect(calls[1]!.content).toContain(GOOD1);
    expect(message.usage).toEqual({ input_tokens: 20, output_tokens: 10 });
    expect(
      decisions(info).map(({ result: r, itemIndex }) => [itemIndex, r]),
    ).toEqual([
      [1, "release"],
      [2, "release"],
    ]);
  });

  it("removes one invented sentence and still releases every answer", async () => {
    const { result, info } = run([
      answers(
        { q1: `${GOOD1} ${INVENTED}`, q2: GOOD2 },
        '<check id="q2">Confirm you can relocate.</check>',
      ),
      review({
        q1: {
          unsupported: [
            {
              sentence: INVENTED,
              kind: "invented",
              reason: "No source says this.",
            },
          ],
        },
        q2: {},
      }),
    ]);
    const { drafts } = await result;
    expect(drafts[0]).toMatchObject({
      body: GOOD1,
      withheld: false,
      removed: 1,
    });
    expect(drafts[0]!.checks[0]).toMatch(/^A sentence was removed/u);
    expect(drafts[1]).toMatchObject({
      body: GOOD2,
      checks: ["Confirm you can relocate."],
    });
    expect(decisions(info)[0]).toMatchObject({
      result: "release_with_checks",
      removedCount: 1,
      checkCount: 1,
      reasonCodes: ["invented_removed"],
    });
    expect(JSON.stringify(info.mock.calls)).not.toContain("ledger");
  });

  it("withholds one answer and releases the other", async () => {
    const { result, info } = run([
      answers({ q1: GOOD1, q2: GOOD2 }),
      review({ q1: {}, q2: { answersQuestion: false } }),
    ]);
    const { drafts } = await result;
    expect(drafts[0]).toMatchObject({ body: GOOD1, withheld: false });
    expect(drafts[1]).toEqual({
      id: "q2",
      body: WITHHELD_ANSWER,
      checks: [WITHHELD_CHECK],
      withheld: true,
      removed: 0,
    });
    expect(decisions(info)[1]).toMatchObject({
      result: "withheld",
      reasonCodes: ["off_question"],
    });
  });

  it.each([
    ["omits a question", answers({ q1: GOOD1 })],
    [
      "is cut off",
      text(
        `<answer id="q1">${GOOD1}</answer><answer id="q2">${GOOD2}</answer>`,
        "max_tokens",
      ),
    ],
    ["has no answers", text("I cannot help with that.")],
  ])("releases nothing when the writer's reply %s", async (_name, reply) => {
    const { result, calls } = run([reply, passAll]);
    await expect(result).rejects.toBeInstanceOf(AtomicClaimValidationError);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["makes no tool call", text("Everything is supported.")],
    ["skips an answer", review({ q1: {} })],
    ["is cut off", { ...passAll, stop_reason: "max_tokens" }],
    ["fails", new Error("provider down")],
  ])("releases nothing when the judge %s", async (_name, reply) => {
    const { result, calls } = run([answers({ q1: GOOD1, q2: GOOD2 }), reply]);
    await expect(result).rejects.toBeInstanceOf(Error);
    expect(calls).toHaveLength(2);
  });

  it("stops when a later call is not admitted", async () => {
    const { result, calls } = run(
      [answers({ q1: GOOD1, q2: GOOD2 }), passAll],
      {
        admit: async () => ({ allowed: false, unavailable: true }),
      },
    );
    await expect(result).rejects.toBeInstanceOf(ReviewedContinuationDenied);
    expect(calls).toHaveLength(1);
  });

  const LONG = `${GOOD1} I built the alerting that told the analysts when a load failed.`;
  it("shortens an answer over its limit and judges the shorter text again", async () => {
    const { result, calls } = run(
      [
        answers({ q1: LONG, q2: GOOD2 }),
        passAll,
        answers({ q1: GOOD1 }),
        review({ q1: {} }),
      ],
      { maximum: 36 },
    );
    const { drafts } = await result;
    expect(calls).toHaveLength(4);
    expect(calls[2]!.content).toContain("at most 36 words");
    expect(calls[2]!.content).not.toContain(GOOD2);
    expect(calls[3]!.tool?.name).toBe("return_answer_review");
    expect(calls[3]!.content).toContain(GOOD1);
    expect(drafts[0]).toMatchObject({ body: GOOD1, withheld: false });
    expect(drafts[1]).toMatchObject({ body: GOOD2, withheld: false });
  });

  it.each([
    [
      "the shorter text is still too long",
      [answers({ q1: LONG }), review({ q1: {} })],
      4,
    ],
    [
      "the shorter text is not supported",
      [answers({ q1: GOOD1 }), review({ q1: { answersQuestion: false } })],
      4,
    ],
    ["the shorten reply is malformed", [text("Sorry.")], 3],
    ["the second judge fails", [answers({ q1: GOOD1 }), new Error("down")], 4],
  ])("withholds only the long answer when %s", async (_name, later, count) => {
    const { result, calls } = run(
      [answers({ q1: LONG, q2: GOOD2 }), passAll, ...later],
      { maximum: 36 },
    );
    const { drafts } = await result;
    expect(calls).toHaveLength(count);
    expect(drafts[0]).toMatchObject({ body: WITHHELD_ANSWER, withheld: true });
    expect(drafts[1]).toMatchObject({ body: GOOD2, withheld: false });
  });

  it("withholds a long answer without another call when little time is left", async () => {
    const { result, calls } = run([answers({ q1: LONG, q2: GOOD2 }), passAll], {
      maximum: 36,
      budgetMs: 15_000,
    });
    const { drafts } = await result;
    expect(calls).toHaveLength(2);
    expect(drafts[0]).toMatchObject({ withheld: true });
    expect(drafts[1]).toMatchObject({ withheld: false });
  });

  it("never makes more than four calls", async () => {
    const { result, calls } = run(
      [
        answers({ q1: LONG, q2: GOOD2 }),
        passAll,
        answers({ q1: LONG }),
        review({ q1: {} }),
        passAll,
      ],
      { maximum: 36 },
    );
    await result;
    expect(calls.length).toBeLessThanOrEqual(4);
  });

  it("withholds an answer that fails the framing check", async () => {
    const { result } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      assertFraming: (body) => {
        if (body === GOOD2) throw new Error("framing");
      },
    });
    const { drafts } = await result;
    expect(drafts.map(({ withheld }) => withheld)).toEqual([false, true]);
  });

  it("names a superlative, not a greeting, when that is what the answer has", async () => {
    const { result } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      readsAsMessage: (body) =>
        body === GOOD2 ? "candidate_superlative" : undefined,
    });
    const { drafts } = await result;
    expect(drafts[1]!.checks[0]).toBe(SUPERLATIVE_CHECK);
    expect(drafts[1]!.checks).not.toContain(MESSAGE_FORM_CHECK);
  });

  it("keeps an answer that reads like a message and tells the user to check it", async () => {
    const { result, info } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      readsAsMessage: (body) => body === GOOD2,
    });
    const { drafts } = await result;
    expect(drafts.map(({ withheld }) => withheld)).toEqual([false, false]);
    expect(drafts[1]!.body).toBe(GOOD2);
    expect(drafts[1]!.checks[0]).toBe(MESSAGE_FORM_CHECK);
    expect(drafts[0]!.checks).not.toContain(MESSAGE_FORM_CHECK);
    expect(
      info.mock.calls.some(([fields]) =>
        (fields as { reasonCodes?: string[] }).reasonCodes?.includes(
          "message_form",
        ),
      ),
    ).toBe(true);
  });

  it("records which letter-form pattern and which safety rule fired, by name", async () => {
    const formed = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      readsAsMessage: (body) => (body === GOOD2 ? "greeting_start" : undefined),
    });
    await formed.result;
    expect(
      decisions(formed.info).flatMap(({ reasonCodes }) => reasonCodes),
    ).toContain("message_form:greeting_start");

    const unsafe = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      assertFraming: (body) => {
        if (body === GOOD2)
          throw Object.assign(new Error("unsafe"), {
            detail: "sanitizer:profanity",
          });
      },
    });
    await unsafe.result;
    const codes = decisions(unsafe.info).flatMap(
      ({ reasonCodes }) => reasonCodes,
    );
    expect(codes).toContain("unsafe_output:sanitizer:profanity");
    // The old shared code no longer hides a safety rejection behind "framing".
    expect(codes).not.toContain("framing");
  });

  it("never lets draft text into a reason code", () => {
    expect(coded("unsafe_output", "sanitizer:profanity")).toBe(
      "unsafe_output:sanitizer:profanity",
    );
    expect(coded("unsafe_output", "I led the Atlas migration.")).toBe(
      "unsafe_output",
    );
    expect(coded("unsafe_output", "Has Capitals")).toBe("unsafe_output");
    expect(coded("unsafe_output", undefined)).toBe("unsafe_output");
    expect(coded("unsafe_output", { text: "x" })).toBe("unsafe_output");
  });

  it("still withholds an answer that fails a safety check, message or not", async () => {
    const { result } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      assertFraming: (body) => {
        if (body === GOOD2) throw new Error("unsafe");
      },
      readsAsMessage: () => true,
    });
    const { drafts } = await result;
    expect(drafts.map(({ withheld }) => withheld)).toEqual([false, true]);
  });

  it("reports each model call as it starts", async () => {
    const steps: string[] = [];
    const { result } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      observeStep: (phase) => steps.push(phase),
    });
    await result;
    expect(steps).toEqual(["writer", "judge"]);
  });

  it("releases nothing when the user's information changed during the request", async () => {
    const { result } = run([answers({ q1: GOOD1, q2: GOOD2 }), passAll], {
      recheck: async () => {
        throw new AtomicClaimValidationError("CLAIM_SUPPORT");
      },
    });
    await expect(result).rejects.toBeInstanceOf(AtomicClaimValidationError);
  });
});
