import { readLinkedinGuidance } from "../lib/linkedin-guidance.js";
import {
  readOutreachGrounding,
  readLegacyOutreachDraft,
  sanitizeOutreachGrounding,
} from "../lib/outreach-grounding.js";
import { readApplicationEvidenceGap } from "../lib/application-evidence-gap.js";
import { normalizeConnectionNoteLimit } from "../lib/linkedin-connection-limit.js";

// Popup Core — Pure functions extracted from popup.js for testability.
// No DOM access, no chrome.* calls — just data transformations.

export const YC_APPLICATION_CATEGORY = "yc_application";
export const DEFAULT_YC_APPLICATION_QUESTION =
  "Why are you a strong candidate for this role?";
export const YC_APPLICATION_JOB_DESCRIPTION_MAX_CHARS = 20000;
export const YC_APPLICATION_QUESTION_MIN_CHARS = 10;
export const YC_APPLICATION_QUESTION_MAX_CHARS = 1000;
export const YC_APPLICATION_MAX_WORDS = 200;

/** Personal reminder only. Never use this result to gate an API request. */
export function isPersonalUsageReminderReached(dailyUsage, settings) {
  const today = new Date().toISOString().split("T")[0];
  const todayUsage = dailyUsage[today] || 0;
  const configured = Number(settings?.maxDailyUsage);
  const reminderThreshold =
    Number.isInteger(configured) && configured > 0 ? configured : 30;
  return todayUsage >= reminderThreshold;
}

function countWords(text) {
  const normalized = String(text || "").trim();
  return normalized ? normalized.split(/\s+/u).length : 0;
}

const GROUNDING_LABELS = {
  verified_evidence: "Based on reviewed evidence",
  profile_grounded: "Based on your profile",
  resume_fallback: "Based on your résumé",
  target_only: "No candidate evidence used",
};

export function getGroundingStatusPresentation(output) {
  const grounding = readOutreachGrounding(output);
  if (!grounding) return null;
  return {
    label: GROUNDING_LABELS[grounding.groundingLevel],
    showProfileLink: grounding.groundingLevel !== "verified_evidence",
  };
}

/**
 * Parse a generation response, extracting JSON for cold_email/inmail.
 */
export function parseGenerationResponse(output, expectedQuestions) {
  const processed = { ...sanitizeOutreachGrounding(output) };
  if (
    expectedQuestions &&
    (output.category !== YC_APPLICATION_CATEGORY ||
      (expectedQuestions.length > 1 && !Array.isArray(output.answers)))
  ) {
    throw new Error(
      "The returned answers do not match the submitted questions.",
    );
  }
  if (
    output.category === YC_APPLICATION_CATEGORY &&
    output.answers !== undefined
  ) {
    if (
      !Array.isArray(output.answers) ||
      output.answers.length < 1 ||
      output.answers.length > 5
    )
      throw new Error("Invalid application answers");
    const answers = [...output.answers].sort((a, b) =>
      String(a.questionId).localeCompare(String(b.questionId)),
    );
    const restored = answers.every((answer) => answer.question === undefined);
    if (
      expectedQuestions &&
      (answers.length !== expectedQuestions.length ||
        answers.some(
          (answer, index) => answer.question !== expectedQuestions[index],
        ))
    ) {
      throw new Error(
        "The returned answers do not match the submitted questions.",
      );
    }
    for (const [index, answer] of answers.entries()) {
      if (
        answer.questionId !== `q${index + 1}` ||
        typeof answer.body !== "string" ||
        answer.body.length > 3000 ||
        countWords(answer.body) < 1 ||
        countWords(answer.body) > YC_APPLICATION_MAX_WORDS ||
        answer.word_count !== countWords(answer.body) ||
        answer.character_count !== answer.body.length ||
        (!restored &&
          (typeof answer.question !== "string" ||
            answer.question.length < 10 ||
            answer.question.length > 1000))
      ) {
        throw new Error("Invalid application answer contract");
      }
    }
    processed.answers = answers;
    processed.body = restored
      ? answers.map((answer) => answer.body).join("\n\n")
      : formatApplicationAnswers(answers);
    return processed;
  }

  Object.assign(processed, readLegacyOutreachDraft(output));

  return processed;
}

/**
 * Calculate character or word-count info for a given category.
 * Returns { count, displayText, isOverLimit, isNearLimit }.
 */
export function calculateCharCount(text, category, connectionNoteLimit) {
  const count =
    category === YC_APPLICATION_CATEGORY ? countWords(text) : text.length;
  let isOverLimit = false;
  let isNearLimit = false;
  let displayText;

  switch (category) {
    case "linkedin_connection": {
      const limit = normalizeConnectionNoteLimit(connectionNoteLimit);
      isOverLimit = count > limit;
      isNearLimit = !isOverLimit && count > limit * 0.9;
      displayText = `${count}/${limit}`;
      break;
    }
    case "linkedin_inmail":
      isOverLimit = count > 1800;
      displayText = `${count} chars`;
      break;
    case "cold_email":
      isOverLimit = count > 1500;
      displayText = `${count} chars`;
      break;
    case YC_APPLICATION_CATEGORY:
      isOverLimit = count > YC_APPLICATION_MAX_WORDS;
      displayText = `${count} words · up to ${YC_APPLICATION_MAX_WORDS}`;
      break;
    default:
      displayText = `${count} chars`;
  }

  return { count, displayText, isOverLimit, isNearLimit };
}

/**
 * Build generate request payload.
 */
export function buildGeneratePayload(
  profile,
  _resume,
  contextValue,
  category,
  intent,
  acceptedExamples,
  emailMode = "initial_outreach",
  questionValue = "",
  selectedEvidenceIds = [],
  connectionNoteLimit,
) {
  const selection = selectedEvidenceIds.length ? { selectedEvidenceIds } : {};
  if (category === YC_APPLICATION_CATEGORY) {
    return {
      category: YC_APPLICATION_CATEGORY,
      jd: normalizeApplicationInput(contextValue),
      questions: parseApplicationQuestions(questionValue),
      ...selection,
    };
  }

  const isFollowUp = emailMode === "follow_up";
  const firstName =
    category === "linkedin_connection" && typeof profile.name === "string"
      ? // Profiles cached before the reader dropped the unread count keep it.
        profile.name
          .trim()
          .replace(/^\(\d+\+?\)\s*/u, "")
          .split(/\s+/u)[0]
      : "";
  return {
    ...(firstName && firstName.length <= 40
      ? { recipientFirstName: firstName }
      : {}),
    profileMarkdown: profile.profileMarkdown,
    jd: isFollowUp ? "" : contextValue || "",
    conversationContext: isFollowUp ? contextValue || "" : "",
    category,
    intent,
    emailMode,
    acceptedExamples: acceptedExamples || [],
    ...(category === "linkedin_connection"
      ? {
          connectionNoteLimit:
            normalizeConnectionNoteLimit(connectionNoteLimit),
        }
      : {}),
    ...selection,
  };
}

/** The server charges this for each application answer; a test keeps the two equal. */
export const APPLICATION_ANSWER_CREDITS = 2;

/** The price shown on the application buttons, before the user is charged. */
export function applicationCreditsLabel(questionCount) {
  if (!Number.isInteger(questionCount) || questionCount < 1)
    return `${APPLICATION_ANSWER_CREDITS} credits per question`;
  return `${questionCount * APPLICATION_ANSWER_CREDITS} credits`;
}

/**
 * Describe the category-specific popup state without touching the DOM.
 */
export function getCategoryUiState(category, emailMode = "initial_outreach") {
  if (category === YC_APPLICATION_CATEGORY) {
    return {
      requiresLinkedInProfile: false,
      showIntent: false,
      showEmailMode: false,
      showQuestion: true,
      contextRequired: false,
      contextLabel: "Job Description (Optional)",
      contextPlaceholder: "Paste the complete job description if available...",
      contextMaxLength: YC_APPLICATION_JOB_DESCRIPTION_MAX_CHARS,
      generateLabel: `Generate Answers · ${applicationCreditsLabel(0)}`,
      outputLabel: "Application Answers",
      showAutoFill: false,
    };
  }

  const isFollowUp =
    category !== "linkedin_connection" && emailMode === "follow_up";
  const labels = {
    linkedin_connection: "Generate Connection Request",
    cold_email: "Generate Cold Email",
    linkedin_inmail: "Generate InMail",
  };

  return {
    requiresLinkedInProfile: true,
    showIntent: true,
    showEmailMode: category !== "linkedin_connection",
    showQuestion: false,
    contextRequired: false,
    contextLabel: isFollowUp
      ? "Previous Conversation (Optional)"
      : "Job Description (Optional)",
    contextPlaceholder: isFollowUp
      ? "Paste prior emails or replies for follow-up context..."
      : "Paste job description to create more targeted messages...",
    contextMaxLength: isFollowUp ? 12000 : 2000,
    generateLabel: labels[category] || "Generate Message",
    outputLabel: "Message",
    showAutoFill: true,
  };
}

/**
 * Validate only the user inputs the popup owns. Server validation remains the
 * authority, but these checks prevent avoidable requests and explain recovery.
 */
export function validateGenerationInput({
  category,
  hasProfile,
  contextValue,
  questionValue,
}) {
  if (category !== YC_APPLICATION_CATEGORY) {
    return hasProfile
      ? { valid: true }
      : {
          valid: false,
          code: "LINKEDIN_PROFILE_REQUIRED",
          message:
            "No LinkedIn profile detected. Navigate to a LinkedIn profile first.",
        };
  }

  const jd = normalizeApplicationInput(contextValue);
  const questions = parseApplicationQuestions(questionValue);

  if (
    jd.length > YC_APPLICATION_JOB_DESCRIPTION_MAX_CHARS ||
    jd.normalize("NFKC").length > YC_APPLICATION_JOB_DESCRIPTION_MAX_CHARS
  ) {
    return {
      valid: false,
      code: "YC_JOB_DESCRIPTION_TOO_LONG",
      message: `Keep the job description under ${YC_APPLICATION_JOB_DESCRIPTION_MAX_CHARS.toLocaleString("en-US")} characters.`,
    };
  }
  if (questions.length === 0 || questions.length > 5)
    return {
      valid: false,
      code: "YC_QUESTION_COUNT_INVALID",
      message: "Enter one to five questions, one per line.",
    };
  for (const [index, question] of questions.entries()) {
    const normalizedLength = question.normalize("NFKC").length;
    if (
      normalizedLength < 10 ||
      normalizedLength > 500 ||
      question.length > 500
    )
      return {
        valid: false,
        code:
          normalizedLength < 10
            ? "YC_QUESTION_TOO_SHORT"
            : "YC_QUESTION_TOO_LONG",
        message: `Question ${index + 1} must contain 10–500 characters.`,
      };
  }
  return { valid: true };
}

/**
 * Convert API failures into a stable display model for the popup.
 */
/** The answer states a gap only because no claim shows it, and the claims may be incomplete. */
export function statedGapNotice(answer) {
  const gap = answer?.statedGap;
  return typeof gap === "string" && gap.trim() && gap.length <= 120
    ? `Please check: this says you lack direct or production experience with “${gap.trim()}”. Change it if that is wrong.`
    : "";
}

/** What the user should confirm or fill in before sending this answer. */
export function answerChecks(answer) {
  const checks = answer?.checks;
  if (!Array.isArray(checks)) return [];
  return checks
    .filter((check) => typeof check === "string")
    .map((check) => check.trim())
    .filter((check) => check && check.length <= 200)
    .slice(0, 4);
}

export function getApplicationEvidenceGuidance(response, questions, ordinals) {
  const questionCount = questions?.length ?? 0;
  if (questionCount < 1 || questionCount > 5) return;
  const gap = readApplicationEvidenceGap(response);
  if (!gap) return;
  if (gap.reason === "shared_coverage") {
    if (questionCount > 1)
      return "The questions need distinct reviewed facts. In your application profile, add or review facts that support different answers, then generate again.";
    return;
  }
  if (gap.questionNumbers.at(-1) > questionCount) return;
  const numbers = ordinals
    ? gap.questionNumbers.map((number) => ordinals[number - 1])
    : gap.questionNumbers;

  const single = numbers.length === 1;
  const subject =
    questionCount === 1 && !ordinals
      ? "This question"
      : single
        ? `Question ${numbers[0]}`
        : `Questions ${new Intl.ListFormat("en").format(numbers.map(String))}`;
  if (gap.reason === "missing_rationale") {
    return `${subject} ${single ? "needs" : "need"} the reason behind the decision. What specific problem or trade-off led to your choice? Add and review that reason in your application profile, then generate again.`;
  }
  if (gap.reason === "missing_opinion")
    return `${subject} ${single ? "asks" : "ask"} for your own opinion. Please write ${single ? "this one" : "these"} yourself.`;
  if (gap.reason === "missing_motivation")
    return `${subject} ${single ? "asks" : "ask"} why you are interested. Add your motivation and goals in your application profile, then generate again.`;
  if (gap.reason === "missing_story")
    return `${subject} ${single ? "asks" : "ask"} for a specific story. Add what happened, what you did and the result to a project, then generate again.`;
  const need =
    gap.reason === "incomplete_answer"
      ? "more reviewed detail for a complete answer"
      : single
        ? "a matching reviewed fact"
        : "matching reviewed facts";
  // Use the locally submitted question for a concrete cue when it fits the panel.
  const prompt = single ? questions[gap.questionNumbers[0] - 1] : "";
  const detail =
    prompt && prompt.length <= 120
      ? `Include an action, method, or result that answers “${prompt}”.`
      : "Include the action, method, or result each affected question asks for.";
  return `${subject} ${single ? "needs" : "need"} ${need}. Add or review evidence in your application profile. ${detail} Then generate again.`;
}

export function getGenerationErrorPresentation(
  response,
  questions,
  ordinals,
  category,
) {
  const evidenceGuidance = getApplicationEvidenceGuidance(
    response,
    questions,
    ordinals,
  );
  const missingFields = Array.isArray(response?.missingFields)
    ? response.missingFields
    : [];
  const baseMessage =
    (response?.billing === "refund_pending"
      ? `Generation failed. Credit restoration pending manual review.${response.refundReference ? ` Reference: ${response.refundReference}` : ""}`
      : "") ||
    response?.message ||
    response?.error ||
    "Generation failed. Please try again.";
  let message =
    response?.quotaRestoration === "pending_review"
      ? `${baseMessage} Daily quota restoration is pending review.`
      : baseMessage;
  const seconds = response?.retryAfterSeconds;
  if (
    response?.status === 429 &&
    Number.isSafeInteger(seconds) &&
    seconds > 0 &&
    seconds <= 86_400
  ) {
    const divisor = seconds >= 3600 ? 3600 : seconds >= 60 ? 60 : 1;
    const unit =
      divisor === 3600 ? "hour" : divisor === 60 ? "minute" : "second";
    const count = Math.ceil(seconds / divisor);
    message += ` Retry in about ${count} ${unit}${count === 1 ? "" : "s"}.`;
  }

  if (
    category === "linkedin_connection" &&
    response?.status === 422 &&
    response.code === "INSUFFICIENT_GROUNDING"
  ) {
    const guidance = readLinkedinGuidance(response);
    const reason = guidance?.reason;
    const limit = guidance?.connectionNoteLimit;
    const warningTitle =
      reason === "missing_context"
        ? "More context needed"
        : reason === "no_matching_evidence"
          ? "Matching reviewed evidence needed"
          : reason === "note_limit"
            ? "Complete fact exceeds note limit"
            : "More context or reviewed evidence needed";
    const publicMessage =
      typeof response.error === "string"
        ? response.error.replace(/^HTTP 422:\s*/u, "").trim()
        : "";
    const recovery =
      reason === "missing_context"
        ? "In Job Description, add a short role or work detail. You can also add relevant experience and confirm its facts."
        : reason === "no_matching_evidence"
          ? "No matching reviewed evidence could support this note. Add relevant work and confirm its facts. You can also write a note about your interest. Interest-only example: “I’d like to connect and hear more about your work.”"
          : reason === "note_limit"
            ? `No complete matching fact fits this ${limit}-character note. ${limit === 200 ? "Choose 300 characters if available, or " : ""}review a shorter complete fact without removing qualifications.`
            : `${publicMessage ? publicMessage + " " : ""}Review facts relevant to this note, or adjust the role or work detail in Job Description. Your inputs are kept for another attempt.`;
    return {
      message:
        response.billing === "refund_pending"
          ? `${recovery} ${message}`
          : response.quotaRestoration === "pending_review"
            ? `${recovery} Daily quota restoration is pending review.`
            : recovery,
      warningTitle,
      actionLabel: "Review application evidence",
      actionUrl: "https://www.aletheia.live/profile/application",
      missingFields: [],
      recommendedFields: [],
    };
  }

  const needsReviewedEvidence =
    response?.status === 422 &&
    questions?.length > 0 &&
    (response.code === "INSUFFICIENT_GROUNDING" ||
      (response.code === "GROUNDING_PROFILE_INCOMPLETE" &&
        missingFields.includes("confirmed_evidence")));
  if (evidenceGuidance || needsReviewedEvidence) {
    return {
      message,
      evidenceGuidance:
        evidenceGuidance ??
        "Add or review facts that support your questions. You can also edit your questions and try again.",
      actionLabel: "Review application evidence",
      actionUrl: response.applicationProfileUrl,
      missingFields: missingFields.includes("current_role_or_resume")
        ? [
            "Add your current role or upload a resume in your application profile.",
          ]
        : [],
      recommendedFields: [],
    };
  }

  if (
    response?.code === "GROUNDING_PROFILE_INCOMPLETE" &&
    response.applicationProfileUrl
  ) {
    return {
      message,
      actionLabel: "Complete application profile",
      actionUrl: response.applicationProfileUrl,
      missingFields,
      recommendedFields: response.recommendedFields || [],
    };
  }

  if (
    (response?.code === "EXTENSION_UPDATE_REQUIRED" ||
      response?.code === "API_VERSION_UNSUPPORTED") &&
    response?.updateUrl
  ) {
    return {
      message,
      actionLabel: "Update extension",
      actionUrl: response.updateUrl,
      missingFields: [],
      recommendedFields: [],
    };
  }

  return {
    message,
    actionLabel: "",
    actionUrl: "",
    missingFields: [],
    recommendedFields: [],
  };
}

/**
 * Check if an error message indicates an auth issue.
 */
export function isAuthError(message) {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    lower.includes("not authenticated") ||
    lower.includes("unauthorized") ||
    lower.includes("auth_failed") ||
    lower.includes("auth_required") ||
    lower.includes("auth_timeout") ||
    lower.includes("session_") ||
    lower.includes("session expired") ||
    lower.includes("please log in")
  );
}

export function normalizeApplicationInput(value) {
  return String(value ?? "")
    .replace(/\r\n?/gu, "\n")
    .trim();
}

export function parseApplicationQuestions(value) {
  return normalizeApplicationInput(value)
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

export function selectApplicationQuestions(value, skipped) {
  const original = parseApplicationQuestions(value);
  const ordinals = original.flatMap((_, index) =>
    skipped.has(index + 1) ? [] : [index + 1],
  );
  return {
    original,
    ordinals,
    questions: ordinals.map((number) => original[number - 1]),
  };
}

export function skippableApplicationQuestions(response, ordinals) {
  const numbers = readApplicationEvidenceGap(response)?.questionNumbers;
  if (!numbers || numbers.at(-1) > ordinals.length) return [];
  return numbers.map((number) => ordinals[number - 1]);
}

export function projectApplicationSlots(
  { original, ordinals, questions },
  answers,
) {
  if (
    answers?.length !== questions.length ||
    answers.some(
      ({ question, questionId }, index) =>
        question !== questions[index] || questionId !== "q" + (index + 1),
    )
  ) {
    throw new Error(
      "The returned answers do not match the submitted questions.",
    );
  }
  const byOrdinal = new Map(
    ordinals.map((number, index) => [number, answers[index]]),
  );
  return original.map((question, index) => ({
    question,
    ordinal: index + 1,
    answer: byOrdinal.get(index + 1),
  }));
}

export function formatApplicationAnswers(answers) {
  if (answers.length === 1) return answers[0].body;
  return answers
    .map(
      ({ question, body }) =>
        `**${question.replace(/([\\`*_{}[\]()<>#+.!|~-])/gu, "\\$1")}**\n${body}`,
    )
    .join("\n\n");
}

const APPLICATION_METADATA_FIELDS = [
  "generationId",
  "promptVersion",
  "model",
  "category",
  "generationTimeMs",
  "inputTokens",
  "outputTokens",
  "profileFieldCount",
  "confirmedEvidenceCount",
  "resumeSource",
  "injectionTriggered",
  "groundingValidationPassed",
];
export function applicationMetadata(output) {
  if (!output.evalMetadata) return undefined;
  const metadata = Object.fromEntries(
    APPLICATION_METADATA_FIELDS.filter((key) =>
      ["string", "number", "boolean"].includes(typeof output.evalMetadata[key]),
    ).map((key) => [key, output.evalMetadata[key]]),
  );
  const quality = output.evalMetadata.quality;
  if (quality && typeof quality === "object" && !Array.isArray(quality)) {
    const archetypes = [
      "legacy",
      "mixed",
      "target_led",
      "evidence_led",
      "outcome_led",
      "target_only",
      "concise_direct",
    ];
    const kinds = [
      "role",
      "company",
      "technology",
      "action",
      "outcome",
      "metric",
      "preference",
      "target_observation",
      "cta_rationale",
    ];
    if (
      quality.version === 1 &&
      archetypes.includes(quality.archetype) &&
      quality.groundingPassed === true &&
      Number.isInteger(quality.selectedSourceCount) &&
      quality.selectedSourceCount >= 0 &&
      quality.selectedSourceCount <= 64 &&
      Number.isInteger(quality.finalizationPatternCount) &&
      quality.finalizationPatternCount >= 0 &&
      quality.finalizationPatternCount <= 256 &&
      Array.isArray(quality.selectedSourceKinds) &&
      quality.selectedSourceKinds.length <= 9 &&
      quality.selectedSourceKinds.every((k) => kinds.includes(k))
    ) {
      metadata.quality = {
        version: 1,
        archetype: quality.archetype,
        selectedSourceCount: quality.selectedSourceCount,
        selectedSourceKinds: [...quality.selectedSourceKinds],
        groundingPassed: true,
        finalizationPatternCount: quality.finalizationPatternCount,
      };
    }
  }
  return metadata;
}

export function projectStoredApplication(output) {
  const parsed = parseGenerationResponse(output);
  const answers = parsed.answers?.map(
    ({ questionId, body, word_count, character_count, statedGap, checks }) => ({
      questionId,
      body,
      word_count,
      character_count,
      // The reopened answer still states the gap, so it still needs checking.
      ...(statedGapNotice({ statedGap }) ? { statedGap } : {}),
      // A reopened answer still needs the same confirmations.
      ...(answerChecks({ checks }).length
        ? { checks: answerChecks({ checks }) }
        : {}),
    }),
  );
  const body = answers
    ? answers.map((answer) => answer.body).join("\n\n")
    : parsed.body;
  return {
    category: YC_APPLICATION_CATEGORY,
    body,
    ...(answers ? { answers } : {}),
    word_count: countWords(body),
    character_count: body.length,
    ...(applicationMetadata(output)
      ? { evalMetadata: applicationMetadata(output) }
      : {}),
  };
}

export function buildApplicationFeedback(
  output,
  approved,
  issueCategory,
  summary,
) {
  const metadata = applicationMetadata(output);
  if (!metadata?.generationId)
    throw new Error(
      "This saved answer has no generation reference. Generate again before reporting feedback.",
    );
  return {
    format: "application_summary",
    category: YC_APPLICATION_CATEGORY,
    approved,
    generationId: metadata.generationId,
    evalMetadata: metadata,
    ...(!approved
      ? { issueCategory, summary: String(summary ?? "").trim() }
      : {}),
  };
}

export {
  APPLICATION_AUTH_DRAFT_KEY,
  APPLICATION_AUTH_DRAFT_TTL_MS,
  buildApplicationAuthDraft,
  readApplicationAuthDraft,
} from "../lib/application-auth-draft.js";
