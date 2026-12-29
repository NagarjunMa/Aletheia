import { describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

// The suite replaces the logger with a silent stub; this file tests the real one.
vi.unmock("@/lib/logger");
import { createLogger } from "./logger";
import { CAUSE_HEADER, withRequestLifecycle } from "./request-lifecycle";
import {
  requestTraceLines,
  requestTraceSummary,
  runWithRequestTrace,
} from "./request-trace";

const request = (headers: Record<string, string> = {}) =>
  new Request("https://app.test/api/extension/generate", {
    method: "POST",
    headers,
  }) as unknown as NextRequest;
const tick = () => new Promise((resolve) => setTimeout(resolve, 2));

describe("request trace", () => {
  it("is absent outside a request", () => {
    expect(requestTraceSummary()).toBeUndefined();
    expect(requestTraceLines(500)).toEqual([]);
  });

  it("collects every module's lines in order and names the first event that stopped the request", async () => {
    const summary = await runWithRequestTrace(async () => {
      const route = createLogger("generate-route");
      const sanitizer = createLogger("sanitizer");
      route.info({ event: "stage.start", stage: "yc.grounding_load" });
      route.info({
        event: "stage.complete",
        stage: "yc.grounding_load",
        outcome: "success",
        durationMs: 12,
      });
      route.info({
        event: "reviewed.workflow.step",
        phase: "writer",
        durationMs: 6700,
      });
      await tick();
      createLogger("reviewed-draft").warn({
        event: "reviewed_evidence.filtered",
        droppedFacts: 1,
        rules: ["sanitizer:event_handler"],
      });
      sanitizer.warn({
        event: "grounded_output.rejected",
        errorCode: "OUTPUT_UNSAFE",
        rule: "profanity",
      });
      route.info({
        event: "understood.answer.decision",
        result: "withheld",
        reasonCodes: ["invented_removed", "unsafe_output:sanitizer:profanity"],
      });
      route.info({
        event: "generation.timing",
        outcome: "failure",
        status: 422,
        errorCode: "INSUFFICIENT_GROUNDING",
      });
      return requestTraceSummary()!;
    });
    expect(summary.rootCause).toBe(
      "grounded_output.rejected:OUTPUT_UNSAFE+profanity",
    );
    expect(summary.failures).toEqual([
      "grounded_output.rejected:OUTPUT_UNSAFE+profanity",
      "understood.answer.decision:invented_removed+unsafe_output:sanitizer:profanity",
    ]);
    expect(summary.contributing).toEqual([
      "reviewed_evidence.filtered:sanitizer:event_handler",
    ]);
    // The start half of a pair is left out; the rest keeps its order.
    expect(summary.steps.map((step) => step.replace(/^\+\d+ms /u, ""))).toEqual(
      [
        "stage.complete[yc.grounding_load] success 12ms",
        "reviewed.workflow.step(writer) info 6700ms",
        "reviewed_evidence.filtered warn sanitizer:event_handler",
        "grounded_output.rejected warn OUTPUT_UNSAFE,profanity",
        "understood.answer.decision withheld invented_removed,unsafe_output:sanitizer:profanity",
        "generation.timing failure INSUFFICIENT_GROUNDING",
      ],
    );
  });

  it("falls back to the request's own summary code, so a failure always states a cause", async () => {
    const summary = await runWithRequestTrace(async () => {
      createLogger("generate-route").info({
        event: "generation.timing",
        outcome: "failure",
        status: 502,
        errorCode: "OUTPUT_VALIDATION_FAILED",
        reviewedChecks: { failed: "span_text", lastPassed: "item_ids" },
      });
      return requestTraceSummary()!;
    });
    expect(summary.failures).toEqual([]);
    expect(summary.rootCause).toBe(
      "generation.timing:OUTPUT_VALIDATION_FAILED+check:span_text",
    );
  });

  it("writes causes in the one form the extension accepts", async () => {
    // The same pattern as safeRootCause in the extension's generation-core.js.
    const accepted =
      /^[a-z][a-z0-9_.]*(?:\[[a-z0-9_.]+\])?(?:\([a-z_]+\))?:[A-Za-z0-9_.:+-]{1,120}$/u;
    const summary = await runWithRequestTrace(async () => {
      const log = createLogger("generate-route");
      log.info({
        event: "stage.complete",
        stage: "yc.grounding_load",
        outcome: "failure",
        errorCode: "CANDIDATE_CONTEXT_UNAVAILABLE",
      });
      log.info({
        event: "understood.answer.decision",
        phase: "judge",
        result: "withheld",
        reasonCodes: ["invented_removed", "unsafe_output:sanitizer:profanity"],
      });
      log.error({ event: "provider.failed" });
      return requestTraceSummary()!;
    });
    expect(summary.failures).toHaveLength(3);
    for (const cause of summary.failures) expect(cause).toMatch(accepted);
  });

  it("copies only fixed code fields, never other text", async () => {
    const summary = await runWithRequestTrace(async () => {
      createLogger("generate-route").info({
        event: "cited.note.decision",
        result: "reject",
        reasonCodes: ["claim_unsupported"],
        // None of these is a code field, so none reaches the timeline.
        note: "Hi Cal, I led the Atlas migration.",
        detail: "a private sentence",
        text: "another private sentence",
      });
      return requestTraceSummary()!;
    });
    const serialised = JSON.stringify(summary);
    expect(serialised).toContain("claim_unsupported");
    expect(serialised).not.toContain("Atlas");
    expect(serialised).not.toContain("private sentence");
  });

  it("never names a refusal the request recovered from as the root cause", async () => {
    const summary = await runWithRequestTrace(async () => {
      createLogger("sanitizer").warn({
        event: "grounded_output.rejected",
        errorCode: "OUTPUT_UNSAFE",
        rule: "profanity",
      });
      const log = createLogger("generate-route");
      log.info({ event: "cited.note.decision", result: "rewrite" });
      log.info({ event: "cited.note.decision", result: "release" });
      log.info({
        event: "stage.complete",
        stage: "repository.rate_limit",
        outcome: "failure",
        errorCode: "RATE_LIMIT_UNAVAILABLE",
      });
      return requestTraceSummary()!;
    });
    expect(summary.rootCause).toBe(
      "stage.complete[repository.rate_limit]:RATE_LIMIT_UNAVAILABLE",
    );
    // The earlier refusal is still in the history.
    expect(summary.failures).toEqual([
      "grounded_output.rejected:OUTPUT_UNSAFE+profanity",
      "stage.complete[repository.rate_limit]:RATE_LIMIT_UNAVAILABLE",
    ]);
  });

  it("names the refusal of the rewrite, not of the first draft, when both were refused", async () => {
    const summary = await runWithRequestTrace(async () => {
      const refuse = (rule: string) =>
        createLogger("sanitizer").warn({
          event: "grounded_output.rejected",
          errorCode: "OUTPUT_UNSAFE",
          rule,
        });
      const log = createLogger("generate-route");
      refuse("profanity");
      log.info({ event: "cited.note.decision", result: "rewrite" });
      refuse("email_address");
      log.info({ event: "cited.note.decision", result: "reject" });
      return requestTraceSummary()!;
    });
    expect(summary.rootCause).toBe(
      "grounded_output.rejected:OUTPUT_UNSAFE+email_address",
    );
  });

  it("drops any value that is not a plain code, so user text cannot become a cause", async () => {
    const summary = await runWithRequestTrace(async () => {
      createLogger("generate-route").error({
        event: "draft.failed",
        reason: "I led the migration at Northwind <b>hi</b> jane@example.com",
        rule: "x".repeat(81),
        reasonCodes: ["too_long", "Dear Sam, I would love to talk"],
        stage: "a stage with spaces",
      });
      return requestTraceSummary()!;
    });
    expect(summary.rootCause).toBe("draft.failed:too_long");
    expect(JSON.stringify(summary)).not.toMatch(/Northwind|jane|Dear Sam|xxx/u);
  });

  it("keeps a stopping event that arrives after the cap", async () => {
    const summary = await runWithRequestTrace(async () => {
      const log = createLogger("generate-route");
      for (let index = 0; index < 400; index++)
        log.info({ event: "step.done", outcome: "success" });
      log.info({
        event: "cited.note.decision",
        result: "reject",
        reasonCodes: ["missing_claim"],
      });
      return requestTraceSummary()!;
    });
    expect(summary.rootCause).toBe("cited.note.decision:missing_claim");
    expect(summary.droppedSteps).toBeGreaterThanOrEqual(100);
  });

  it("lists every meaning rule that matched, enforced or only flagged, as contributing", async () => {
    const summary = await runWithRequestTrace(async () => {
      const log = createLogger("meaning-rules");
      for (const reason of ["enforced", "flagged"])
        log.info({
          event: "meaning_rule.fired",
          stage: "cited_answer",
          rule: "number",
          reason,
        });
      return requestTraceSummary()!;
    });
    expect(summary.failures).toEqual([]);
    expect(summary.contributing).toEqual([
      "meaning_rule.fired[cited_answer]:number+enforced",
      "meaning_rule.fired[cited_answer]:number+flagged",
    ]);
  });

  it("gives a successful request no root cause even when a draft was refused and rewritten", async () => {
    const lines = await runWithRequestTrace(async () => {
      const log = createLogger("generate-route");
      log.info({
        event: "cited.note.decision",
        result: "rewrite",
        reasonCodes: ["over_limit"],
      });
      log.info({ event: "cited.note.decision", result: "release" });
      return requestTraceLines(200);
    });
    expect(lines[0]).not.toHaveProperty("rootCause");
    expect(lines[0]!.contributing).toEqual(["cited.note.decision:over_limit"]);
  });

  it("splits a long timeline into lines of at most 20 steps and bounds its size", async () => {
    const lines = await runWithRequestTrace(async () => {
      const log = createLogger("generate-route");
      for (let index = 0; index < 400; index++)
        log.info({
          event: "stage.complete",
          stage: `s${index}`,
          outcome: "success",
        });
      return requestTraceLines(200);
    });
    expect(lines).toHaveLength(5);
    expect(lines.every(({ steps }) => steps.length <= 20)).toBe(true);
    expect(lines[0]).toMatchObject({ part: 1, parts: 5, stepCount: 300 });
    expect(lines[0]!.droppedSteps).toBe(300);
  });

  it("keeps two concurrent requests apart", async () => {
    const one = runWithRequestTrace(async () => {
      createLogger("a").info({ event: "one.started" });
      await tick();
      return requestTraceSummary()!.steps.join("|");
    });
    const two = runWithRequestTrace(async () => {
      createLogger("b").info({ event: "two.started" });
      return requestTraceSummary()!.steps.join("|");
    });
    expect(await one).toContain("one.started");
    expect(await one).not.toContain("two.started");
    expect(await two).not.toContain("one.started");
  });
});

describe("withRequestLifecycle", () => {
  it("returns the root cause of a failed request as a header", async () => {
    const response = await withRequestLifecycle(
      "generate-route",
      request(),
      async (log) => {
        createLogger("sanitizer").warn({
          event: "grounded_output.rejected",
          errorCode: "OUTPUT_UNSAFE",
          rule: "profanity",
        });
        log.info({
          event: "cited.note.decision",
          result: "reject",
          reasonCodes: ["unsafe_output:sanitizer:profanity"],
        });
        return Response.json({ success: false }, { status: 422 });
      },
    );
    expect(response.status).toBe(422);
    expect(response.headers.get(CAUSE_HEADER)).toBe(
      "grounded_output.rejected:OUTPUT_UNSAFE+profanity",
    );
  });

  it("adds no cause to a successful response and never changes it", async () => {
    const original = Response.json({ success: true });
    const response = await withRequestLifecycle(
      "generate-route",
      request(),
      async () => original,
    );
    expect(response).toBe(original);
    expect(response.headers.get(CAUSE_HEADER)).toBeNull();
  });

  it("still rethrows an unhandled error", async () => {
    await expect(
      withRequestLifecycle("generate-route", request(), async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
  });

  it("leaves a failed response alone when its headers cannot be changed", async () => {
    const frozen = Response.json({ success: false }, { status: 500 });
    vi.spyOn(frozen.headers, "set").mockImplementation(() => {
      throw new TypeError("immutable");
    });
    const response = await withRequestLifecycle(
      "generate-route",
      request(),
      async (log) => {
        log.error({ event: "provider.failed", errorCode: "MODEL_TIMEOUT" });
        return frozen;
      },
    );
    expect(response).toBe(frozen);
  });
});
