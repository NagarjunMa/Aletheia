import { after, type NextRequest } from "next/server";
import { createRequestLogger, type SafeLogger } from "@/lib/logger";
import {
  requestTraceLines,
  requestTraceSummary,
  runWithRequestTrace,
} from "@/lib/request-trace";
import { ruleRecordsEnabled, saveRuleRecord } from "@/lib/rule-records";

/** A fixed code naming what stopped a failed request. Never user text. */
export const CAUSE_HEADER = "X-Aletheia-Cause";
/** The only route whose rule codes are stored: note, email and answer generation. */
const RECORDED_MODULE = "generate-route";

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
        // Vercel keeps logs for minutes; the generation route also keeps its codes in a table.
        const summary = requestTraceSummary();
        if (module === RECORDED_MODULE && summary && ruleRecordsEnabled())
          try {
            after(() => saveRuleRecord(summary, status));
          } catch {
            // Outside a request scope there is nothing to defer to.
            void saveRuleRecord(summary, status);
          }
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
