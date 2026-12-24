import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import type { Database } from "@/lib/database/types";
import {
  listUnderstanding,
  parseSectionContent,
  reserveUnderstandingBuild,
  saveUnderstanding,
} from "./understanding-repository";

type Client = SupabaseClient<Database>;
const entries = [{ heading: "Backend Engineer", lines: ["I built an API."] }];

function readClient(data: unknown, error: unknown = null) {
  const eq = vi.fn().mockResolvedValue({ data, error });
  const select = vi.fn(() => ({ eq }));
  return { from: vi.fn(() => ({ select })) } as unknown as Client;
}

describe("parseSectionContent", () => {
  it("reads stored entries", () => {
    expect(parseSectionContent(JSON.stringify(entries))).toEqual(entries);
  });

  it.each(["", "not json", "{}", '[{"heading":"x","lines":[]}]'])(
    "returns nothing for %j",
    (content) => {
      expect(parseSectionContent(content)).toEqual([]);
    },
  );
});

describe("listUnderstanding", () => {
  it("keys rows by source and never trusts an unreadable ready row", async () => {
    const rows = await listUnderstanding(
      readClient([
        {
          evidence_id: "e1",
          resume_id: null,
          status: "ready",
          content: JSON.stringify(entries),
          error_code: null,
          source_hash: "h1",
        },
        {
          evidence_id: null,
          resume_id: "r1",
          status: "ready",
          content: "broken",
          error_code: null,
          source_hash: "h2",
        },
        {
          evidence_id: "e2",
          resume_id: null,
          status: "failed",
          content: "",
          error_code: "UNDERSTANDING_EMPTY",
          source_hash: "h3",
        },
      ]),
      "u1",
    );
    expect(rows).toEqual([
      {
        key: "evidence:e1",
        status: "ready",
        sourceHash: "h1",
        entries,
        errorCode: null,
      },
      {
        key: "resume:r1",
        status: "failed",
        sourceHash: "h2",
        entries: [],
        errorCode: null,
      },
      {
        key: "evidence:e2",
        status: "failed",
        sourceHash: "h3",
        entries: [],
        errorCode: "UNDERSTANDING_EMPTY",
      },
    ]);
  });

  it("throws when the read fails", async () => {
    await expect(
      listUnderstanding(readClient(null, { message: "x" }), "u1"),
    ).rejects.toThrow("Could not load stored understanding");
  });
});

describe("saveUnderstanding", () => {
  const row = {
    userId: "u1",
    sourceKind: "evidence" as const,
    sourceId: "e1",
    status: "ready" as const,
    entries,
    sourceHash: "h".repeat(64),
    model: "m",
    version: "v",
  };

  function writeClient(updatedRows: unknown[]) {
    const select = vi
      .fn()
      .mockResolvedValue({ data: updatedRows, error: null });
    const eqSource = vi.fn(() => ({ select }));
    const eqUser = vi.fn(() => ({ eq: eqSource }));
    const update = vi.fn(() => ({ eq: eqUser }));
    const insert = vi.fn().mockResolvedValue({ error: null });
    return {
      client: { from: vi.fn(() => ({ update, insert })) } as unknown as Client,
      update,
      insert,
      eqUser,
      eqSource,
    };
  }

  it("updates the existing row for the source", async () => {
    const db = writeClient([{ id: "x" }]);
    await saveUnderstanding(db.client, row);
    expect(db.eqUser).toHaveBeenCalledWith("user_id", "u1");
    expect(db.eqSource).toHaveBeenCalledWith("evidence_id", "e1");
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("inserts when the source has no row, and stores no text for a failure", async () => {
    const db = writeClient([]);
    await saveUnderstanding(db.client, {
      ...row,
      sourceKind: "resume",
      sourceId: "r1",
      status: "failed",
      errorCode: "UNDERSTANDING_FAILED",
    });
    expect(db.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: "u1",
        resume_id: "r1",
        status: "failed",
        content: "",
        error_code: "UNDERSTANDING_FAILED",
      }),
    );
  });
});

describe("reserveUnderstandingBuild", () => {
  const client = (result: unknown) =>
    ({ rpc: vi.fn().mockResolvedValue(result) }) as unknown as Client;

  it("allows, limits, and fails closed", async () => {
    expect(
      await reserveUnderstandingBuild(client({ data: true, error: null }), 30),
    ).toBe("reserved");
    expect(
      await reserveUnderstandingBuild(client({ data: false, error: null }), 30),
    ).toBe("limit");
    expect(
      await reserveUnderstandingBuild(client({ data: null, error: {} }), 30),
    ).toBe("unavailable");
    expect(
      await reserveUnderstandingBuild(client({ data: null, error: null }), 30),
    ).toBe("unavailable");
  });
});
