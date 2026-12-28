import { type NextRequest } from "next/server";
import { createRequestLogger, type SafeLogger } from "@/lib/logger";
import {
  requestTraceLines,
  requestTraceSummary,
  runWithRequestTrace,
} from "@/lib/request-trace";

/** A fixed code naming what stopped a failed request. Never user text. */
export const CAUSE_HEADER = "X-Aletheia-Cause";

/**
 * Records one safe request start event and exactly one terminal outcome while
 * leaving the handler's response contract untouched. Every log line written
 * while the handler runs joins one timeline, emitted at the end as
 * `request.trace`: the ordered steps and, for a failure, the first event that
 * stopped it. A failed response also carries that cause as a header.
 */
export async function withRequestLifecycle<TResponse extends Response>(
  module: string,
  request: NextRequest,
  handler: (_log: SafeLogger) => Promise<TResponse>,
): Promise<TResponse> {
  return runWithRequestTrace(async () => {
    const log = createRequestLogger(module, request);
    const startedAt = Date.now();
    log.info({ event: "request.start", outcome: "started" }, "Request started");
    /** The timeline is diagnostic: it must never change or fail a response. */
    const emitTrace = (status: number) => {
      try {
        for (const line of requestTraceLines(status))
          log.info(line, "Request trace");
      } catch {
        // Nothing to do: the request's own outcome is already recorded.
      }
    };

    try {
      const response = await handler(log);
      log.info(
        {
          event: "request.complete",
          outcome: response.ok ? "success" : "failure",
          status: response.status,
          durationMs: Date.now() - startedAt,
        },
        "Request completed",
      );
      if (response.status >= 400) {
        const cause = requestTraceSummary()?.rootCause;
        try {
          if (cause && /^[\x20-\x7e]+$/u.test(cause))
            response.headers.set(CAUSE_HEADER, cause);
        } catch {
          // An immutable response keeps its contract; the cause is still in the log.
        }
      }
      emitTrace(response.status);
      return response;
    } catch (error) {
      log.error(
        {
          event: "request.complete",
          outcome: "failure",
          status: 500,
          errorCode: "UNHANDLED_REQUEST_ERROR",
          durationMs: Date.now() - startedAt,
        },
        "Request failed unexpectedly",
      );
      emitTrace(500);
      throw error;
    }
  });
}
