import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { SectionEntry } from "@/lib/ai/career-section";
import type { Database } from "@/lib/database/types";

export type StoredSection = {
  /** "evidence:<id>" or "resume:<id>". */
  key: string;
  status: "ready" | "failed";
  sourceHash: string;
  /** Empty when the build failed or the stored text cannot be read. */
  entries: SectionEntry[];
  errorCode: string | null;
};

const entriesSchema = z
  .array(
    z
      .object({
        heading: z.string().min(1).max(300),
        lines: z.array(z.string().min(1).max(600)).min(1).max(80),
      })
      .strict(),
  )
  .max(60);

const FIELDS =
  "evidence_id,resume_id,status,content,error_code,source_hash" as const;

export function parseSectionContent(content: string): SectionEntry[] {
  try {
    const parsed = entriesSchema.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

/** Owner-scoped read; RLS also restricts to the caller. */
export async function listUnderstanding(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<StoredSection[]> {
  const { data, error } = await supabase
    .from("candidate_understanding")
    .select(FIELDS)
    .eq("user_id", userId);
  if (error) throw new Error("Could not load stored understanding");
  return (data ?? []).flatMap((row) => {
    const key = row.evidence_id
      ? `evidence:${row.evidence_id}`
      : row.resume_id
        ? `resume:${row.resume_id}`
        : null;
    if (!key || (row.status !== "ready" && row.status !== "failed")) return [];
    const entries =
      row.status === "ready" ? parseSectionContent(row.content) : [];
    // A ready row that cannot be read is treated as failed, never as ready.
    const status =
      row.status === "ready" && entries.length ? "ready" : "failed";
    return [
      {
        key,
        status,
        sourceHash: row.source_hash,
        entries,
        errorCode: row.error_code,
      } satisfies StoredSection,
    ];
  });
}

export async function saveUnderstanding(
  supabase: SupabaseClient<Database>,
  row: {
    userId: string;
    sourceKind: "evidence" | "resume";
    sourceId: string;
    status: "ready" | "failed";
    entries: SectionEntry[];
    errorCode?: string;
    sourceHash: string;
    model: string;
    version: string;
  },
): Promise<void> {
  const column = row.sourceKind === "evidence" ? "evidence_id" : "resume_id";
  const values = {
    status: row.status,
    content: row.status === "ready" ? JSON.stringify(row.entries) : "",
    error_code: row.errorCode ?? null,
    source_hash: row.sourceHash,
    model: row.model,
    version: row.version,
  };
  // The unique indexes are partial, so upsert cannot name them: update, then insert.
  const updated = await supabase
    .from("candidate_understanding")
    .update(values)
    .eq("user_id", row.userId)
    .eq(column, row.sourceId)
    .select("id");
  if (updated.error) throw new Error("Could not save understanding");
  if (updated.data?.length) return;
  const inserted = await supabase
    .from("candidate_understanding")
    .insert({ ...values, user_id: row.userId, [column]: row.sourceId });
  if (inserted.error) throw new Error("Could not save understanding");
}

export async function reserveUnderstandingBuild(
  supabase: SupabaseClient<Database>,
  limit: number,
): Promise<"reserved" | "limit" | "unavailable"> {
  const { data, error } = await supabase.rpc("reserve_understanding_build", {
    p_limit: limit,
  });
  if (error || typeof data !== "boolean") return "unavailable";
  return data ? "reserved" : "limit";
}
