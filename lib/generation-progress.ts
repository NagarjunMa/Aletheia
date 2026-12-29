/**
 * Live progress for one generation request. The server reports each real step as it starts, so
 * the extension can show what the wait is for. Events are content-free: a step code, and for a
 * rewrite one reason code. No name, address, claim or draft text is ever sent.
 *
 * The reply becomes newline-delimited JSON only once the first step is reported. A request that
 * ends before any step (sign-in, validation, limits) keeps its ordinary JSON reply and status.
 */
export const PROGRESS_STEPS = [
  "recipient",
  "company",
  "write",
  "check",
  "rewrite",
  "shorten",
  "recheck",
  "confirm",
] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];

export const REWRITE_REASONS = [
  "too_long",
  "unsupported",
  "closer_claim",
  "format",
] as const;
export type RewriteReason = (typeof REWRITE_REASONS)[number];

export type ProgressEvent = {
  step: ProgressStep;
  /** Why the draft is being written again. */
  reason?: RewriteReason;
  /** Whether the linked company page gave anything to cite. */
  outcome?: "used" | "unavailable";
};

const WORKFLOW_PHASE_STEPS: Record<string, ProgressStep> = {
  writer: "write",
  verifier: "check",
  repair: "rewrite",
  reverify: "recheck",
  // Application answers: one judge, and a second pass only for an answer over its word limit.
  judge: "check",
  shorten: "shorten",
  rejudge: "recheck",
};
/** The progress step for a workflow call, or undefined for a phase the user is not shown. */
export const workflowPhaseStep = (phase: string): ProgressStep | undefined =>
  WORKFLOW_PHASE_STEPS[phase];

const TOO_LONG = new Set(["over_limit", "too_long", "channel_limit"]);
const UNSUPPORTED = new Set([
  "claim_unsupported",
  "unsupported",
  "contradicted",
  "claim_reworded",
  "number_mismatch",
  "excluded_claim",
]);
const CLOSER_CLAIM = new Set([
  "irrelevant",
  "relevance_weak",
  "better_claims",
  "missing_claim",
  "weak_match",
]);

/** One plain reason for a rewrite, from the workflow's content-free reason codes. */
export function rewriteReason(codes: readonly string[]): RewriteReason {
  if (codes.some((code) => UNSUPPORTED.has(code))) return "unsupported";
  if (codes.some((code) => TOO_LONG.has(code))) return "too_long";
  if (codes.some((code) => CLOSER_CLAIM.has(code))) return "closer_claim";
  return "format";
}

export const PROGRESS_CONTENT_TYPE = "application/x-ndjson";

/** Server flag (default off) and a client that asked for progress lines. */
export function generationProgressRequested(request: Request) {
  return (
    process.env.GENERATION_PROGRESS_ENABLED === "true" &&
    (request.headers.get("accept") ?? "").includes(PROGRESS_CONTENT_TYPE)
  );
}

const line = (value: unknown) => `${JSON.stringify(value)}\n`;

/**
 * Collects progress events and turns the eventual reply into a stream when any were reported.
 * The last line carries the real status, headers and body, because the stream itself has
 * already answered 200.
 */
export function createGenerationProgress(headers: Record<string, string>) {
  const encoder = new TextEncoder();
  const pending: string[] = [];
  let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
  let closed = false;
  let last = "";
  let reported!: () => void;
  const firstEvent = new Promise<void>((resolve) => {
    reported = resolve;
  });
  const write = (text: string) => {
    if (closed) return;
    try {
      controller!.enqueue(encoder.encode(text));
    } catch {
      // The client went away; the request itself is cancelled through its own signal.
      closed = true;
    }
  };

  return {
    emit(event: ProgressEvent) {
      const text = line({ type: "progress", ...event });
      // A step reported twice in a row adds nothing.
      if (text === last) return;
      last = text;
      if (controller) write(text);
      else pending.push(text);
      reported();
    },

    async respond(result: Promise<Response>): Promise<Response> {
      const winner = await Promise.race([
        firstEvent.then(() => "progress" as const),
        result.then(
          () => "result" as const,
          () => "result" as const,
        ),
      ]);
      if (winner === "result" && !pending.length) return result;
      const finish = async () => {
        let final: string;
        try {
          const response = await result;
          const replyHeaders: Record<string, string> = {};
          response.headers.forEach((value, name) => {
            if (name !== "set-cookie") replyHeaders[name] = value;
          });
          final = line({
            type: "result",
            status: response.status,
            headers: replyHeaders,
            body: await response.text(),
          });
        } catch {
          final = line({
            type: "result",
            status: 500,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              error: "Generation failed. Please try again.",
              code: "GENERATION_FAILED",
            }),
          });
        }
        write(final);
        if (!closed) {
          closed = true;
          try {
            controller!.close();
          } catch {
            // Already closed by the client.
          }
        }
      };
      const stream = new ReadableStream<Uint8Array>({
        start(streamController) {
          controller = streamController;
          pending.splice(0).forEach(write);
          void finish();
        },
        cancel() {
          closed = true;
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          ...headers,
          "Content-Type": `${PROGRESS_CONTENT_TYPE}; charset=utf-8`,
          "Cache-Control": "no-store, no-transform",
          "X-Accel-Buffering": "no",
        },
      });
    },
  };
}
