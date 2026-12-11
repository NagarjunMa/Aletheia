import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const dir = join(process.cwd(), "supabase/migrations");
const original = "20261129064105_reviewed_generation_continuations.sql";
const revision = readdirSync(dir).filter((name) =>
  name.endsWith("_continuation_skips_short_window.sql"),
);

describe("ALE-85 continuation admission skips the burst window", () => {
  it("adds exactly one migration that sorts after the original function", () => {
    expect(revision).toHaveLength(1);
    expect(revision[0]! > original).toBe(true);
  });

  const sql = () => readFileSync(join(dir, revision[0]!), "utf8");
  const fn = () =>
    sql().match(
      /CREATE OR REPLACE FUNCTION public\.admit_generation_continuation[\s\S]*?\$\$;/u,
    )?.[0] ?? "";

  it("replaces the function without changing its signature or privileges", () => {
    const body = fn();
    expect(body).toContain(
      "p_user_id uuid, p_attempt_id uuid, p_step integer, p_work_units integer,",
    );
    expect(body).toContain("p_short_limit integer, p_work_limit integer");
    expect(body).toContain("SECURITY DEFINER SET search_path = ''");
    expect(sql()).toContain(
      "REVOKE ALL ON FUNCTION public.admit_generation_continuation(uuid,uuid,integer,integer,integer,integer)\n  FROM PUBLIC, anon, authenticated;",
    );
    expect(sql()).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.admit_generation_continuation\(uuid,uuid,integer,integer,integer,integer\)\s+TO service_role;/u,
    );
  });

  it("no longer denies an admitted request on the burst window", () => {
    expect(fn()).not.toContain("SHORT_WINDOW_LIMIT_REACHED");
    expect(fn()).not.toMatch(/short_attempts\s*>=\s*p_short_limit/u);
  });

  it("keeps the work budget, window resets, attempt validation and burst counting", () => {
    const body = fn();
    expect(body).toContain("WORK_BUDGET_REACHED");
    expect(body).toMatch(/v_state\.work_units \+ p_work_units > p_work_limit/u);
    expect(body).toContain("Invalid generation continuation");
    expect(body).toContain("Invalid continuation policy");
    expect(body).toContain("interval '10 minutes'");
    expect(body).toContain("interval '24 hours'");
    // Continuations still count toward the next request's admission.
    expect(body).toContain("short_attempts = v_state.short_attempts + 1");
  });

  it("leaves the first admission's burst limit to its own function", () => {
    expect(sql()).not.toMatch(
      /CREATE OR REPLACE FUNCTION public\.(?!admit_generation_continuation)/u,
    );
  });
});
