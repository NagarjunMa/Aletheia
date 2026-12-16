import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_AUTO_CLAIM_STATEMENT,
  MIN_CLAIM_STATEMENT,
} from "@/lib/candidate-profile/claims";

const directory = join(process.cwd(), "supabase/migrations");
const file = "20261216120000_candidate_claims_statement_400.sql";
const sql = readFileSync(join(directory, file), "utf8").toLowerCase();
const statements = sql.replace(/--[^\n]*/gu, "");

describe("candidate claims statement length migration", () => {
  it("runs after the migration that creates the table", () => {
    const files = readdirSync(directory).filter((name) =>
      name.endsWith(".sql"),
    );
    expect(files.indexOf(file)).toBeGreaterThan(
      files.indexOf("20261211170000_candidate_claims.sql"),
    );
  });
  it("replaces the statement length check with the automatic-claims bound", () => {
    expect(statements).toContain(
      "drop constraint candidate_claims_statement_length_check",
    );
    expect(statements).toContain(
      "add constraint candidate_claims_statement_length_check",
    );
    expect(statements).toContain(
      `char_length(statement) between ${MIN_CLAIM_STATEMENT} and ${MAX_AUTO_CLAIM_STATEMENT}`,
    );
    expect(statements.indexOf("drop constraint")).toBeLessThan(
      statements.indexOf("add constraint"),
    );
  });
  it("changes nothing else: no data, policy, grant or short-statement change", () => {
    expect(statements).not.toMatch(
      /\b(delete|update|insert|truncate|grant|revoke|policy|drop table|security definer)\b/u,
    );
    expect(statements).not.toContain("short_statement");
    expect(statements.match(/alter table/gu)).toHaveLength(1);
    expect(statements).toContain("alter table public.candidate_claims");
  });
});
