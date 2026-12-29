import { afterEach, describe, expect, it, vi } from "vitest";
import {
  candidateEvidenceInputSchema,
  candidateProfileInputSchema,
} from "@/lib/candidate-profile/schema";
import { CitedNoteUnsupportedError } from "./cited-note-workflow";
import type { CitedAnswerCall } from "./cited-answer-workflow";
import { citedEmailApplies, runCitedEmail } from "./cited-email-workflow";
import { EMAIL_PLACEHOLDER } from "./cited-email";
import {
  collectReviewedEvidence,
  personalSources,
  recheckReviewedEvidence,
  ReviewedDraftGap,
} from "./reviewed-draft";
import { AtomicClaimValidationError } from "./validate-atomic-claims";

// All data is invented. No test reaches a provider.
const JOB =
  "Northwind builds AI agents for finance teams.\nProficient in SQL.\nExperience with LLMs.";
const PROFILE = "Cal Carlisle\nHead of Engineering at Northwind";
const SQL =
  "I wrote SQL checks that compare nightly ledger loads with bank files in a three-month pilot.";
const AGENT = "I built a prototype support agent in Python.";
const MOTIVATION =
  "I want to work close to customers and own problems end to end.";
const OPENING = "Northwind builds AI agents for finance teams.";
const CLOSING =
  "I would be grateful for the chance to help your team build AI agents for finance teams.";

function evidenceOf() {
  const entry = (id: string, title: string, statement: string) => ({
    ...candidateEvidenceInputSchema.parse({
      title,
      kind: "technical_project",
      actions: "I worked on it.",
      confirmed: true,
    }),
    id,
    approvedClaims: [
      {
        id: `${id}-claim`,
        shortId: `${id}-short`,
        kind: "action" as const,
        statement,
      },
    ],
  });
  const candidate = {
    identity: { fullName: "Dana Sample", linkedinUrl: "" },
    profile: candidateProfileInputSchema.parse({
      startupMotivation: MOTIVATION,
    }),
    resume: { text: "", source: "none" as const },
    confirmedEvidence: [
      entry("ledger", "Ledger checks", SQL),
      entry("agent", "Support agent", AGENT),
    ],
  };
  return {
    ...collectReviewedEvidence(candidate),
    personal: personalSources(candidate),
    recheck: vi.fn(recheckReviewedEvidence(async () => candidate)),
  };
}

const usage = { input_tokens: 10, output_tokens: 5 };
type Line = { text: string; cite?: string | string[] };
const say = (text: string, cite: string | string[] = text): Line => ({
  text,
  cite,
});
type Part =
  | { opening: Line[] }
  | { pointer: string; lines: Line[] }
  | { closing: Line[] }
  | { raw: string };
const write =
  (...parts: Part[]) =>
  (call: CitedAnswerCall) => {
    const documents = (
      call.content as { type: string; source?: { data: string } }[]
    ).filter(({ type }) => type === "document");
    const plain = (text: string) => ({ type: "text", text, citations: null });
    const lines = (items: Line[]) =>
      items.map(({ text, cite }) => ({
        type: "text",
        text: `${text} `,
        citations: cite
          ? [cite].flat().map((quote) => ({
              type: "char_location",
              cited_text: quote,
              document_index: documents.findIndex(({ source }) =>
                source!.data.includes(quote),
              ),
            }))
          : null,
      }));
    return {
      stop_reason: "end_turn",
      usage,
      content: parts.flatMap((part) =>
        "raw" in part
          ? [plain(part.raw)]
          : "opening" in part
            ? [
                plain("<opening>"),
                ...lines(part.opening),
                plain("</opening>\n"),
              ]
            : "pointer" in part
              ? [
                  plain(`<pointer requirement="${part.pointer}">`),
                  ...lines(part.lines),
                  plain("</pointer>\n"),
                ]
              : [
                  plain("<closing>"),
                  ...lines(part.closing),
                  plain("</closing>"),
                ],
      ),
    };
  };
const judge =
  (sentences: Record<number, object> = {}, extra: object = {}) =>
  (call: CitedAnswerCall) => ({
    stop_reason: "tool_use",
    usage,
    content: [
      {
        type: "tool_use",
        name: "return_answer_judgements",
        input: {
          answers: [
            {
              id: "q1",
              sentences: [
                ...String(call.content).matchAll(/<sentence index="(\d+)">/gu),
              ].map(([, index]) => ({
                index: Number(index),
                limits: [],
                verdict: "supported",
                reason: "",
                missingQualifier: null,
                ...sentences[Number(index)],
              })),
              answered: "full",
              missingParts: [],
              padded: false,
              openingTrue: true,
              closeness: 5,
              ...extra,
            },
          ],
        },
      },
    ],
  });

const good = write(
  { opening: [say(OPENING)] },
  { pointer: "Proficient in SQL", lines: [say(SQL)] },
  { pointer: "Experience with LLMs", lines: [say(AGENT)] },
  { closing: [say(CLOSING, "Northwind builds AI agents for finance teams.")] },
);

type Reply = (_call: CitedAnswerCall) => unknown;
function run(
  replies: Reply[],
  options: {
    category?: "cold_email" | "linkedin_inmail";
    signature?: string;
    jobDescription?: string;
    company?: string;
    words?: { minimum: number; maximum: number };
  } = {},
) {
  const calls: CitedAnswerCall[] = [];
  const info = vi.fn();
  const evidence = evidenceOf();
  const result = runCitedEmail({
    category: options.category ?? "cold_email",
    jobDescription: options.jobDescription ?? JOB,
    ...(options.company ? { company: options.company } : {}),
    recipient: PROFILE,
    recipientFirstName: "Cal",
    words: options.words ?? { minimum: 40, maximum: 185 },
    signature: options.signature ?? "Best,\nDana Sample",
    evidence,
    writerTokens: 1_500,
    deadline: performance.now() + 45_000,
    logger: { info, warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    admit: async () => ({ allowed: true }) as never,
    provider: async (call) => {
      calls.push(call);
      const reply = replies[calls.length - 1];
      if (!reply) throw new Error("unexpected provider call");
      return reply(call) as never;
    },
  });
  return { result, calls, info, evidence };
}

describe("cited first emails", () => {
  it("frames the three parts with the server's greeting, pointers, question and signature", async () => {
    const { result, calls, evidence } = run([good, judge()]);
    const [draft] = (await result).drafts;
    expect(draft!.subject).toBe("A brief introduction");
    expect(draft!.body).toBe(
      [
        "Hi Cal,",
        OPENING,
        `- Proficient in SQL: ${SQL}\n- Experience with LLMs: ${AGENT}`,
        CLOSING,
        "Would you be open to a brief chat?",
        "Best,\nDana Sample",
      ].join("\n\n"),
    );
    expect(calls).toHaveLength(2);
    // The judge sees each pointer as one line, with the requirement quoted from the job.
    const prompt = String(calls[1]!.content);
    expect(prompt).toContain(`<text>Proficient in SQL: ${SQL}</text>`);
    expect(prompt).toContain(
      '<citation owner="job">Proficient in SQL</citation>',
    );
    expect(calls[1]!.system).toMatch(/first email/u);
    expect(evidence.recheck).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ content: SQL })]),
      [draft!.body],
      expect.anything(),
    );
  });

  it("leaves the signature out of InMail", async () => {
    const { result } = run([good, judge()], {
      category: "linkedin_inmail",
      words: { minimum: 30, maximum: 120 },
    });
    expect((await result).drafts[0]!.body).not.toContain("Dana Sample");
  });

  it("drops a filler sentence that cites nothing, and judges what is left", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      {
        closing: [
          { text: "That work above is what I bring." },
          say(CLOSING, OPENING),
        ],
      },
    );
    const { result, calls } = run([reply, judge()]);
    expect((await result).drafts[0]!.body).not.toContain("work above");
    expect(calls).toHaveLength(2);
  });

  it("drops a bad pointer and keeps the good ones, without a rewrite", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      { pointer: "Ten years of Rust", lines: [say(AGENT)] },
      { pointer: "Experience with LLMs", lines: [say(MOTIVATION)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, calls } = run([reply, judge()]);
    const { body } = (await result).drafts[0]!;
    expect(body).toContain(`- Proficient in SQL: ${SQL}`);
    expect(body).not.toMatch(/Rust|Experience with LLMs/u);
    expect(calls).toHaveLength(2);
  });

  it("asks for an opening about the company only, and judges summaries fairly", async () => {
    const { result, calls } = run([good, judge()]);
    await result;
    expect(JSON.stringify(calls[0]!.content)).toContain("I am writing because");
    expect(calls[1]!.system).toMatch(
      /It may leave out details, numbers and scope/u,
    );
    expect(calls[1]!.system).toMatch(
      /fits, matches or is what they have been focusing on is unsupported/u,
    );
  });

  it("drops a pointer that repeats a requirement", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      { pointer: "Proficient in SQL", lines: [say(AGENT)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result } = run([reply, judge()]);
    expect((await result).drafts[0]!.body.match(/^- /gmu)).toHaveLength(1);
  });

  it("writes plain bullets without labels when there is no job description", async () => {
    const reply = write(
      {
        opening: [
          say(
            "I am writing because you lead engineering at Northwind.",
            "Head of Engineering at Northwind",
          ),
        ],
      },
      { pointer: "", lines: [say(SQL)] },
      { pointer: "Head of Engineering", lines: [say(AGENT)] },
      { closing: [say(CLOSING, "Head of Engineering at Northwind")] },
    );
    const { result } = run([reply, judge()], { jobDescription: "" });
    const { body } = (await result).drafts[0]!;
    expect(body).toContain(`- ${SQL}\n- ${AGENT}`);
    expect(body).not.toContain("Head of Engineering:");
  });

  it("cites the company's website text and leaves a line for the sender's own idea", async () => {
    const BUILDS = "Northwind reconciles bank files for finance teams.";
    const reply = write(
      { opening: [say(`I am writing because ${BUILDS}`, BUILDS)] },
      { pointer: "", lines: [say(SQL)] },
      {
        closing: [
          say(
            "I would be grateful for the chance to help with reconciling bank files.",
            BUILDS,
          ),
        ],
      },
    );
    const { result, calls, info } = run([reply, judge()], {
      jobDescription: "",
      company: `Northwind\n${BUILDS}`,
    });
    const { body, claims } = (await result).drafts[0]!;
    expect(body).toContain(`- ${SQL}`);
    expect(body).toContain(
      `reconciling bank files.\n\n${EMAIL_PLACEHOLDER}\n\nWould you be open to a brief chat?`,
    );
    expect(claims.some(({ text }) => text.includes("["))).toBe(false);
    const content = calls[0]!.content as {
      type: string;
      title?: string;
      text?: string;
    }[];
    expect(content.map(({ title }) => title)).toContain("company");
    expect(content.map(({ title }) => title)).not.toContain("job");
    expect(content.find(({ type }) => type === "text")!.text).toContain(
      "Never say the company is hiring",
    );
    expect(String(calls[1]!.content)).not.toContain(EMAIL_PLACEHOLDER);
    expect(
      info.mock.calls.some(([fields]) =>
        (fields as { reasonCodes?: string[] }).reasonCodes?.includes(
          "placeholder_added",
        ),
      ),
    ).toBe(true);
  });

  it("records which rule left a pointer out of a message that was still sent", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      // The candidate's own words are not an approved claim, so this pointer is left out.
      { pointer: "Experience with LLMs", lines: [say(MOTIVATION)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, info } = run([reply, judge()]);
    const { body } = (await result).drafts[0]!;
    expect(body.match(/^- /gmu)).toHaveLength(1);
    expect(
      info.mock.calls.flatMap(
        ([fields]) => (fields as { reasonCodes?: string[] }).reasonCodes ?? [],
      ),
    ).toContain("pointer_dropped:pointer_claim");
  });

  it("names the safety rule when a message is refused as unsafe", async () => {
    const rude = write(
      { opening: [say("Northwind builds damn good AI agents.", OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, info } = run([rude, rude]);
    await expect(result).rejects.toBeInstanceOf(AtomicClaimValidationError);
    const codes = info.mock.calls.flatMap(
      ([fields]) => (fields as { reasonCodes?: string[] }).reasonCodes ?? [],
    );
    expect(codes).toContain("unsafe_output:sanitizer:profanity");
    expect(JSON.stringify(info.mock.calls)).not.toContain("damn");
  });

  it("ignores company text when there is a job description", async () => {
    const { result, calls } = run([good, judge()], {
      company: "Northwind reconciles bank files for finance teams.",
    });
    expect((await result).drafts[0]!.body).not.toContain(EMAIL_PLACEHOLDER);
    expect(
      (calls[0]!.content as { title?: string }[]).map(({ title }) => title),
    ).not.toContain("company");
  });

  it("keeps at most two pointers in InMail and asks for a fixed closing", async () => {
    const three = write(
      { opening: [say(OPENING)] },
      { pointer: "Proficient in SQL", lines: [say(SQL)] },
      { pointer: "Experience with LLMs", lines: [say(AGENT)] },
      { pointer: "AI agents for finance teams", lines: [say(MOTIVATION, SQL)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, calls } = run([three, judge()], {
      category: "linkedin_inmail",
      signature: "",
      words: { minimum: 20, maximum: 120 },
    });
    expect((await result).drafts[0]!.body.match(/^- /gmu)).toHaveLength(2);
    const instructions = JSON.stringify(calls[0]!.content);
    expect(instructions).toContain("One to 2 <pointer");
    expect(instructions).toContain("at most 30 words, in exactly this shape");
    expect(instructions).toContain(
      "I would be grateful for the chance to help with",
    );
    expect(calls[1]!.system).toMatch(/I bring <skills>/u);
    expect(calls[1]!.system).toMatch(
      /listing skills from different projects side by side is not combining them/u,
    );
    expect(calls[1]!.system).toMatch(/Repeating another sentence is padding/u);
    expect(instructions).toContain("Never restate a claim");
    expect(instructions).toContain("keeping words like prototype or pilot");
  });

  it("drops the last pointer when the message is too long", async () => {
    const { result, calls } = run([good, judge()], {
      category: "linkedin_inmail",
      signature: "",
      words: { minimum: 20, maximum: 62 },
    });
    const { body } = (await result).drafts[0]!;
    expect(body).toContain("Proficient in SQL");
    expect(body).not.toContain("Experience with LLMs");
    expect(calls).toHaveLength(2);
  });

  it("lists every problem in one rewrite", async () => {
    const bad = write(
      { opening: [say(OPENING)] },
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, calls } = run([bad, good, judge()], {
      words: { minimum: 40, maximum: 45 },
    });
    await result.catch(() => undefined);
    const fixes = JSON.stringify(calls[1]!.content);
    expect(fixes).toContain("pointer_requirement");
  });

  it.each([
    [
      "a requirement the job never states",
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      "pointer_requirement",
    ],
    [
      "a reworded claim",
      {
        pointer: "Proficient in SQL",
        lines: [say("I write SQL checks for ledger loads.", SQL)],
      },
      "claim_reworded",
    ],
    [
      "a pointer citing the job",
      {
        pointer: "Proficient in SQL",
        lines: [say("Proficient in SQL is my strength.", "Proficient in SQL.")],
      },
      "pointer_claim",
    ],
  ])(
    "rewrites a pointer with %s before paying for a judge",
    async (_name, pointer, failure) => {
      const bad = write({ opening: [say(OPENING)] }, pointer as Part, {
        closing: [say(CLOSING, OPENING)],
      });
      const { result, calls } = run([bad, good, judge()]);
      await result;
      expect(calls[0]!.tool).toBeUndefined();
      expect(calls[1]!.tool).toBeUndefined();
      expect(JSON.stringify(calls[1]!.content)).toContain(failure);
    },
  );

  it("keeps a rewrite pointer as a plain bullet when its label is not in the job", async () => {
    const unlabelled = write(
      { opening: [say(OPENING)] },
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      { pointer: "Experience with LLMs", lines: [say(AGENT)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const first = write(
      { opening: [say(OPENING)] },
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result, calls, info } = run([first, unlabelled, judge()]);
    const { body } = (await result).drafts[0]!;
    // The claim is sent whole; only the label the job never states is left out.
    expect(body).toContain(`- ${SQL}\n- Experience with LLMs: ${AGENT}`);
    expect(body).not.toContain("Ten years of Rust");
    expect(calls).toHaveLength(3);
    expect(String(calls[2]!.content)).not.toContain("Ten years of Rust");
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({
        result: "release",
        reasonCodes: ["pointer_unlabelled"],
      }),
    );
  });

  it("sends a rewrite whose every label is missing from a short job description", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      { pointer: "Strong Python", lines: [say(AGENT)] },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result } = run([reply, reply, judge()]);
    expect((await result).drafts[0]!.body).toContain(`- ${SQL}\n- ${AGENT}`);
  });

  it("still drops a rewrite pointer whose claim is not an approved claim", async () => {
    const reply = write(
      { opening: [say(OPENING)] },
      { pointer: "Ten years of Rust", lines: [say(SQL)] },
      {
        pointer: "Strong Python",
        lines: [say("Proficient in SQL is my strength.", "Proficient in SQL.")],
      },
      { closing: [say(CLOSING, OPENING)] },
    );
    const { result } = run([reply, reply, judge()]);
    const { body } = (await result).drafts[0]!;
    expect(body.match(/^- /gmu)).toHaveLength(1);
    expect(body).not.toContain("is my strength");
  });

  it("never sends a message that stays untrue after its rewrite", async () => {
    const untrue = judge({ 1: { verdict: "unsupported" } });
    const { result, evidence } = run([good, untrue, good, untrue]);
    await expect(result).rejects.toBeInstanceOf(CitedNoteUnsupportedError);
    expect(evidence.recheck).not.toHaveBeenCalled();
  });

  it("sends the true first draft when an optional rewrite fails", async () => {
    const { result } = run([good, judge({}, { answered: "partial" })]);
    expect((await result).drafts[0]!.body).toContain("Hi Cal,");
  });

  it("asks for matching experience when no claim relates", async () => {
    const { result } = run([write({ raw: '<missing need="experience"/>' })]);
    await expect(result).rejects.toBeInstanceOf(ReviewedDraftGap);
  });

  it.each([
    [
      "no opening",
      write(
        { pointer: "Proficient in SQL", lines: [say(SQL)] },
        { closing: [say(CLOSING, OPENING)] },
      ),
    ],
    [
      "no pointer",
      write({ opening: [say(OPENING)] }, { closing: [say(CLOSING, OPENING)] }),
    ],
    [
      "marker text inside a part",
      write(
        { opening: [say(`${OPENING}<closing>`, OPENING)] },
        { pointer: "Proficient in SQL", lines: [say(SQL)] },
        { closing: [say(CLOSING, OPENING)] },
      ),
    ],
  ])("fails closed on a reply with %s", async (_name, reply) => {
    await expect(run([reply]).result).rejects.toBeInstanceOf(
      AtomicClaimValidationError,
    );
  });

  it("keeps the recipient's profile as data and logs codes only", async () => {
    const { result, calls, info } = run([good, judge()]);
    await result;
    const instructions = (
      calls[0]!.content as { type: string; text?: string }[]
    )
      .filter(({ type }) => type === "text")
      .map(({ text }) => text)
      .join("");
    expect(instructions).not.toContain("Cal Carlisle");
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Northwind|SQL|Cal/u);
  });
});

describe("citedEmailApplies", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("needs its flag, a first email or InMail, and only approved claims", () => {
    const evidence = evidenceOf();
    const ask = (category = "cold_email", mode = "initial_outreach") =>
      citedEmailApplies({ category, mode, evidence });
    vi.stubEnv("REVIEWED_DRAFTS_ENABLED", "true");
    expect(ask()).toBe(false);
    vi.stubEnv("CITED_EMAILS_ENABLED", "true");
    expect(ask()).toBe(true);
    expect(ask("linkedin_inmail", "founder_ceo_outreach")).toBe(true);
    expect(ask("cold_email", "follow_up")).toBe(false);
    expect(ask("linkedin_connection")).toBe(false);
    expect(
      citedEmailApplies({
        category: "cold_email",
        mode: "initial_outreach",
        evidence: { ...evidence, claims: [] },
      }),
    ).toBe(false);
  });
});
