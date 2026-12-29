import { AsyncLocalStorage } from "node:async_hooks";
import { LOG_CODE_PATTERN, NOT_A_CODE } from "@/lib/logging-core";

/**
 * A per-request timeline built from the log lines themselves. Every structured log written
 * while a request is handled, from any module, is added here in order, so nothing has to be
 * wired by hand and no stage can be left out. At the end the request emits one summary
 * (`request.trace`) with the ordered steps and the first event that stopped it.
 *
 * Only fixed codes are kept: the fields below are names, counts and enums that our own code
 * writes. The trace is taken after the logger's redaction, and a field that is not on this
 * list is never copied, so no draft, question, profile or prompt text can enter it.
 */
const CODE_FIELDS = [
  "errorCode",
  "validationCode",
  "validationDetail",
  "rule",
  "reason",
  "failed",
] as const;
const CODE_LIST_FIELDS = ["reasonCodes", "patterns", "rules"] as const;
const MAX_ENTRIES = 300;
/** A warning, an error or a stopping event is kept past the cap, up to this many more. */
const MAX_EXTRA_ENTRIES = 100;
/**
 * A code is a fixed name. Anything else is dropped here, so user text cannot reach the
 * timeline, the cause header or the stored record even if a caller logs it by mistake.
 */
const CODE = LOG_CODE_PATTERN;
const MAX_STEPS = 100;
const STEPS_PER_LINE = 20;

export type TraceEntry = {
  /** Milliseconds since the request started. */
  at: number;
  level: string;
  module?: string;
  event?: string;
  stage?: string;
  phase?: string;
  outcome?: string;
  result?: string;
  status?: number;
  durationMs?: number;
  codes: string[];
};

type TraceStore = {
  started: number;
  requestId?: string;
  operationId?: string;
  entries: TraceEntry[];
  dropped: number;
};

const storage = new AsyncLocalStorage<TraceStore>();

/** Runs a request handler with its own timeline. */
export function runWithRequestTrace<T>(run: () => T): T {
  return storage.run(
    { started: performance.now(), entries: [], dropped: 0 },
    run,
  );
}

const text = (value: unknown) =>
  typeof value === "string" && value ? value : undefined;
const code = (value: unknown) =>
  typeof value === "string" && value !== NOT_A_CODE && CODE.test(value)
    ? value
    : undefined;

/**
 * Called by the logger for every line. Returns the request's ids so a line written by a
 * module-level logger still carries them. `fields` are already redacted.
 */
export function recordTraceEvent(
  level: string,
  bindings: Record<string, unknown>,
  fields: Record<string, unknown>,
): { requestId?: string; operationId?: string } {
  const store = storage.getStore();
  if (!store) return {};
  const requestId = text(bindings.requestId);
  const operationId = text(bindings.operationId);
  if (requestId && !store.requestId) store.requestId = requestId;
  if (operationId && !store.operationId) store.operationId = operationId;
  const event = code(fields.event) ?? code(bindings.event);
  // The summary itself, and the start half of a start/complete pair, add nothing.
  if (event === "request.trace" || event === "stage.start") return ids(store);
  const codes = [
    ...CODE_FIELDS.flatMap((key) => code(fields[key]) ?? []),
    ...CODE_LIST_FIELDS.flatMap((key) =>
      Array.isArray(fields[key])
        ? (fields[key] as unknown[]).flatMap((item) => code(item) ?? [])
        : [],
    ),
  ];
  const entry: TraceEntry = {
    at: Math.round(performance.now() - store.started),
    level,
    codes: [...new Set(codes)],
  };
  const moduleName = code(bindings.module);
  if (moduleName) entry.module = moduleName;
  if (event && event !== "request.context") entry.event = event;
  for (const key of ["stage", "phase", "outcome", "result"] as const) {
    const value = code(fields[key]);
    if (value) entry[key] = value;
  }
  for (const key of ["status", "durationMs"] as const)
    if (typeof fields[key] === "number") entry[key] = fields[key];
  // The timing summary names the reviewed check that rejected a draft.
  const failedCheck = code(
    (fields.reviewedChecks as { failed?: unknown } | undefined)?.failed,
  );
  if (failedCheck) entry.codes.push(`check:${failedCheck}`);
  // A long request keeps its first events and, past the cap, only the ones that explain a
  // failure, so the last stopping event is never the one that is lost.
  const important = level === "warn" || level === "error" || stops(entry);
  if (
    store.entries.length >= MAX_ENTRIES &&
    !(important && store.entries.length < MAX_ENTRIES + MAX_EXTRA_ENTRIES)
  ) {
    store.dropped++;
    return ids(store);
  }
  store.entries.push(entry);
  return ids(store);
}

const ids = ({ requestId, operationId }: TraceStore) => ({
  ...(requestId ? { requestId } : {}),
  ...(operationId ? { operationId } : {}),
});

const STOPPING_RESULTS = new Set(["reject", "refuse", "refused", "withheld"]);
/** A decision that work went on after an earlier refusal: what came before did not stop it. */
const RECOVERY_RESULTS = new Set(["rewrite", "reverify", "release"]);
/** Summaries that restate a failure; they are never its cause. */
const SUMMARY_EVENTS = new Set([
  "generation.timing",
  "generation.quality",
  "request.complete",
]);

/** An event that stopped work: a refusal, a rejection or a failed stage. */
function stops(entry: TraceEntry) {
  if (!entry.event || SUMMARY_EVENTS.has(entry.event)) return false;
  return (
    (entry.result !== undefined && STOPPING_RESULTS.has(entry.result)) ||
    /(?:\.rejected|\.failed)$/u.test(entry.event) ||
    (entry.event === "stage.complete" && entry.outcome === "failure") ||
    entry.level === "error"
  );
}

/** Something that changed the request without stopping it. */
function contributes(entry: TraceEntry) {
  if (!entry.event || SUMMARY_EVENTS.has(entry.event) || stops(entry))
    return false;
  return (
    entry.event === "meaning_rule.fired" ||
    entry.result === "rewrite" ||
    entry.outcome === "failure" ||
    entry.level === "warn" ||
    entry.codes.some((code) =>
      /(?:removed|dropped|stripped|flagged|unlabelled)/u.test(code),
    )
  );
}

const name = ({ event, stage, phase }: TraceEntry) =>
  `${event ?? "log"}${stage ? `[${stage}]` : ""}${phase ? `(${phase})` : ""}`;

/** "event[stage]:code+code", the form used for a root cause. */
export const causeOf = (entry: TraceEntry) =>
  `${name(entry)}:${entry.codes.join("+") || entry.result || entry.outcome || entry.level}`.slice(
    0,
    160,
  );

const stepOf = (entry: TraceEntry) =>
  [
    `+${entry.at}ms`,
    name(entry),
    entry.result ?? entry.outcome ?? entry.level,
    entry.durationMs === undefined ? "" : `${entry.durationMs}ms`,
    entry.codes.join(","),
  ]
    .filter(Boolean)
    .join(" ")
    .slice(0, 160);

export type TraceSummary = {
  requestId?: string;
  operationId?: string;
  /**
   * The event that stopped the request: the first stopping event after the last recovery (a
   * rewrite or a release), so a refusal the request recovered from is never named. Undefined
   * when nothing stopped it.
   */
  rootCause?: string;
  /** Every stopping event in order: the root cause, then what followed from it. */
  failures: string[];
  /** Events that changed the request without stopping it (a rewrite, evidence left out). */
  contributing: string[];
  steps: string[];
  stepCount: number;
  droppedSteps: number;
};

/** The timeline of the current request so far, or undefined outside a request. */
export function requestTraceSummary(): TraceSummary | undefined {
  const store = storage.getStore();
  if (!store) return undefined;
  const failures = store.entries.filter(stops).map(causeOf);
  const steps = store.entries.map(stepOf);
  const recovered = store.entries
    .map(({ result }) => result !== undefined && RECOVERY_RESULTS.has(result))
    .lastIndexOf(true);
  const stopped = store.entries.slice(recovered + 1).find(stops);
  // With no stopping event, the request's own summary still names a code, so a failed
  // request always has a stated cause instead of a guessed one.
  const summary = store.entries
    .filter(
      ({ event, codes }) =>
        event !== undefined && SUMMARY_EVENTS.has(event) && codes.length > 0,
    )
    .at(-1);
  const rootCause = stopped
    ? causeOf(stopped)
    : summary
      ? causeOf(summary)
      : undefined;
  return {
    ...ids(store),
    ...(rootCause ? { rootCause } : {}),
    failures: [...new Set(failures)].slice(0, 10),
    contributing: [
      ...new Set(store.entries.filter(contributes).map(causeOf)),
    ].slice(0, 20),
    steps: steps.slice(0, MAX_STEPS),
    stepCount: steps.length,
    droppedSteps: store.dropped + Math.max(0, steps.length - MAX_STEPS),
  };
}

/** The summary split into log lines the redaction boundary accepts (20 list items each). */
export function requestTraceLines(status: number) {
  const summary = requestTraceSummary();
  if (!summary) return [];
  const parts = Math.max(1, Math.ceil(summary.steps.length / STEPS_PER_LINE));
  return Array.from({ length: parts }, (_unused, index) => ({
    event: "request.trace",
    status,
    part: index + 1,
    parts,
    // A success has no root cause, whatever was refused and then recovered along the way.
    ...(index === 0
      ? {
          ...(status >= 400 && summary.rootCause
            ? { rootCause: summary.rootCause }
            : {}),
          failures: summary.failures,
          contributing: summary.contributing,
          stepCount: summary.stepCount,
          droppedSteps: summary.droppedSteps,
        }
      : {}),
    steps: summary.steps.slice(
      index * STEPS_PER_LINE,
      (index + 1) * STEPS_PER_LINE,
    ),
  }));
}
