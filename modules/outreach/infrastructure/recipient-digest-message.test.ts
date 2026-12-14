import { afterEach, expect, it, vi } from "vitest";

const { transport } = vi.hoisted(() => ({ transport: vi.fn() }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  return {
    ...actual,
    default: class extends actual.default {
      constructor(options: ConstructorParameters<typeof actual.default>[0]) {
        super({ ...options, fetch: transport });
      }
    },
  };
});
import { createLogger } from "@/lib/logger";
import { recipientDigestTool } from "@/modules/grounding/application/recipient-digest";
import {
  CLAUDE_MODEL,
  DIGEST_MODEL,
  createRecipientDigestMessage,
} from "./anthropic.repository";

afterEach(() => {
  vi.unstubAllEnvs();
  transport.mockReset();
});

it("sends one strict, forced digest tool call to the digest model without sampling overrides", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "synthetic-test-key");
  transport.mockResolvedValue(
    new Response(
      JSON.stringify({
        id: "msg",
        type: "message",
        role: "assistant",
        model: DIGEST_MODEL,
        stop_reason: "tool_use",
        content: [],
        usage: { input_tokens: 1, output_tokens: 1 },
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  const signal = new AbortController().signal;
  await createRecipientDigestMessage({
    system: "synthetic system",
    userPrompt: "<profile>\nsynthetic\n</profile>",
    tool: recipientDigestTool,
    signal,
    timeout: 5_000,
    logger: createLogger("digest-message-test"),
  });
  expect(transport).toHaveBeenCalledOnce();
  const body = JSON.parse(transport.mock.calls[0]![1].body as string);
  expect(DIGEST_MODEL).toBe("claude-haiku-5-5");
  expect(DIGEST_MODEL).not.toBe(CLAUDE_MODEL);
  expect(body).toMatchObject({
    model: DIGEST_MODEL,
    max_tokens: 2500,
    system: "synthetic system",
    messages: [{ role: "user", content: "<profile>\nsynthetic\n</profile>" }],
    tool_choice: { type: "tool", name: "return_recipient_digest" },
    thinking: { type: "disabled" },
  });
  expect(body.tools).toHaveLength(1);
  expect(body.tools[0]).toMatchObject({
    name: "return_recipient_digest",
    strict: true,
  });
  expect(body).not.toHaveProperty("temperature");
  expect(body).not.toHaveProperty("top_p");
  expect(body).not.toHaveProperty("top_k");
});
