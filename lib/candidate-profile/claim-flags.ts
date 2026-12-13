const DEFAULT_DAILY_LIMIT = 20;
const MAX_DAILY_LIMIT = 200;

export function isClaimIngestionEnabled(): boolean {
  return process.env.CLAIM_INGESTION_ENABLED === "true";
}

export function claimExtractionDailyLimit(): number {
  const raw = process.env.CLAIM_EXTRACTION_DAILY_LIMIT;
  const value = raw && /^\d+$/u.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 1 && value <= MAX_DAILY_LIMIT
    ? value
    : DEFAULT_DAILY_LIMIT;
}
