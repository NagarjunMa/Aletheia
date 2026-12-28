import { describe, expect, it, vi } from "vitest";

import {
  PROGRESS_ACCEPT,
  progressEvent,
  readGenerationStream,
} from "./generation-stream.js";

/** A streamed reply whose chunks are split wherever the test says. */
function streamed(
  chunks: string[],
  type = "application/x-ndjson; charset=utf-8",
) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      },
    }),
    { status: 200, headers: { "Content-Type": type } },
  );
}
const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const result = (status: number, body: unknown, headers = {}) =>
  line({ type: "result", status, headers, body: JSON.stringify(body) });

describe("readGenerationStream", () => {
  it("returns an ordinary reply untouched", async () => {
    const plain = new Response('{"success":true}', {
      headers: { "Content-Type": "application/json" },
    });
    const onProgress = vi.fn();
    expect(await readGenerationStream(plain, onProgress)).toBe(plain);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("reports each step in order and rebuilds the real reply", async () => {
    const onProgress = vi.fn();
    const text =
      line({ type: "progress", step: "write" }) +
      line({ type: "progress", step: "check" }) +
      result(
        200,
        { success: true, body: "Hi" },
        {
          "x-request-id": "abc",
          "x-ratelimit-remaining": "7",
        },
      );
    // Split mid-line and mid-character to prove the reader joins chunks.
    const reply = await readGenerationStream(
      streamed([text.slice(0, 17), text.slice(17, 60), text.slice(60)]),
      onProgress,
    );
    expect(onProgress.mock.calls.map(([event]) => event.step)).toEqual([
      "write",
      "check",
    ]);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("x-request-id")).toBe("abc");
    expect(reply.headers.get("x-ratelimit-remaining")).toBe("7");
    expect(await reply.json()).toEqual({ success: true, body: "Hi" });
  });

  it("carries a failure status that the stream itself could not", async () => {
    const reply = await readGenerationStream(
      streamed([
        line({ type: "progress", step: "write" }),
        result(
          429,
          { error: "Limit reached", code: "WORK_BUDGET_REACHED" },
          {
            "retry-after": "60",
          },
        ),
      ]),
      vi.fn(),
    );
    expect(reply.ok).toBe(false);
    expect(reply.status).toBe(429);
    expect(reply.headers.get("Retry-After")).toBe("60");
    expect((await reply.json()).code).toBe("WORK_BUDGET_REACHED");
  });

  it("answers 502 when the stream ends without a result", async () => {
    const reply = await readGenerationStream(
      streamed([line({ type: "progress", step: "write" })]),
      vi.fn(),
    );
    expect(reply.status).toBe(502);
    expect((await reply.json()).code).toBe("GENERATION_INTERRUPTED");
  });

  it("ignores lines it does not know and a progress handler that throws", async () => {
    const onProgress = vi.fn(() => {
      throw new Error("popup closed");
    });
    const reply = await readGenerationStream(
      streamed([
        "not json\n",
        line({ type: "progress", step: "delete_everything" }),
        line({ type: "note", text: "hello" }),
        line({ type: "progress", step: "check" }),
        result(200, { success: true }),
      ]),
      onProgress,
    );
    expect(onProgress).toHaveBeenCalledTimes(1);
    expect(reply.status).toBe(200);
  });

  it("rejects a malformed result line", async () => {
    const reply = await readGenerationStream(
      streamed([line({ type: "result", status: 9000, body: "{}" })]),
      vi.fn(),
    );
    expect(reply.status).toBe(502);
  });
});

describe("progressEvent", () => {
  it("passes only known codes and never free text", () => {
    expect(
      progressEvent({
        type: "progress",
        step: "rewrite",
        reason: "too_long",
        label: "<b>anything</b>",
      }),
    ).toEqual({ step: "rewrite", reason: "too_long" });
    expect(
      progressEvent({ type: "progress", step: "rewrite", reason: "be evil" }),
    ).toEqual({ step: "rewrite" });
    expect(
      progressEvent({ type: "progress", step: "company", outcome: "used" }),
    ).toEqual({ step: "company", outcome: "used" });
    expect(progressEvent({ type: "progress", step: "nope" })).toBeUndefined();
    expect(progressEvent({ type: "result", step: "write" })).toBeUndefined();
    expect(progressEvent(null)).toBeUndefined();
  });
});

it("asks for progress lines and still accepts plain JSON", () => {
  expect(PROGRESS_ACCEPT).toBe("application/x-ndjson, application/json");
});
