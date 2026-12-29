import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isValidOperationId } from "../lib/logger-core.js";
import {
  createExtensionLogger,
  flushExtensionDiagnostics,
} from "../lib/logger.js";
import { safeRootCause, serializeGenerationError } from "./generation-core.js";
import { readGenerationStream } from "../lib/generation-stream.js";
import { getGenerationErrorPresentation } from "../popup/popup-core.js";
const source = readFileSync(
  new URL("./service-worker.js", import.meta.url),
  "utf8",
);
const fn = source.slice(
  source.indexOf("async function makeAPIRequest("),
  source.indexOf("\nasync function handleHealthCheck("),
);
describe("HTTP attempt diagnostics", () => {
  afterEach(async () => {
    await flushExtensionDiagnostics();
    await chrome.storage.session.clear();
    vi.restoreAllMocks();
  });

  it.each(["GROUNDING_PROFILE_INCOMPLETE", "INSUFFICIENT_GROUNDING"])(
    "retains %s slot guidance through worker serialization without warning console output",
    async (code) => {
      const warn = vi
        .spyOn(console, "warn")
        .mockImplementation(() => undefined);
      vi.spyOn(console, "log").mockImplementation(() => undefined);
      const fetch = vi.fn(async () => ({
        ok: false,
        status: 422,
        headers: new Headers(),
        json: async () => ({
          code,
          billing: "none",
          missingFields: ["confirmed_evidence"],
          evidenceGap: {
            reason: "missing_reviewed_facts",
            questionNumbers: [4],
          },
          applicationProfileUrl: "https://example.test/dashboard#evidence",
        }),
      }));
      const failure = await runInNewContext(
        `(${fn})("/api/extension/generate", {}, null, "123e4567-e89b-42d3-a456-426614174000")`,
        {
          CONFIG: {
            DEFAULT_API_URL: "https://example.test",
            MAX_RETRIES: 3,
            TIMEOUT: 30000,
          },
          Date,
          AbortController,
          setTimeout,
          clearTimeout,
          fetch,
          isValidOperationId,
          log: createExtensionLogger("service-worker"),
          getAletheiaRequestHeaders: (value: unknown) => value,
          readGenerationStream,
          safeRootCause,
          getSafeErrorCode: () => code,
        },
      ).catch((error: unknown) => error);
      const response = serializeGenerationError(failure);
      expect(response).toMatchObject({ code, status: 422, billing: "none" });
      const presentation = getGenerationErrorPresentation(
        response,
        Array.from({ length: 5 }, (_, i) => `Describe project ${i + 1}?`),
      );
      expect(presentation.evidenceGuidance).toContain(
        "Question 4 needs a matching reviewed fact",
      );
      expect(presentation.actionLabel).toBe("Review application evidence");
      expect(warn).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["WORK_BUDGET_REACHED", "SHORT_WINDOW_LIMIT_REACHED"])(
    "preserves retry guidance across HTTP, worker serialization and popup for %s",
    async (code) => {
      const resetTime = Date.now() + 600_000;
      const fetch = vi.fn(async () => ({
        ok: false,
        status: 429,
        headers: new Headers({ "Retry-After": "600" }),
        json: async () => ({
          code,
          message: "Generation limit reached.",
          resetTime,
        }),
      }));
      const error = await runInNewContext(
        `(${fn})("/api/extension/generate", {}, null, "operation", {maxAttempts: 1})`,
        {
          isValidOperationId,
          CONFIG: {
            DEFAULT_API_URL: "https://example.test",
            MAX_RETRIES: 3,
            TIMEOUT: 30000,
          },
          Date,
          log: { info: vi.fn(), warn: vi.fn() },
          AbortController,
          setTimeout,
          clearTimeout,
          getAletheiaRequestHeaders: (value: unknown) => value,
          readGenerationStream,
          safeRootCause,
          getSafeErrorCode: () => code,
          fetch,
        },
      ).catch((failure: unknown) => failure);
      const response = serializeGenerationError(error);
      expect(response).toMatchObject({
        status: 429,
        code,
        resetTime,
        retryAfterSeconds: 600,
      });
      expect(getGenerationErrorPresentation(response).message).toContain(
        "10 minutes",
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );
  it("reads a progress stream: reports each step, then handles the real reply as usual", async () => {
    const resetTime = Date.now() + 60_000;
    const encoder = new TextEncoder();
    const streamed = (lines: unknown[]) =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const value of lines)
              controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`));
            controller.close();
          },
        }),
        { headers: { "Content-Type": "application/x-ndjson" } },
      );
    const sandbox = (reply: Response) => ({
      isValidOperationId,
      CONFIG: {
        DEFAULT_API_URL: "https://example.test",
        MAX_RETRIES: 3,
        TIMEOUT: 30_000,
      },
      Date,
      Number,
      log: { info: vi.fn(), warn: vi.fn() },
      AbortController,
      setTimeout,
      clearTimeout,
      getAletheiaRequestHeaders: (value: unknown) => value,
      readGenerationStream,
      safeRootCause,
      getSafeErrorCode: () => "API_REQUEST_FAILED",
      fetch: async () => reply,
      seen: [] as string[],
    });
    const run = `(${fn})("/api/extension/generate", {}, null, "operation", {maxAttempts: 1, onProgress: (event) => seen.push(event.step)})`;
    const success = sandbox(
      streamed([
        { type: "progress", step: "write" },
        { type: "progress", step: "check" },
        {
          type: "result",
          status: 200,
          headers: {
            "x-ratelimit-limit": "30",
            "x-ratelimit-remaining": "27",
            "x-ratelimit-reset": String(resetTime),
          },
          body: JSON.stringify({ success: true, body: "Hi" }),
        },
      ]),
    );
    const result = await runInNewContext(run, success);
    expect(success.seen).toEqual(["write", "check"]);
    expect(result).toMatchObject({
      success: true,
      serverQuota: { limit: 30, remaining: 27, resetTime },
    });

    // The stream answered 200, but the real status and retry guidance are in its last line.
    const limited = sandbox(
      streamed([
        { type: "progress", step: "write" },
        {
          type: "result",
          status: 429,
          headers: { "retry-after": "600" },
          body: JSON.stringify({ error: "Limit", code: "WORK_BUDGET_REACHED" }),
        },
      ]),
    );
    const failure = await runInNewContext(run, limited).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({
      status: 429,
      code: "WORK_BUDGET_REACHED",
      retryAfterSeconds: 600,
    });
    expect(limited.seen).toEqual(["write"]);
  });

  it("returns only validated server quota headers to the popup", async () => {
    const resetTime = Date.now() + 60_000;
    const sandbox = {
      isValidOperationId,
      CONFIG: {
        DEFAULT_API_URL: "https://example.test",
        MAX_RETRIES: 3,
        TIMEOUT: 30_000,
      },
      Date,
      log: { info: vi.fn(), warn: vi.fn() },
      AbortController,
      setTimeout,
      clearTimeout,
      getAletheiaRequestHeaders: (value: unknown) => value,
      readGenerationStream,
      safeRootCause,
      getSafeErrorCode: () => "API_REQUEST_FAILED",
      fetch: async () => ({
        ok: true,
        status: 200,
        headers: {
          get: (name: string) =>
            new Map([
              ["X-RateLimit-Limit", "30"],
              ["X-RateLimit-Remaining", "27"],
              ["X-RateLimit-Reset", String(resetTime)],
            ]).get(name) ?? null,
        },
        json: async () => ({ success: true }),
      }),
    };
    const result = await runInNewContext(
      `(${fn})("/api/extension/generate", {}, null, "operation", {maxAttempts: 1})`,
      sandbox,
    );
    expect(result.serverQuota).toEqual({ limit: 30, remaining: 27, resetTime });
  });
  it.each([true, false])(
    "records each attempt with valid correlation only (%s)",
    async (validId) => {
      let time = 0,
        count = 0;
      const info = vi.fn(),
        warn = vi.fn();
      const sandbox = {
        isValidOperationId,
        CONFIG: {
          DEFAULT_API_URL: "https://example.test",
          MAX_RETRIES: 3,
          TIMEOUT: 30000,
        },
        Date: { now: () => time },
        log: { info, warn },
        AbortController,
        setTimeout: (cb: () => void, ms: number) => {
          if (ms !== 30000) {
            time += ms;
            cb();
          }
          return 1;
        },
        clearTimeout: vi.fn(),
        getAletheiaRequestHeaders: (v: unknown) => v,
        readGenerationStream,
        safeRootCause,
        getSafeErrorCode: () => "API_REQUEST_FAILED",
        fetch: async () => {
          time += 10;
          count++;
          return {
            ok: count > 1,
            status: count > 1 ? 200 : 500,
            headers: {
              get: () =>
                validId
                  ? "11111111-1111-4111-8111-111111111111"
                  : "PRIVATE_HEADER",
            },
            json: async () => {
              time += 5;
              return count > 1 ? { success: true } : { error: "PRIVATE" };
            },
          };
        },
      };
      const result = await runInNewContext(
        `(${fn})("/api/extension/generate", {}, null, "22222222-2222-4222-8222-222222222222")`,
        sandbox,
      );
      expect(result.success).toBe(true);
      const completed = [...warn.mock.calls, ...info.mock.calls].filter(
        (c) => c[0] === "api.request.complete",
      );
      expect(completed.map((c) => c[1])).toEqual([
        expect.objectContaining({
          attempt: 1,
          durationMs: 15,
          outcome: "failure",
          requestId: validId ? result.requestId : undefined,
        }),
        expect.objectContaining({
          attempt: 2,
          durationMs: 15,
          outcome: "success",
          requestId: validId ? result.requestId : undefined,
        }),
      ]);
      expect(JSON.stringify(completed)).not.toContain("PRIVATE");
    },
  );
});

it("does not automatically repeat a chargeable batch after an ambiguous transport failure", async () => {
  const fetch = vi.fn().mockRejectedValue(new Error("Network disconnected"));
  const clearTimeout = vi.fn();
  const sandbox = {
    CONFIG: {
      DEFAULT_API_URL: "https://example.test",
      MAX_RETRIES: 3,
      TIMEOUT: 30000,
    },
    Date,
    log: { info: vi.fn(), warn: vi.fn() },
    AbortController,
    setTimeout: (callback: () => void, ms: number) => {
      if (ms < 30000) callback();
      return 1;
    },
    clearTimeout,
    getAletheiaRequestHeaders: (value: unknown) => value,
    readGenerationStream,
    safeRootCause,
    getSafeErrorCode: () => "API_REQUEST_FAILED",
    fetch,
    isValidOperationId,
  };
  await expect(
    runInNewContext(
      `(${fn})("/api/extension/generate", {}, null, "operation", {maxAttempts: 1, timeoutMs: 120000})`,
      sandbox,
    ),
  ).rejects.toThrow("Network disconnected");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(clearTimeout).toHaveBeenCalledWith(1);
});

it("does not retry with a previous account's token after an account switch", async () => {
  let activeAccount = "user-a";
  const fetch = vi.fn().mockImplementation(async () => {
    activeAccount = "user-b";
    return {
      ok: false,
      status: 503,
      statusText: "Unavailable",
      headers: { get: () => null },
      json: async () => ({ error: "Unavailable" }),
    };
  });
  const sandbox = {
    CONFIG: {
      DEFAULT_API_URL: "https://example.test",
      MAX_RETRIES: 3,
      TIMEOUT: 30000,
    },
    Date,
    log: { info: vi.fn(), warn: vi.fn() },
    AbortController,
    setTimeout: (callback: () => void, ms: number) => {
      if (ms !== 30000) callback();
      return 1;
    },
    clearTimeout: vi.fn(),
    getAletheiaRequestHeaders: (value: unknown) => value,
    readGenerationStream,
    safeRootCause,
    getSafeErrorCode: () => "API_REQUEST_FAILED",
    fetch,
    isValidOperationId,
    assertActiveAccount: () => {
      if (activeAccount !== "user-a") {
        const error = new Error("The connected account changed");
        (error as Error & { code: string }).code = "AUTH_ACCOUNT_CHANGED";
        throw error;
      }
    },
  };
  await expect(
    runInNewContext(
      `(${fn})("/api/extension/generate", {headers: {Authorization: "Bearer token-a"}}, null, "operation", {assertBeforeAttempt: assertActiveAccount})`,
      sandbox,
    ),
  ).rejects.toThrow(/account changed/);
  expect(fetch).toHaveBeenCalledTimes(1);
});
