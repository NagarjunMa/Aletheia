import type { SupabaseClient } from "@supabase/supabase-js";
import { createLogger } from "@/lib/logger";
import type { TraceSummary } from "@/lib/request-trace";

const log = createLogger("rule-records");
const TABLE = "generation_rule_records";
const RETENTION_DAYS = 90;
/** The same shape the request trace writes: fixed names, never user text. */
const CODE = /^[\x21-\x7e]{1,160}$/u;

const codes = (values: readonly string[], limit: number) =>
  values.filter((value) => CODE.test(value)).slice(0, limit);

export const ruleRecordsEnabled = () =>
  process.env.RULE_RECORDS_ENABLED === "true";

/**
 * The row for a request, or undefined when nothing stopped or changed it. It holds the
 * request's own fixed codes and neither a user id nor a request id, so a row cannot be joined
 * to a log line or a person.
 */
export function ruleRecordOf(summary: TraceSummary, status: number) {
  const failures = codes(summary.failures, 10);
  const contributing = codes(summary.contributing, 20);
  const rootCause =
    status >= 400 && summary.rootCause && CODE.test(summary.rootCause)
      ? summary.rootCause
      : null;
  // A row with no code says nothing about any rule, whatever its status.
  if (!rootCause && !failures.length && !contributing.length) return undefined;
  return {
    status,
    root_cause: rootCause,
    failures,
    contributing,
  };
}

const failed = () =>
  log.warn(
    { event: "rule_record.save_failed", errorCode: "RULE_RECORD_SAVE_FAILED" },
    "Rule record was not stored",
  );

/** Stores the record. Diagnostic only: it never throws and never changes a response. */
export async function saveRuleRecord(
  summary: TraceSummary,
  status: number,
  db?: Pick<SupabaseClient, "from">,
) {
  try {
    const row = ruleRecordOf(summary, status);
    if (!row) return;
    // Loaded on use, so the request wrapper does not pull the database client into every route.
    const client =
      db ?? (await import("@/lib/supabase/server")).createBearerServiceClient();
    // The client returns an error instead of throwing; a missing table must not be silent.
    const { error } = await client.from(TABLE).insert(row);
    if (error) failed();
  } catch {
    failed();
  }
}

/** Removes records past retention; returns how many, or 0 when the table is absent. */
export async function cleanupRuleRecords(db: Pick<SupabaseClient, "from">) {
  try {
    const cutoff = new Date(
      Date.now() - RETENTION_DAYS * 86_400_000,
    ).toISOString();
    const { count } = await db
      .from(TABLE)
      .delete({ count: "exact" })
      .lt("created_at", cutoff);
    return count ?? 0;
  } catch {
    return 0;
  }
}
