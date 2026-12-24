import { afterEach, describe, expect, it, vi } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class Client {
    messages = { create };
  }
  return { ...actual, default: Object.assign(Client, actual.default) };
});
vi.mock("@/lib/provider-attempt-timing", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/provider-attempt-timing")>()),
  observeAnthropicAttempts: vi.fn(),
}));

import { understoodJudgeTool } from "@/modules/grounding/application/understood-answer";
import {
  ANSWER_JUDGE_MODEL,
  ANSWER_WRITER_MODEL,
  UNDERSTANDING_MODEL,
  createUnderstoodMessage,
} from "./anthropic.repository";

const call = {
  model: ANSWER_JUDGE_MODEL,
  system: "system",
  content: "content",
  maxTokens: 1_000,
  timeout: 20_000,
  signal: new AbortController().signal,
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as never,
};

afterEach(() => {
  vi.unstubAllEnvs();
  create.mockReset();
});

describe("createUnderstoodMessage", () => {
  it("offers the tool without forcing it and sends no temperature", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    create.mockResolvedValue({ content: [] });
    await createUnderstoodMessage({ ...call, tool: understoodJudgeTool });
    const [params, options] = create.mock.calls[0]!;
    expect(params).toEqual({
      model: "claude-sonnet-5-6",
      max_tokens: 1_000,
      system: "system",
      messages: [{ role: "user", content: "content" }],
      tools: [understoodJudgeTool],
    });
    expect(options).toEqual({ timeout: 20_000, signal: call.signal });
  });

  it("sends no tools for the writer", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    create.mockResolvedValue({ content: [] });
    await createUnderstoodMessage(call);
    expect(create.mock.calls[0]![0]).not.toHaveProperty("tools");
  });

  it("fails clearly without an API key", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await expect(createUnderstoodMessage(call)).rejects.toThrow(
      "ANTHROPIC_API_KEY environment variable is not set",
    );
    expect(create).not.toHaveBeenCalled();
  });

  it("uses the models the measurement chose", () => {
    expect([
      UNDERSTANDING_MODEL,
      ANSWER_WRITER_MODEL,
      ANSWER_JUDGE_MODEL,
    ]).toEqual(["claude-sonnet-5-6", "claude-sonnet-5-6", "claude-sonnet-5-6"]);
  });
});
