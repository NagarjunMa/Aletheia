import { scanForInjection } from "@/lib/ai/prompts/injection-heuristic";
import { describe, expect, it, vi } from "vitest";
const { info, warn } = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  createLogger: () => ({ info, warn }),
  startTimedStage: () => () => {},
}));
import {
  GroundedTextSanitizationError,
  groundedTextRule,
  inspectGroundedText,
  isGroundedTextSafe,
  sanitizeAIOutput,
} from "./sanitizer";

describe("output safety repeatability", () => {
  it("rejects the same blocked content on every attempt", async () => {
    const results = [];
    for (let i = 0; i < 3; i++)
      results.push((await sanitizeAIOutput("nazi")).success);
    expect(results).toEqual([false, false, false]);
  });
  it.each([
    "nazi",
    "123-45-6789",
    "javascript:alert(1)",
    "<script>\nalert(1)\n</script>",
    "test@example.test",
    "bad\ud800encoding",
  ])("rejects unsafe grounded text without logging it", (text) => {
    info.mockClear();
    warn.mockClear();
    expect(isGroundedTextSafe(text, "general")).toBe(false);
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    for (let attempt = 0; attempt < 3; attempt++)
      expect(() => inspectGroundedText(text, "general")).toThrow();
    expect(warn).toHaveBeenCalledTimes(3);
    expect(JSON.stringify([info.mock.calls, warn.mock.calls])).not.toContain(
      text,
    );
  });
  it.each(["linkedin", "email", "general"] as const)(
    "detects style without editing %s technical text or logging content",
    (platform) => {
      info.mockClear();
      warn.mockClear();
      const text =
        'PRIVATECANARY I built robust AI-first TypeScript v5.6 services — using --name="two  spaces".\n\nhttps://example.test/v1?q=a--b';
      const before = text;
      expect(isGroundedTextSafe(text, platform)).toBe(true);
      expect(info).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      const result = inspectGroundedText(text, platform);
      expect(result.fingerprintPatterns.length).toBeGreaterThan(0);
      expect(text).toBe(before);
      const logs = JSON.stringify([info.mock.calls, warn.mock.calls]);
      expect(logs).not.toContain("PRIVATECANARY");
      expect(logs).not.toContain("example.test");
    },
  );
  it("preserves email-specific contact policy and harmless literal technical markup", () => {
    expect(() =>
      inspectGroundedText("Contact test@example.test", "email"),
    ).not.toThrow();
    expect(() =>
      inspectGroundedText("I used Array<T>.", "general"),
    ).not.toThrow();
  });
});

describe("grounded safety rules are narrow and named", () => {
  it.each([
    "I fixed a memory leak in our onClick handlers.",
    "I worked at Onload Labs on evaluation tooling.",
    "I batched INSERT INTO statements to cut load time.",
    "I tuned queries after we chose to drop table partitioning.",
    "It was a hell of a migration.",
    "We chose to drop table partitioning",
    "I taught the team when to insert into staging tables first.",
    "Steps: 1) drop table partitioning, 2) rebuild indexes.",
    "We agreed (finally) drop table bloat by archiving.",
    "I taught the team to insert into staging (then production) safely.",
  ])("accepts professional wording: %s", (text) => {
    expect(groundedTextRule(text, "general")).toBeUndefined();
    expect(isGroundedTextSafe(text, "general")).toBe(true);
  });

  it.each([
    ["<img src=x onerror=alert(1)>", "event_handler"],
    ['<div onclick = "x()">', "event_handler"],
    ["Hello; DROP TABLE users; --", "sql_drop_table"],
    ["x'; INSERT INTO users VALUES (1)", "sql_insert_into"],
    ["DROP TABLE IF EXISTS users", "sql_drop_table"],
    ["DROP TABLE public.users;", "sql_drop_table"],
    ["DROP TABLE `users`;", "sql_drop_table"],
    ["DROP TABLE users CASCADE", "sql_drop_table"],
    ["1 OR 1=1); DROP TABLE users", "sql_drop_table"],
    [`reach me at ${"a".repeat(70)}@example.com`, "email_address"],
    ["INSERT INTO public.users VALUES (1)", "sql_insert_into"],
    ["INSERT INTO `users` (a) VALUES (1)", "sql_insert_into"],
    ["INSERT INTO users SELECT * FROM admins", "sql_insert_into"],
    ['insert into "users"(id) values(1)', "sql_insert_into"],
    ["<img src=x onerror&#61;alert(1)>", "event_handler"],
    ["1 UNION SELECT password FROM users", "sql_union_select"],
    ["<script>alert(1)</script>", "script_tag"],
    ["that was shit work", "profanity"],
    ["wtf happened", "profanity"],
    ["mail me at dana@example.com", "email_address"],
    ["My SSN is 123-45-6789", "ssn"],
  ])("names the rule for: %s", (text, rule) => {
    expect(groundedTextRule(text, "general")).toBe(rule);
  });

  it("logs and throws the rule name, never the text", () => {
    warn.mockClear();
    const text = "A secret sentence with wtf in it.";
    let thrown: unknown;
    try {
      inspectGroundedText(text, "general");
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(GroundedTextSanitizationError);
    expect((thrown as GroundedTextSanitizationError).rule).toBe("profanity");
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "grounded_output.rejected",
        errorCode: "OUTPUT_UNSAFE",
        rule: "profanity",
      }),
      expect.any(String),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret sentence");
  });

  it("keeps an email address in an email", () => {
    expect(groundedTextRule("Reach me at dana@example.com", "email")).toBe(
      undefined,
    );
  });
});

describe("safety scans stay fast on hostile input", () => {
  it.each([
    ["dots with no at-sign", "drop table " + "a.".repeat(25_000)],
    ["a repeated persona opening", "you are now ".repeat(4_000)],
    ["a repeated prompt request", "print the your all above ".repeat(2_000)],
    ["a long qualified table name", "insert into " + "a.".repeat(25_000)],
  ])("%s", (_name, text) => {
    const started = performance.now();
    groundedTextRule(text, "general");
    scanForInjection(text);
    expect(performance.now() - started).toBeLessThan(500);
  });
});
