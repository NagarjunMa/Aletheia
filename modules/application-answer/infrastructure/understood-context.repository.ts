import type { SupabaseClient } from "@supabase/supabase-js";
import {
  listUnderstanding,
  type StoredSection,
} from "@/lib/candidate-profile/understanding-repository";
import {
  listUnderstandingSources,
  type UnderstandingSourceText,
} from "@/lib/candidate-profile/understanding-sources";
import type { Database } from "@/lib/database/types";
import { createBearerUserClient } from "@/lib/supabase/bearer-user-client";
import type { CandidateContextCaller } from "./candidate-context.repository";

/**
 * The caller's confirmed projects and verified résumé in full, with any stored
 * sections, read with the caller's own JWT so RLS stays the boundary. Stored
 * sections are optional: when they cannot be read the answer is written from
 * the original text alone.
 */
export async function loadUnderstoodSources(
  caller: CandidateContextCaller,
  dependencies: {
    createCallerClient?: (_accessToken: string) => SupabaseClient<Database>;
  } = {},
): Promise<{ sources: UnderstandingSourceText[]; sections: StoredSection[] }> {
  const supabase = (dependencies.createCallerClient ?? createBearerUserClient)(
    caller.accessToken,
  );
  const [sources, sections] = await Promise.all([
    listUnderstandingSources(supabase, caller.userId),
    listUnderstanding(supabase, caller.userId).catch(() => []),
  ]);
  return { sources, sections };
}
