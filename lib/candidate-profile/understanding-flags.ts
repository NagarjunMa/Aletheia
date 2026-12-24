import { isAutoClaimsEnabled } from "./claim-flags";

const DEFAULT_DAILY_LIMIT = 30;
const MAX_DAILY_LIMIT = 200;

/**
 * Stored career sections, built per confirmed project and résumé. Needs automatic
 * claims. The `candidate_understanding` migration must be applied first.
 */
export function isCareerUnderstandingEnabled(): boolean {
  return (
    process.env.CAREER_UNDERSTANDING_ENABLED === "true" && isAutoClaimsEnabled()
  );
}

/** Application answers written from the user's whole career and judged by meaning. */
export function isUnderstoodAnswersEnabled(): boolean {
  return process.env.UNDERSTOOD_ANSWERS_ENABLED === "true";
}

export function understandingDailyLimit(): number {
  const raw = process.env.UNDERSTANDING_DAILY_LIMIT;
  const value = raw && /^\d+$/u.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 1 && value <= MAX_DAILY_LIMIT
    ? value
    : DEFAULT_DAILY_LIMIT;
}
