import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sql = readFileSync(
  join(
    process.cwd(),
    "supabase/migrations/20261228120000_generation_rule_records.sql",
  ),
  "utf8",
)
  .replace(/--.*$/gmu, "")
  .toLowerCase();

describe("generation_rule_records migration", () => {
  it("cannot be tied to a person or hold user text", () => {
    expect(sql).not.toContain("user_id");
    expect(sql).not.toContain("request_id");
    expect(sql).not.toMatch(/references\s+public\./u);
    expect(sql).toContain("char_length(root_cause) <= 160");
    expect(sql).toContain("cardinality(failures) <= 10");
    expect(sql).toContain("cardinality(contributing) <= 20");
  });

  it("is readable and writable by the server only", () => {
    expect(sql).toContain(
      "alter table public.generation_rule_records enable row level security",
    );
    expect(sql).not.toContain("create policy");
    expect(sql).toContain(
      "revoke all on table public.generation_rule_records from public, anon, authenticated",
    );
    expect(sql).toMatch(
      /grant select, insert, delete on table[^;]+to service_role/u,
    );
  });
});
