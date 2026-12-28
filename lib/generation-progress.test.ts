import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createGenerationProgress,
  generationProgressRequested,
  rewriteReason,
  workflowPhaseStep,
} from "./generation-progress";

afterEach(() => vi.unstubAllEnvs());

const lines = async (response: Response) =>
  (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((text) => JSON.parse(text) as Record<string, unknown>);
const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
const cors = { "Access-Control-Allow-Origin": "chrome-extension://abc" };

describe("generationProgressRequested", () => {
  const request = (accept?: string) =>
    new Request("https://app.test/api/extension/generate", {
      method: "POST",
      ...(accept ? { headers: { Accept: accept } } : {}),
    });

  it("needs the flag and a client that asked for progress lines", () => {
    const asking = request("application/x-ndjson, application/json");
    expect(generationProgressRequested(asking)).toBe(false);
    vi.stubEnv("GENERATION_PROGRESS_ENABLED", "true");
    expect(generationProgressRequested(asking)).toBe(true);
    expect(generationProgressRequested(request("application/json"))).toBe(
      false,
    );
    expect(generationProgressRequested(request())).toBe(false);
  });
});

describe("createGenerationProgress", () => {
  it("returns the ordinary reply, status included, when no step was reported", async () => {
    const progress = createGenerationProgress(cors);
    const reply = json({ error: "Unauthorized" }, { status: 401 });
    expect(await progress.respond(Promise.resolve(reply))).toBe(reply);
  });

  it("streams each step as it is reported, then the real reply", async () => {
    const progress = createGenerationProgress(cors);
    let finish!: (_reply: Response) => void;
    const reply = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    progress.emit({ step: "recipient" });
    const response = await progress.respond(reply);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain(
      "application/x-ndjson",
    );
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "chrome-extension://abc",
    );
    expect(response.headers.get("cache-control")).toContain("no-store");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    // The first step is readable before the request has finished.
    expect(JSON.parse(decoder.decode((await reader.read()).value))).toEqual({
      type: "progress",
      step: "recipient",
    });
    progress.emit({ step: "write" });
    progress.emit({ step: "rewrite", reason: "too_long" });
    finish(
      json(
        { success: true, body: "Hi" },
        { headers: { "X-Request-Id": "r1", "Set-Cookie": "session=secret" } },
      ),
    );
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value);
    }
    const [write, rewrite, final] = rest
      .split("\n")
      .filter(Boolean)
      .map((text) => JSON.parse(text));
    expect(write).toEqual({ type: "progress", step: "write" });
    expect(rewrite).toEqual({
      type: "progress",
      step: "rewrite",
      reason: "too_long",
    });
    expect(final.type).toBe("result");
    expect(final.status).toBe(200);
    expect(final.headers["x-request-id"]).toBe("r1");
    expect(final.headers).not.toHaveProperty("set-cookie");
    expect(JSON.parse(final.body)).toEqual({ success: true, body: "Hi" });
  });

  it("carries a failure status in the last line", async () => {
    const progress = createGenerationProgress(cors);
    progress.emit({ step: "write" });
    const response = await progress.respond(
      Promise.resolve(
        json(
          { error: "Limit", code: "WORK_BUDGET_REACHED" },
          { status: 429, headers: { "Retry-After": "60" } },
        ),
      ),
    );
    const [, final] = await lines(response);
    expect(final).toMatchObject({ type: "result", status: 429 });
    expect((final!.headers as Record<string, string>)["retry-after"]).toBe(
      "60",
    );
  });

  it("ends with a 500 result when the request throws after a step", async () => {
    const progress = createGenerationProgress(cors);
    progress.emit({ step: "write" });
    const response = await progress.respond(
      Promise.reject(new Error("secret detail")),
    );
    const text = await response.text();
    expect(text).not.toContain("secret detail");
    expect(JSON.parse(text.trim().split("\n").at(-1)!)).toMatchObject({
      type: "result",
      status: 500,
    });
  });

  it("still rejects when the request throws before any step", async () => {
    const progress = createGenerationProgress(cors);
    await expect(
      progress.respond(Promise.reject(new Error("boom"))),
    ).rejects.toThrow("boom");
  });

  it("does not repeat a step reported twice in a row", async () => {
    const progress = createGenerationProgress(cors);
    progress.emit({ step: "check" });
    progress.emit({ step: "check" });
    const response = await progress.respond(Promise.resolve(json({})));
    expect((await lines(response)).map(({ type }) => type)).toEqual([
      "progress",
      "result",
    ]);
  });

  it("keeps working after the client stops reading", async () => {
    const progress = createGenerationProgress(cors);
    progress.emit({ step: "write" });
    let finish!: (_reply: Response) => void;
    const response = await progress.respond(
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
    );
    await response.body!.cancel();
    expect(() => progress.emit({ step: "check" })).not.toThrow();
    finish(json({ success: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("step and reason codes", () => {
  it("maps workflow calls to the steps a user is shown", () => {
    expect(workflowPhaseStep("writer")).toBe("write");
    expect(workflowPhaseStep("verifier")).toBe("check");
    expect(workflowPhaseStep("repair")).toBe("rewrite");
    expect(workflowPhaseStep("reverify")).toBe("recheck");
    // Application answers use their own phase names.
    expect(workflowPhaseStep("judge")).toBe("check");
    expect(workflowPhaseStep("shorten")).toBe("shorten");
    expect(workflowPhaseStep("rejudge")).toBe("recheck");
    expect(workflowPhaseStep("something_else")).toBeUndefined();
  });

  it("gives one plain reason for a rewrite", () => {
    expect(rewriteReason(["claim_unsupported", "relevance_weak"])).toBe(
      "unsupported",
    );
    expect(rewriteReason(["over_limit"])).toBe("too_long");
    expect(rewriteReason(["irrelevant", "better_claims"])).toBe("closer_claim");
    expect(rewriteReason(["uncited_sentence"])).toBe("format");
    expect(rewriteReason([])).toBe("format");
  });
});
