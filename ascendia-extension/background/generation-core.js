import { readLinkedinGuidance } from "../lib/linkedin-guidance.js";
import { readApplicationEvidenceGap } from "../lib/application-evidence-gap.js";

// Pure helpers for the generation message boundary. Keeping these functions
// free of chrome.* access makes strict payload and error propagation testable.

export function buildGenerationRequestData(payload, acceptedExamples) {
  if (payload.category === "yc_application") {
    return payload;
  }

  return {
    ...payload,
    acceptedExamples,
  };
}

const ROOT_CAUSE =
  /^[a-z][a-z0-9_.]*(?:\[[A-Za-z0-9_.:-]+\])?(?:\([A-Za-z0-9_.:-]+\))?:[A-Za-z0-9_.:+-]{1,160}$/u;

/**
 * The server's name for what stopped a request: fixed rule and event names only, such as
 * "understood.answer.decision:unsafe_output:sanitizer:profanity". Anything else is dropped.
 */
export function safeRootCause(value) {
  // The server's form is "event[stage](phase):code+code". Any other header value is refused.
  return typeof value === "string" &&
    value.length <= 160 &&
    ROOT_CAUSE.test(value)
    ? value
    : undefined;
}

export function serializeGenerationError(error) {
  const details = error?.apiResponse || {};
  const code = error?.code || details.code;
  const evidenceGap = readApplicationEvidenceGap({
    status: error?.status,
    code,
    evidenceGap: details.evidenceGap,
  });
  const linkedinGuidance = readLinkedinGuidance({
    status: error?.status,
    code,
    linkedinGuidance: details.linkedinGuidance,
  });
  const now = Date.now();
  const resetTime =
    error?.status === 429 &&
    Number.isSafeInteger(details.resetTime) &&
    details.resetTime > now &&
    details.resetTime <= now + 86_400_000
      ? details.resetTime
      : undefined;
  const retryAfterSeconds =
    Number.isSafeInteger(error?.retryAfterSeconds) &&
    error.retryAfterSeconds > 0 &&
    error.retryAfterSeconds <= 86_400
      ? error.retryAfterSeconds
      : resetTime
        ? Math.ceil((resetTime - now) / 1000)
        : undefined;
  return {
    success: false,
    ...(resetTime ? { resetTime } : {}),
    ...(error?.status === 429 && retryAfterSeconds
      ? { retryAfterSeconds }
      : {}),
    ...(["none", "refunded", "refund_pending"].includes(details.billing)
      ? { billing: details.billing }
      : {}),
    ...(typeof details.refundReference === "string" &&
    /^[0-9a-f-]{36}$/i.test(details.refundReference)
      ? { refundReference: details.refundReference }
      : {}),
    ...(details.quotaRestoration === "pending_review"
      ? { quotaRestoration: "pending_review" }
      : {}),
    error: details.error || error?.message || "Generation failed",
    message: details.message || error?.message || "Generation failed",
    ...(error?.status ? { status: error.status } : {}),
    ...(code ? { code } : {}),
    ...(evidenceGap ? { evidenceGap } : {}),
    ...(linkedinGuidance ? { linkedinGuidance } : {}),
    ...(error?.requestId ? { requestId: error.requestId } : {}),
    ...(safeRootCause(error?.rootCause)
      ? { rootCause: safeRootCause(error.rootCause) }
      : {}),
    ...(error?.authCause || details.cause
      ? { cause: error?.authCause || details.cause }
      : {}),
    ...(Array.isArray(details.missingFields)
      ? { missingFields: details.missingFields }
      : {}),
    ...(Array.isArray(details.recommendedFields)
      ? { recommendedFields: details.recommendedFields }
      : {}),
    ...(details.applicationProfileUrl
      ? { applicationProfileUrl: details.applicationProfileUrl }
      : {}),
    ...(error?.updateUrl || details.chromeWebStoreUrl
      ? { updateUrl: error?.updateUrl || details.chromeWebStoreUrl }
      : {}),
  };
}

export const EVIDENCE_ENDPOINT = "/api/extension/evidence";
const storyId = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function generationEndpoint(payload) {
  return payload.selectedEvidenceIds?.length
    ? EVIDENCE_ENDPOINT
    : "/api/extension/generate";
}

export function parseEvidenceChoices(evidence) {
  if (!Array.isArray(evidence) || evidence.length > 50) return null;
  const ids = new Set();
  const stories = [];
  for (const story of evidence) {
    if (
      !story ||
      typeof story.id !== "string" ||
      !storyId.test(story.id) ||
      ids.has(story.id.toLowerCase()) ||
      typeof story.title !== "string" ||
      !story.title.trim() ||
      story.title.length > 160 ||
      typeof story.kind !== "string" ||
      !/^[a-z_]{1,40}$/.test(story.kind)
    )
      return null;
    const id = story.id.toLowerCase();
    ids.add(id);
    stories.push({ id, title: story.title, kind: story.kind });
  }
  return stories;
}
