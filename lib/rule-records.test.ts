import { describe, expect, it, vi } from "vitest";
import type { TraceSummary } from "@/lib/request-trace";
import {
  cleanupRuleRecords,
  ruleRecordOf,
  saveRuleRecord,
} from "./rule-records";

const summary = (overrides: Partial<TraceSummary> = {}): TraceSummary => ({
  requestId: "0b0e0d7c-6f0f-4f0e-9a51-1d2a3b4c5d6e",
  failures: [],
  contributing: [],
  steps: ["+1ms request.start started"],
  stepCount: 1,
  droppedSteps: 0,
  ...overrides,
});

describe("ruleRecordOf", () => {
  it("has nothing to store for a request that nothing stopped or changed", () => {
    expect(ruleRecordOf(summary(), 200)).toBeUndefined();
  });

  it("has nothing to store for a failed request that logged no code, such as an expired sign-in", () => {
    expect(ruleRecordOf(summary(), 401)).toBeUndefined();
  });

  it("stores a successful request that a rule changed, with no root cause", () => {
    expect(
      ruleRecordOf(
        summary({
          rootCause: "generation.timing:CLAIM_SUPPORT",
          contributing: ["meaning_rule.fired[cited_answer]:number+flagged"],
        }),
        200,
      ),
    ).toEqual({
      status: 200,
      root_cause: null,
      failures: [],
      contributing: ["meaning_rule.fired[cited_answer]:number+flagged"],
    });
  });

  it("stores a failed request with its root cause and never a user id or a step list", () => {
    const row = ruleRecordOf(
      summary({
        rootCause: "cited.answer.decision(judge):claim_reworded",
        failures: ["cited.answer.decision(judge):claim_reworded"],
      }),
      502,
    );
    expect(row).toMatchObject({
      status: 502,
      root_cause: "cited.answer.decision(judge):claim_reworded",
    });
    expect(Object.keys(row!).sort()).toEqual([
      "contributing",
      "failures",
      "root_cause",
      "status",
    ]);
  });

  it("drops anything that is not a plain code", () => {
    const row = ruleRecordOf(
      summary({
        rootCause: "I led the migration at Northwind",
        failures: ["I led the migration", "x".repeat(161), "stage.complete:ok"],
      }),
      422,
    );
    expect(row).toMatchObject({
      root_cause: null,
      failures: ["stage.complete:ok"],
    });
  });
});

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({ createLogger: () => ({ warn }) }));

describe("saveRuleRecord", () => {
  it("inserts one row", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({ insert }));
    await saveRuleRecord(summary({ failures: ["a.failed:CODE"] }), 502, {
      from,
    } as never);
    expect(from).toHaveBeenCalledWith("generation_rule_records");
    expect(insert).toHaveBeenCalledOnce();
  });

  it("logs a fixed code when the table refuses the row, such as a missing table", async () => {
    warn.mockClear();
    const insert = vi.fn().mockResolvedValue({ error: { code: "42P01" } });
    await saveRuleRecord(summary({ failures: ["a.failed:CODE"] }), 502, {
      from: () => ({ insert }),
    } as never);
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      {
        event: "rule_record.save_failed",
        errorCode: "RULE_RECORD_SAVE_FAILED",
      },
      expect.any(String),
    );
  });

  it("never throws, whatever the database does", async () => {
    const from = vi.fn(() => {
      throw new Error("down");
    });
    await expect(
      saveRuleRecord(summary({ failures: ["a.failed:CODE"] }), 502, {
        from,
      } as never),
    ).resolves.toBeUndefined();
  });
});

describe("cleanupRuleRecords", () => {
  it("removes rows older than 90 days", async () => {
    const lt = vi.fn().mockResolvedValue({ count: 3 });
    const from = vi.fn(() => ({ delete: () => ({ lt }) }));
    vi.useFakeTimers().setSystemTime(new Date("2026-12-28T00:00:00Z"));
    await expect(cleanupRuleRecords({ from } as never)).resolves.toBe(3);
    vi.useRealTimers();
    expect(lt).toHaveBeenCalledWith("created_at", "2026-09-29T00:00:00.000Z");
  });

  it("reports nothing removed when the table is absent", async () => {
    const lt = vi.fn().mockResolvedValue({ count: null, error: {} });
    await expect(
      cleanupRuleRecords({ from: () => ({ delete: () => ({ lt }) }) } as never),
    ).resolves.toBe(0);
  });
});
