/**
 * Live generation progress. The server may answer a generation request with newline-delimited
 * JSON: one line per real step as it starts, then a last line that carries the real status,
 * headers and body. This reads those lines, reports each known step, and hands back an ordinary
 * Response so the rest of the request handling is unchanged.
 */
export const PROGRESS_CONTENT_TYPE = "application/x-ndjson";
/** Asks for progress lines; a server without the feature answers with plain JSON. */
export const PROGRESS_ACCEPT = `${PROGRESS_CONTENT_TYPE}, application/json`;

const STEPS = new Set([
  "recipient",
  "company",
  "write",
  "check",
  "rewrite",
  "shorten",
  "recheck",
  "confirm",
]);
const REASONS = new Set(["too_long", "unsupported", "closer_claim", "format"]);
const OUTCOMES = new Set(["used", "unavailable"]);
/** A reply this long with no line break is not a progress stream. */
const MAX_LINE_CHARS = 2_000_000;

/** Only known codes pass: an event is never shown as text. */
export function progressEvent(value) {
  if (!value || value.type !== "progress" || !STEPS.has(value.step))
    return undefined;
  return {
    step: value.step,
    ...(REASONS.has(value.reason) ? { reason: value.reason } : {}),
    ...(OUTCOMES.has(value.outcome) ? { outcome: value.outcome } : {}),
  };
}

const incomplete = () =>
  new Response(
    JSON.stringify({
      error: "The connection ended before the draft arrived. Please try again.",
      code: "GENERATION_INTERRUPTED",
    }),
    { status: 502, headers: { "Content-Type": "application/json" } },
  );

function finalResponse(value) {
  if (
    !value ||
    value.type !== "result" ||
    !Number.isInteger(value.status) ||
    value.status < 200 ||
    value.status > 599 ||
    typeof value.body !== "string"
  )
    return undefined;
  const headers = new Headers();
  for (const [name, text] of Object.entries(value.headers ?? {})) {
    try {
      if (typeof text === "string") headers.set(name, text);
    } catch {
      // A header the platform refuses is not needed to read the reply.
    }
  }
  // 204, 205 and 304 may not carry a body.
  const empty = [204, 205, 304].includes(value.status);
  return new Response(empty ? null : value.body, {
    status: value.status,
    headers,
  });
}

/** The reply to use: the given one, or the final result read from a progress stream. */
export async function readGenerationStream(response, onProgress) {
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes(PROGRESS_CONTENT_TYPE) || !response.body) return response;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = "";
  let result;
  const take = (line) => {
    if (!line.trim() || result) return;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    const event = progressEvent(value);
    if (event) {
      try {
        onProgress?.(event);
      } catch {
        // Showing progress must never fail the request.
      }
      return;
    }
    result = finalResponse(value);
  };
  for (;;) {
    const { done, value } = await reader.read();
    buffered += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    let end;
    while ((end = buffered.indexOf("\n")) >= 0) {
      take(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
    }
    if (done || result || buffered.length > MAX_LINE_CHARS) break;
  }
  if (!result) take(buffered);
  await reader.cancel().catch(() => {});
  return result ?? incomplete();
}
