import type { SupabaseClient } from "@supabase/supabase-js";
import type { TraceSummary } from "@/lib/request-trace";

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
 * request's own fixed codes and no user id, so a row cannot be tied to a person.
 */
export function ruleRecordOf(summary: TraceSummary, status: number) {
  const failures = codes(summary.failures, 10);
  const contributing = codes(summary.contributing, 20);
  if (status < 400 && !failures.length && !contributing.length)
    return undefined;
  return {
    request_id: summary.requestId?.slice(0, 64) ?? null,
    status,
    root_cause:
      status >= 400 && summary.rootCause && CODE.test(summary.rootCause)
        ? summary.rootCause
        : null,
    failures,
    contributing,
  };
}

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
    await client.from(TABLE).insert(row);
  } catch {
    // The request's outcome is already in the log.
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
