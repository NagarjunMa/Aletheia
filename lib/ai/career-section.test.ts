import { describe, expect, it, vi } from "vitest";
import { buildCareerSection } from "./career-section";

const SOURCE =
  "Backend Engineer | Keelworks | Jul 2024 – Jun 2025\nBuilt the core backend for a volunteer system serving 2,000+ volunteers, collaborating with database engineers.";

const tool = (name: string, input: unknown, stop = "tool_use") => ({
  stop_reason: stop,
  content: [{ type: "tool_use", name, input }],
});
const section = (entries: unknown) =>
  tool("return_career_section", { entries });
const verdict = (unsupported: unknown) =>
  tool("return_unsupported_lines", { unsupported });

function client(...replies: unknown[]) {
  const create = vi.fn();
  for (const reply of replies) create.mockResolvedValueOnce(reply);
  return { messages: { create } };
}
const run = (c: ReturnType<typeof client>, deadline = Date.now() + 50_000) =>
  buildCareerSection(
    { kind: "resume", sourceText: SOURCE },
    { client: c as never, deadline },
  );

const entry = (lines: string[]) => [
  { heading: "Backend Engineer | Keelworks", lines },
];

describe("buildCareerSection", () => {
  it("drops the lines the verifier rejects and keeps the rest", async () => {
    const c = client(
      section(
        entry(["I built the core backend.", "I owned the whole platform."]),
      ),
      verdict(["e1l2"]),
    );
    expect(await run(c)).toEqual({
      ok: true,
      entries: entry(["I built the core backend."]),
      dropped: 1,
    });
    expect(c.messages.create).toHaveBeenCalledTimes(2);
  });

  it("never forces a tool call or sets a temperature, and bounds each request", async () => {
    const c = client(
      section(entry(["I built the core backend."])),
      verdict([]),
    );
    await run(c);
    for (const [params, options] of c.messages.create.mock.calls) {
      expect(params.tool_choice).toBeUndefined();
      expect(params.temperature).toBeUndefined();
      expect(params.model).toBe("claude-sonnet-5-6");
      expect(options.timeout).toBeGreaterThan(0);
      expect(options.timeout).toBeLessThanOrEqual(35_000);
    }
  });

  it("fails when every line is rejected", async () => {
    const c = client(
      section(entry(["I owned the platform."])),
      verdict(["e1l1"]),
    );
    expect(await run(c)).toEqual({ ok: false, code: "UNDERSTANDING_EMPTY" });
  });

  it("fails without verifying when too little time is left", async () => {
    const c = client(section(entry(["I built the core backend."])));
    expect(await run(c, Date.now() + 5_000)).toEqual({
      ok: false,
      code: "UNDERSTANDING_TIMEOUT",
    });
    expect(c.messages.create).toHaveBeenCalledTimes(1);
  });

  it("fails without any request when the deadline has passed", async () => {
    const c = client();
    expect(await run(c, Date.now() - 1)).toEqual({
      ok: false,
      code: "UNDERSTANDING_TIMEOUT",
    });
    expect(c.messages.create).not.toHaveBeenCalled();
  });

  it.each([
    [
      "no tool call",
      { stop_reason: "end_turn", content: [{ type: "text", text: "Here." }] },
    ],
    ["a wrong shape", section([{ heading: "x" }])],
    [
      "a cut-off reply",
      tool(
        "return_career_section",
        { entries: entry(["I built it."]) },
        "max_tokens",
      ),
    ],
    ["no entries", section([])],
  ])("fails on a build reply with %s", async (_name, reply) => {
    const c = client(reply);
    expect(await run(c)).toEqual({ ok: false, code: "UNDERSTANDING_INVALID" });
    expect(c.messages.create).toHaveBeenCalledTimes(1);
  });

  it("never treats a missing verdict as a pass", async () => {
    const c = client(section(entry(["I built the core backend."])), {
      stop_reason: "end_turn",
      content: [{ type: "text", text: "All fine." }],
    });
    expect(await run(c)).toEqual({ ok: false, code: "UNDERSTANDING_FAILED" });
  });

  it("fails when a request throws", async () => {
    const c = client();
    c.messages.create.mockRejectedValueOnce(new Error("provider text"));
    expect(await run(c)).toEqual({ ok: false, code: "UNDERSTANDING_FAILED" });
  });

  it("ignores verifier ids that name no line", async () => {
    const c = client(
      section(entry(["I built the core backend."])),
      verdict(["e9l9", "x"]),
    );
    expect(await run(c)).toEqual({
      ok: true,
      entries: entry(["I built the core backend."]),
      dropped: 0,
    });
  });

  it("drops a line with a number the source does not contain, whatever the verifier says", async () => {
    const c = client(
      section(
        entry(["I served 5,000 volunteers.", "I served 2,000+ volunteers."]),
      ),
      verdict([]),
    );
    expect(await run(c)).toEqual({
      ok: true,
      entries: entry(["I served 2,000+ volunteers."]),
      dropped: 1,
    });
    // The rejected line is not sent to the verifier.
    expect(
      c.messages.create.mock.calls[1]![0].messages[0].content,
    ).not.toContain("5,000");
  });

  it("keeps a section within the size the database accepts", async () => {
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const word = (n: number) =>
      letters[n % 26]! + letters[Math.floor(n / 26) % 26]!;
    const entries = Array.from({ length: 60 }, (_, e) => ({
      heading: `Role ${word(e)}`,
      lines: Array.from(
        { length: 14 },
        (_, l) =>
          `I built the ${word(e)} ${word(l)} service and kept the ledger checks, alerts and reports for the finance team working well.`,
      ),
    }));
    const c = client(section(entries), verdict([]));
    const result = await run(c);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(JSON.stringify(result.entries).length).toBeLessThanOrEqual(24_000);
      expect(result.entries.length).toBeGreaterThan(0);
      expect(result.dropped).toBeGreaterThan(0);
    }
  });

  it("drops unsafe lines and trims and de-duplicates the rest", async () => {
    const c = client(
      section(
        entry([
          "  I built the core backend.  ",
          "I built the core backend.",
          "",
        ]),
      ),
      verdict([]),
    );
    expect(await run(c)).toEqual({
      ok: true,
      entries: entry(["I built the core backend."]),
      dropped: 0,
    });
  });
});
