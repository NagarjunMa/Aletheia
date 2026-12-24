import {
  APPLICATION_ANSWER_MAX_WORDS,
  APPLICATION_ANSWER_MIN_WORDS,
  CITED_ANSWER_MAX_WORDS,
} from "@/lib/ai/output-constraints";
import { compareChromeExtensionVersions } from "@/lib/extension-contract";

/** Server-owned estimated output work, never read from extension payloads. */
export function outputWorkUnits(maxOutputTokens: number): number {
  if (!Number.isSafeInteger(maxOutputTokens) || maxOutputTokens < 1)
    throw new Error("Invalid model output budget");
  return Math.ceil(maxOutputTokens / 1_000);
}

export function retryAfterSeconds(retryTime: number, now = Date.now()): number {
  return Math.max(1, Math.ceil((retryTime - now) / 1_000));
}

/** The largest supported YC batch reserves eight output-work units. */
export function resolveWorkUnitLimit(raw: string | undefined): number {
  const value = Number(raw ?? 60);
  return Number.isSafeInteger(value) && value >= 8 && value <= 1_000
    ? value
    : 60;
}
// Keep the admission round trip and complete provider body well inside the
// database's three-minute recovery lease.
export const ADMISSION_RPC_TIMEOUT_MS = 10_000;
export const GENERATION_MODEL_TIMEOUT_MS = 30_000;

/** The first extension that waits 60 seconds for a draft. Older ones stop after 30. */
const PATIENT_EXTENSION_VERSION = "1.0.40";

/**
 * Time for a reviewed email, InMail or LinkedIn draft. A draft that needs a rewrite takes two
 * rounds of writing and checking, which often passes 24 seconds. The server must answer before
 * the extension stops waiting, so only an extension that waits longer gets more time.
 */
export function reviewedDraftBudgetMs(extensionVersion: string): number {
  return compareChromeExtensionVersions(
    extensionVersion,
    PATIENT_EXTENSION_VERSION,
  ) < 0
    ? 24_000
    : 45_000;
}

/** The first extension that shows answers of up to 200 words and the newer gap reasons. */
const LONG_ANSWER_EXTENSION_VERSION = "1.0.41";
/** The first extension whose button shows a price for each question. Older ones show 4 credits. */
const PER_QUESTION_CREDITS_EXTENSION_VERSION = "1.0.42";
/** The first extension that lists what to check under an answer. Older ones would hide it. */
const ANSWER_CHECKS_EXTENSION_VERSION = "1.0.43";

export type ApplicationAnswerContract = {
  words: { minimum: number; maximum: number };
  /** The extension can explain a missing story, motivation or opinion. */
  specificGaps: boolean;
  /** The extension shows the price as two credits for each question. */
  perQuestionCredits: boolean;
  /** The extension shows an answer's "check before you submit" list. */
  answerChecks: boolean;
};

/** Older extensions reject an answer outside 50 to 150 words and ignore unknown gap reasons. */
export function applicationAnswerContract(
  extensionVersion: string,
): ApplicationAnswerContract {
  const since = (version: string) =>
    compareChromeExtensionVersions(extensionVersion, version) >= 0;
  const longAnswers = since(LONG_ANSWER_EXTENSION_VERSION);
  return {
    words: longAnswers
      ? { minimum: 1, maximum: CITED_ANSWER_MAX_WORDS }
      : {
          minimum: APPLICATION_ANSWER_MIN_WORDS,
          maximum: APPLICATION_ANSWER_MAX_WORDS,
        },
    specificGaps: longAnswers,
    perQuestionCredits: since(PER_QUESTION_CREDITS_EXTENSION_VERSION),
    answerChecks: since(ANSWER_CHECKS_EXTENSION_VERSION),
  };
}
