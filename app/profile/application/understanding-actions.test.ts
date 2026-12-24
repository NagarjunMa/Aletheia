import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { spyLogger } = vi.hoisted(() => {
  const spyLogger = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
  };
  spyLogger.child.mockReturnValue(spyLogger);
  return { spyLogger };
});

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/logger")>();
  return { ...actual, createLogger: () => spyLogger };
});
vi.mock("@/lib/ai/career-section", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/ai/career-section")>();
  return { ...actual, buildCareerSection: vi.fn() };
});
vi.mock("@/lib/candidate-profile/understanding-sources", () => ({
  listUnderstandingSources: vi.fn(),
}));
vi.mock("@/lib/candidate-profile/understanding-repository", () => ({
  listUnderstanding: vi.fn(),
  reserveUnderstandingBuild: vi.fn(),
  saveUnderstanding: vi.fn(),
}));

import { buildCareerSection } from "@/lib/ai/career-section";
import {
  listUnderstanding,
  reserveUnderstandingBuild,
  saveUnderstanding,
} from "@/lib/candidate-profile/understanding-repository";
import { listUnderstandingSources } from "@/lib/candidate-profile/understanding-sources";
import { createClient } from "@/lib/supabase/server";
import {
  buildUnderstanding,
  loadUnderstandingStatus,
} from "./understanding-actions";

const evidenceId = "11111111-1111-4111-8111-111111111111";
const resumeId = "22222222-2222-4222-8222-222222222222";
const SECRET_TEXT = "I built a policy agent that cut review time by 40%.";
const hash = "a".repeat(64);
const input = { sourceKind: "evidence", sourceId: evidenceId };
const entries = [
  {
    heading: "Policy agent",
    lines: ["I built a policy agent.", "It cut review time by 40%."],
  },
];
const source = {
  key: `evidence:${evidenceId}`,
  kind: "evidence" as const,
  id: evidenceId,
  title: "Policy agent",
  hash,
  text: SECRET_TEXT,
};

function signIn(user: { id: string } | null = { id: "owner" }) {
  const client = {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
    },
  };
  vi.mocked(createClient).mockResolvedValue(client as never);
  return client;
}

function enable() {
  vi.stubEnv("CAREER_UNDERSTANDING_ENABLED", "true");
  vi.stubEnv("AUTO_CLAIMS_ENABLED", "true");
  vi.stubEnv("CLAIM_INGESTION_ENABLED", "true");
}

beforeEach(() => {
  enable();
  signIn();
  vi.mocked(listUnderstandingSources).mockResolvedValue([source]);
  vi.mocked(listUnderstanding).mockResolvedValue([]);
  vi.mocked(reserveUnderstandingBuild).mockResolvedValue("reserved");
  vi.mocked(saveUnderstanding).mockResolvedValue();
  vi.mocked(buildCareerSection).mockResolvedValue({
    ok: true,
    entries,
    dropped: 1,
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const noModelCall = () => {
  expect(buildCareerSection).not.toHaveBeenCalled();
  expect(saveUnderstanding).not.toHaveBeenCalled();
};

describe("buildUnderstanding", () => {
  it("does nothing while the flag is off", async () => {
    vi.stubEnv("CAREER_UNDERSTANDING_ENABLED", "false");
    expect(await buildUnderstanding(input)).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_DISABLED",
    });
    expect(createClient).not.toHaveBeenCalled();
    noModelCall();
  });

  it.each([
    [{ sourceKind: "evidence", sourceId: "not-a-uuid" }],
    [{ sourceKind: "other", sourceId: evidenceId }],
    [{ ...input, userId: "someone-else" }],
    [null],
  ])("rejects invalid input %j", async (bad) => {
    expect(await buildUnderstanding(bad)).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_INVALID",
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    signIn(null);
    expect(await buildUnderstanding(input)).toMatchObject({
      ok: false,
      code: "AUTH_REQUIRED",
    });
    expect(listUnderstandingSources).not.toHaveBeenCalled();
    noModelCall();
  });

  it("refuses a source the caller does not own, has not confirmed or has not verified", async () => {
    // The loader returns only the caller's confirmed projects and verified résumé.
    expect(
      await buildUnderstanding({ sourceKind: "resume", sourceId: resumeId }),
    ).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_SOURCE_UNAVAILABLE",
    });
    expect(listUnderstandingSources).toHaveBeenCalledWith(
      expect.anything(),
      "owner",
    );
    expect(reserveUnderstandingBuild).not.toHaveBeenCalled();
    noModelCall();
  });

  it("makes no model call and uses no quota when the text is unchanged and ready", async () => {
    vi.mocked(listUnderstanding).mockResolvedValue([
      {
        key: source.key,
        status: "ready",
        sourceHash: hash,
        entries,
        errorCode: null,
      },
    ]);
    expect(await buildUnderstanding(input)).toEqual({
      ok: true,
      sourceHash: hash,
      lines: 2,
      dropped: 0,
    });
    expect(reserveUnderstandingBuild).not.toHaveBeenCalled();
    noModelCall();
  });

  it.each([
    ["an older text", { status: "ready" as const, sourceHash: "b".repeat(64) }],
    ["a failed build", { status: "failed" as const, sourceHash: hash }],
  ])("builds again after %s", async (_name, row) => {
    vi.mocked(listUnderstanding).mockResolvedValue([
      { key: source.key, entries: [], errorCode: null, ...row },
    ]);
    expect(await buildUnderstanding(input)).toMatchObject({ ok: true });
    expect(buildCareerSection).toHaveBeenCalledTimes(1);
  });

  it("makes no model call at the daily limit", async () => {
    vi.mocked(reserveUnderstandingBuild).mockResolvedValue("limit");
    expect(await buildUnderstanding(input)).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_DAILY_LIMIT",
    });
    noModelCall();
  });

  it("makes no model call when the limit cannot be checked", async () => {
    vi.mocked(reserveUnderstandingBuild).mockResolvedValue("unavailable");
    expect(await buildUnderstanding(input)).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_UNAVAILABLE",
    });
    noModelCall();
  });

  it("stores a ready section and reports its size", async () => {
    expect(await buildUnderstanding(input)).toEqual({
      ok: true,
      sourceHash: hash,
      lines: 2,
      dropped: 1,
    });
    expect(buildCareerSection).toHaveBeenCalledWith(
      { kind: "evidence", sourceText: SECRET_TEXT },
      { deadline: expect.any(Number) },
    );
    const deadline = vi.mocked(buildCareerSection).mock.calls[0]![1].deadline;
    expect(deadline - Date.now()).toBeLessThanOrEqual(50_000);
    expect(saveUnderstanding).toHaveBeenCalledWith(expect.anything(), {
      userId: "owner",
      sourceKind: "evidence",
      sourceId: evidenceId,
      status: "ready",
      entries,
      sourceHash: hash,
      model: "claude-sonnet-5-6",
      version: "career-section-1",
    });
  });

  it.each([
    ["UNDERSTANDING_EMPTY", "UNDERSTANDING_EMPTY"],
    ["UNDERSTANDING_TIMEOUT", "UNDERSTANDING_TIMEOUT"],
    ["UNDERSTANDING_FAILED", "UNDERSTANDING_FAILED"],
    ["UNDERSTANDING_INVALID", "UNDERSTANDING_FAILED"],
  ] as const)("stores a %s build as failed", async (built, reported) => {
    vi.mocked(buildCareerSection).mockResolvedValue({ ok: false, code: built });
    expect(await buildUnderstanding(input)).toMatchObject({
      ok: false,
      code: reported,
    });
    expect(saveUnderstanding).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        status: "failed",
        entries: [],
        errorCode: built,
        sourceHash: hash,
      }),
    );
  });

  it.each([
    [
      "the sources cannot be read",
      () =>
        vi
          .mocked(listUnderstandingSources)
          .mockRejectedValue(new Error(SECRET_TEXT)),
    ],
    [
      "the result cannot be stored",
      () =>
        vi.mocked(saveUnderstanding).mockRejectedValue(new Error(SECRET_TEXT)),
    ],
  ])("reports unavailable when %s", async (_name, arrange) => {
    arrange();
    const result = await buildUnderstanding(input);
    expect(result).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_UNAVAILABLE",
    });
    expect(JSON.stringify(result)).not.toContain(SECRET_TEXT);
  });

  it("logs counts and codes only", async () => {
    await buildUnderstanding(input);
    vi.mocked(buildCareerSection).mockResolvedValue({
      ok: false,
      code: "UNDERSTANDING_EMPTY",
    });
    await buildUnderstanding(input);
    const logged = JSON.stringify(spyLogger.info.mock.calls);
    expect(logged).toContain("career_understanding.build");
    expect(logged).toContain('"lineCount":2');
    expect(logged).toContain('"droppedCount":1');
    expect(logged).toContain("UNDERSTANDING_EMPTY");
    for (const secret of [
      SECRET_TEXT,
      "Policy agent",
      hash,
      "I built a policy agent.",
    ])
      expect(logged).not.toContain(secret);
  });
});

describe("loadUnderstandingStatus", () => {
  it("does nothing while the flag is off", async () => {
    vi.stubEnv("CAREER_UNDERSTANDING_ENABLED", "");
    expect(await loadUnderstandingStatus()).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_DISABLED",
    });
    expect(createClient).not.toHaveBeenCalled();
  });

  it("requires a signed-in user", async () => {
    signIn(null);
    expect(await loadUnderstandingStatus()).toMatchObject({
      ok: false,
      code: "AUTH_REQUIRED",
    });
  });

  it("returns sources and stored states without any source text", async () => {
    vi.mocked(listUnderstanding).mockResolvedValue([
      {
        key: source.key,
        status: "ready",
        sourceHash: hash,
        entries,
        errorCode: null,
      },
    ]);
    const result = await loadUnderstandingStatus();
    expect(result).toEqual({
      ok: true,
      sources: [{ key: source.key, title: "Policy agent", hash }],
      rows: { [source.key]: { status: "ready", sourceHash: hash } },
    });
    expect(JSON.stringify(result)).not.toContain(SECRET_TEXT);
    expect(JSON.stringify(result)).not.toContain("I built a policy agent.");
  });

  it("reports unavailable when a read fails", async () => {
    vi.mocked(listUnderstanding).mockRejectedValue(new Error("x"));
    expect(await loadUnderstandingStatus()).toMatchObject({
      ok: false,
      code: "UNDERSTANDING_UNAVAILABLE",
    });
  });
});
