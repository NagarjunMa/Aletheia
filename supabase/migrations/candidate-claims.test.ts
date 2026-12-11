import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(
    process.cwd(),
    "supabase/migrations/20261211170000_candidate_claims.sql",
  ),
  "utf8",
).toLowerCase();

describe("candidate claims migration", () => {
  it("creates owner-scoped claims with exactly one source", () => {
    expect(sql).toContain("create table public.candidate_claims");
    expect(sql).toContain("references public.profiles(id) on delete cascade");
    expect(sql).toContain(
      "references public.candidate_evidence(id) on delete cascade",
    );
    expect(sql).toContain(
      "references public.user_resumes(id) on delete cascade",
    );
    expect(sql).toContain("candidate_claims_one_source_check");
    expect(sql).toContain("char_length(statement) between 12 and 200");
    expect(sql).toContain("char_length(short_statement) <= 90");
  });
  it.each(["select", "insert", "update", "delete"])(
    "has an owner-only %s policy and no anon access",
    (op) => {
      expect(sql).toContain(`candidate_claims_${op}_own`);
    },
  );
  it("enables RLS and scopes every policy to authenticated owners", () => {
    expect(sql).toContain(
      "alter table public.candidate_claims enable row level security",
    );
    expect(sql).not.toMatch(/\bto\s+(anon|public)\b/u);
    expect(
      (sql.match(/\(select auth\.uid\(\)\) = user_id/gu) ?? []).length,
    ).toBeGreaterThanOrEqual(5);
  });
  it("clears approvals instead of deleting when the source changes", () => {
    expect(sql).toContain("set approved_at = null");
    expect(sql).toContain("invalidate_candidate_claims_on_evidence_change");
    expect(sql).toContain("invalidate_candidate_claims_on_resume_change");
    expect(sql).not.toMatch(/delete from public\.candidate_claims/u);
  });
  it("caps extraction with a fixed-search-path RPC callable only by authenticated users", () => {
    expect(sql).toContain("create function public.reserve_claim_extraction");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toContain(
      "revoke all on function public.reserve_claim_extraction(integer) from public, anon, authenticated",
    );
    expect(sql).toContain(
      "grant execute on function public.reserve_claim_extraction(integer) to authenticated",
    );
    expect(sql).toContain("auth.uid()");
  });
});
