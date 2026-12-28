import Anthropic from "@anthropic-ai/sdk";
import type { ObserveReviewedCheck } from "@/lib/generation-timing";
import type { SafeLogger } from "@/lib/logger";
import { recordMeasurement } from "@/lib/provider-attempt-timing";
import type { AttemptAdmissionResult } from "@/modules/outreach/domain/extension-generate.types";
import { outputWorkUnits } from "@/modules/outreach/domain/generation-admission";
import { AtomicClaimValidationError } from "./validate-atomic-claims";

/** One draft may use at most this many model calls, including its repair. */
const MAX_WORKFLOW_CALLS = 4;

export class ReviewedContinuationDenied extends Error {
  readonly admission: Extract<AttemptAdmissionResult, { allowed: false }>;
  constructor(admission: Extract<AttemptAdmissionResult, { allowed: false }>) {
    super("Reviewed generation continuation denied");
    this.admission = admission;
  }
}

/**
 * The paid-call boundary of a reviewed workflow: the call ceiling, admission for every call
 * after the first, the request deadline and cancellation, and content-free usage records.
 */
export function createWorkflowCaller<Phase extends string>(input: {
  deadline: number;
  requestSignal?: AbortSignal;
  logger: SafeLogger;
  observeCheck?: ObserveReviewedCheck;
  /** Told the phase of each model call just before it starts, for live progress. */
  observeStep?: (_phase: string) => void;
  /** Told the content-free reason codes when a draft is sent back for its one rewrite. */
  observeRewrite?: (_reasonCodes: readonly string[]) => void;
  admit: (
    _step: number,
    _workUnits: number,
    _signal: AbortSignal,
  ) => Promise<AttemptAdmissionResult>;
}) {
  const started = performance.now();
  const usage = { input_tokens: 0, output_tokens: 0 };
  let step = 0;
  let phase: Phase | undefined;
  let firstMessage: Anthropic.Messages.Message | undefined;
  function remaining() {
    if (input.requestSignal?.aborted) throw new Anthropic.APIUserAbortError();
    const timeout = Math.floor(input.deadline - performance.now());
    if (timeout < 1) throw new Anthropic.APIConnectionTimeoutError();
    return timeout;
  }
  const deadlineSignal = AbortSignal.timeout(remaining());
  const signal = input.requestSignal
    ? AbortSignal.any([input.requestSignal, deadlineSignal])
    : deadlineSignal;

  async function withinBudget<T>(
    budget: AbortSignal,
    perform: () => Promise<T>,
  ) {
    const failure = () =>
      input.requestSignal?.aborted
        ? new Anthropic.APIUserAbortError()
        : new Anthropic.APIConnectionTimeoutError();
    if (budget.aborted) throw failure();
    let abort!: () => void;
    const deadline = new Promise<never>((_resolve, reject) => {
      abort = () => reject(failure());
      budget.addEventListener("abort", abort, { once: true });
    });
    try {
      return await Promise.race([deadline, perform()]);
    } finally {
      budget.removeEventListener("abort", abort);
    }
  }

  async function call(
    nextPhase: Phase,
    maxTokens: number,
    perform: (_options: {
      timeout: number;
      signal: AbortSignal;
      logger: SafeLogger;
    }) => Promise<Anthropic.Messages.Message>,
    /** An earlier deadline for an optional call, leaving time for what follows it. */
    until = input.deadline,
  ) {
    const left = () => {
      const time = Math.min(remaining(), Math.floor(until - performance.now()));
      if (time < 1) throw new Anthropic.APIConnectionTimeoutError();
      return time;
    };
    const budget = AbortSignal.any([signal, AbortSignal.timeout(left())]);
    if (step >= MAX_WORKFLOW_CALLS)
      throw new AtomicClaimValidationError("CLAIM_SUPPORT");
    step++;
    if (step > 1) {
      const admission = await withinBudget(budget, () =>
        input.admit(step, outputWorkUnits(maxTokens), budget),
      );
      left();
      if (!admission.allowed) throw new ReviewedContinuationDenied(admission);
    }
    const timeout = Math.min(45_000, left());
    const callSignal = AbortSignal.any([budget, AbortSignal.timeout(timeout)]);
    input.observeCheck?.("provider_response");
    phase = nextPhase;
    input.observeStep?.(nextPhase);
    const callStarted = performance.now();
    const message = await withinBudget(callSignal, () =>
      perform({ timeout, signal: callSignal, logger: input.logger }),
    );
    remaining();
    if (callSignal.aborted) throw new Anthropic.APIConnectionTimeoutError();
    recordMeasurement(input.logger, {
      event: "reviewed.workflow.step",
      phase,
      ordinal: step,
      durationMs: Math.round(performance.now() - callStarted),
      inputUnits: message.usage.input_tokens,
      outputUnits: message.usage.output_tokens,
    });
    firstMessage ??= message;
    usage.input_tokens += message.usage.input_tokens;
    usage.output_tokens += message.usage.output_tokens;
    return message;
  }

  return {
    signal,
    remaining,
    withinBudget,
    call,
    position: () => ({ ordinal: step, phase }),
    /** The first reply with the usage of every call, and the elapsed time. */
    result: () => ({
      message: { ...firstMessage!, usage },
      processingTime: Math.round(performance.now() - started),
    }),
  };
}
