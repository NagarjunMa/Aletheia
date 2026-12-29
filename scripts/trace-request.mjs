#!/usr/bin/env node
/**
 * Prints the timeline of a request from its `request.trace` log lines: every step in order,
 * what stopped it, and what changed it along the way. Reads Vercel's JSON logs.
 *
 *   node scripts/trace-request.mjs --env preview                 # the latest failed request
 *   node scripts/trace-request.mjs --env preview --all           # every request in the window
 *   node scripts/trace-request.mjs --env preview --id <request or operation id, or its start>
 *   vercel logs -e preview -n 5000 --json --records-only | node scripts/trace-request.mjs --stdin
 *   node scripts/trace-request.mjs --file saved-logs.jsonl
 *
 * The lines hold fixed codes only, never user text. Vercel's Hobby plan keeps about the last
 * 30 minutes of logs, so run this soon after the request.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const option = (name) => {
  const at = args.indexOf(`--${name}`);
  return at < 0 ? undefined : args[at + 1];
};
const flag = (name) => args.includes(`--${name}`);

function rawLogs() {
  if (flag("stdin")) return readFileSync(0, "utf8");
  const file = option("file");
  if (file) return readFileSync(file, "utf8");
  const environment = option("env") ?? "preview";
  if (!["preview", "production"].includes(environment))
    throw new Error("--env must be preview or production");
  return execFileSync(
    "npx",
    [
      "vercel",
      "logs",
      "-e",
      environment,
      "-n",
      "5000",
      "--json",
      "--records-only",
    ],
    {
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
}

/** Each Vercel record wraps one or more of the app's own JSON lines in `message`. */
export function appLines(raw) {
  const lines = [];
  for (const record of raw.split("\n")) {
    if (!record.trim()) continue;
    let outer;
    try {
      outer = JSON.parse(record);
    } catch {
      continue;
    }
    if (!outer || typeof outer !== "object") continue;
    const inner = typeof outer.message === "string" ? outer.message : record;
    for (const part of inner.split("\n")) {
      if (!part.trim().startsWith("{")) continue;
      try {
        lines.push(JSON.parse(part));
      } catch {
        // Not one of the app's lines.
      }
    }
    if (outer.event) lines.push(outer);
  }
  return lines;
}

/** One entry per request, with its parts joined in order. */
export function collectTraces(lines) {
  const traces = new Map();
  for (const line of lines) {
    if (!line || line.event !== "request.trace" || !line.requestId) continue;
    // A malformed line must not stop the tool: lists are lists or they are ignored.
    for (const key of ["failures", "contributing", "steps"])
      if (line[key] !== undefined && !Array.isArray(line[key])) delete line[key];
    const trace = traces.get(line.requestId) ?? {
      requestId: line.requestId,
      operationId: line.operationId,
      path: line.path,
      time: line.time,
      parts: new Map(),
    };
    if (line.part === 1 || trace.status === undefined) {
      trace.status = line.status;
      trace.rootCause = line.rootCause ?? trace.rootCause;
      trace.failures = line.failures ?? trace.failures ?? [];
      trace.contributing = line.contributing ?? trace.contributing ?? [];
      trace.droppedSteps = line.droppedSteps ?? trace.droppedSteps ?? 0;
    }
    trace.parts.set(line.part ?? 1, line.steps ?? []);
    traces.set(line.requestId, trace);
  }
  return [...traces.values()]
    .map(({ parts, ...trace }) => ({
      ...trace,
      steps: [...parts.keys()]
        .sort((a, b) => a - b)
        .flatMap((part) => parts.get(part)),
    }))
    .sort((a, b) => String(a.time).localeCompare(String(b.time)));
}

export function formatTrace(trace) {
  const out = [
    `${trace.time ?? ""}  ${trace.path ?? ""}  status ${trace.status}`,
    `request   ${trace.requestId}${trace.operationId ? `\noperation ${trace.operationId}` : ""}`,
    trace.status >= 400
      ? `ROOT CAUSE  ${trace.rootCause ?? "none recorded: no stopping event was logged"}`
      : "completed",
  ];
  if (trace.failures?.length > 1)
    out.push("then:", ...trace.failures.slice(1).map((cause) => `  ${cause}`));
  if (trace.contributing?.length)
    out.push(
      "along the way:",
      ...trace.contributing.map((cause) => `  ${cause}`),
    );
  out.push("steps:", ...trace.steps.map((step) => `  ${step}`));
  if (trace.droppedSteps)
    out.push(`  (${trace.droppedSteps} more steps not kept)`);
  return out.join("\n");
}

function main() {
  const traces = collectTraces(appLines(rawLogs()));
  const id = option("id")?.toLowerCase();
  const chosen = id
    ? traces.filter(
        ({ requestId, operationId }) =>
          String(requestId).startsWith(id) ||
          String(operationId ?? "").startsWith(id),
      )
    : flag("all")
      ? traces
      : traces.filter(({ status }) => status >= 400).slice(-1);
  if (!chosen.length) {
    console.log(
      traces.length
        ? `No matching request. ${traces.length} request(s) in the window; ${traces.filter(({ status }) => status >= 400).length} failed. Use --all to list them.`
        : "No request.trace lines found. Logs are kept for about 30 minutes; the deployment may also predate request tracing.",
    );
    return;
  }
  console.log(chosen.map(formatTrace).join("\n\n"));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
