import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(
    process.cwd(),
    "supabase/migrations/20261223120000_candidate_understanding.sql",
  ),
  "utf8",
)
  .replace(/--.*$/gmu, "")
  .toLowerCase();

describe("candidate_understanding migration", () => {
  it("is owner-scoped with row level security", () => {
    expect(sql).toContain(
      "alter table public.candidate_understanding enable row level security",
    );
    expect(sql).toContain(
      "alter table public.understanding_build_usage enable row level security",
    );
    expect(sql).not.toMatch(/\bto\s+(anon|public)\b/u);
    expect(
      (sql.match(/\(select auth\.uid\(\)\) = user_id/gu) ?? []).length,
    ).toBeGreaterThanOrEqual(5);
  });

  it("holds exactly one source per row and one row per source", () => {
    expect(sql).toContain(
      "(evidence_id is not null)::int + (resume_id is not null)::int = 1",
    );
    expect(sql).toContain("unique index candidate_understanding_evidence_idx");
    expect(sql).toContain("unique index candidate_understanding_resume_idx");
  });

  it("removes a section when its source or user is deleted", () => {
    expect(
      (sql.match(/on delete cascade/gu) ?? []).length,
    ).toBeGreaterThanOrEqual(3);
  });

  it("limits builds through a definer function only authenticated users may run", () => {
    expect(sql).toContain(
      "function public.reserve_understanding_build(p_limit integer)",
    );
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toMatch(
      /revoke all on function public\.reserve_understanding_build\(integer\) from public, anon, authenticated/u,
    );
    expect(sql).toContain(
      "grant execute on function public.reserve_understanding_build(integer) to authenticated",
    );
  });

  it("gives users no direct write to the build counter", () => {
    expect(sql).toContain(
      "grant select on table public.understanding_build_usage to authenticated",
    );
    expect(sql).not.toMatch(
      /grant[^;]*(insert|update|delete)[^;]*understanding_build_usage/u,
    );
  });
});
