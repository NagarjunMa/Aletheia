/**
 * Live measurement for understood application answers. Paid: it calls the model provider.
 *
 *   npx tsx scripts/understood-answers-eval.ts --data <private dir> --out <dir> --runs 3 \
 *     --section-model a,b --writer a,b --judge a,b
 *
 * The data directory is private and never committed. It holds resume.txt,
 * projects.json ([{ title, text }]), personal.json ({ motivation, goals }) and
 * cases.json ([{ name, jd, questions }]).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import {
  SECTION_SYSTEM,
  SECTION_VERIFY_SYSTEM,
  sectionPrompt,
  sectionTool,
  sectionVerifyPrompt,
  sectionVerifyTool,
  type SectionEntry,
} from "../lib/ai/career-section";
import {
  UNDERSTOOD_JUDGE_SYSTEM,
  UNDERSTOOD_WRITER_SYSTEM,
  understoodJudgePrompt,
  understoodJudgeTool,
  understoodWriterPrompt,
} from "../modules/grounding/application/understood-answer";

// USD per million tokens, from the provider's pricing page on 2026-12-22.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-6": [4, 20],
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-6": [2, 10],
  "claude-sonnet-4-6": [3, 15],
  "claude-haiku-5-5": [0.1, 0.5],
};
const MAX_WORDS = 200;

const flag = (name: string, fallback?: string) => {
  const index = process.argv.indexOf(`--${name}`);
  const value = index > -1 ? process.argv[index + 1] : fallback;
  if (!value) throw new Error(`--${name} is required`);
  return value;
};
const list = (name: string) => flag(name).split(",");

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");
const client = new Anthropic({ apiKey, maxRetries: 1 });

type Usage = { seconds: number; input: number; output: number; cost: number };
const spend: Record<string, Usage> = {};

async function call(input: {
  model: string;
  system: string;
  content: string;
  tool?: { name: string };
  maxTokens: number;
}) {
  const started = Date.now();
  // The installed SDK types predate these models; newer models reject a forced tool and sampling settings.
  const params = {
    model: input.model,
    max_tokens: input.maxTokens,
    system: input.system,
    messages: [{ role: "user", content: input.content }],
    ...(input.tool ? { tools: [input.tool] } : {}),
  } as unknown as Anthropic.Messages.MessageCreateParamsNonStreaming;
  const reply = await client.messages.create(params, { timeout: 180_000 });
  const [inPrice, outPrice] = PRICES[input.model] ?? [0, 0];
  const usage: Usage = {
    seconds: (Date.now() - started) / 1000,
    input: reply.usage.input_tokens,
    output: reply.usage.output_tokens,
    cost:
      (reply.usage.input_tokens * inPrice +
        reply.usage.output_tokens * outPrice) /
      1_000_000,
  };
  const total = (spend[input.model] ??= {
    seconds: 0,
    input: 0,
    output: 0,
    cost: 0,
  });
  for (const key of ["seconds", "input", "output", "cost"] as const)
    total[key] += usage[key];
  const blocks = reply.content as unknown as {
    type: string;
    text?: string;
    input?: unknown;
  }[];
  return {
    usage,
    text: blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join(""),
    tool: blocks.find((block) => block.type === "tool_use")?.input,
  };
}

const data = flag("data");
const out = flag("out");
const runs = Number(flag("runs", "3"));
const read = (name: string) => readFileSync(join(data, name), "utf8");
const resume = read("resume.txt");
const projects = JSON.parse(read("projects.json")) as {
  title: string;
  text: string;
}[];
const personal = JSON.parse(read("personal.json")) as {
  motivation: string;
  goals: string;
};
const cases = JSON.parse(read("cases.json")) as {
  name: string;
  jd: string;
  questions: string[];
}[];
const sources = [
  { title: "Résumé", kind: "resume" as const, text: resume },
  ...projects.map((project) => ({ ...project, kind: "evidence" as const })),
];

const words = (text: string) =>
  text.trim().split(/\s+/u).filter(Boolean).length;
const median = (values: number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

async function buildSections(model: string) {
  const report: Record<string, unknown>[] = [];
  const sections = await Promise.all(
    sources.map(async (source) => {
      const built = await call({
        model,
        system: SECTION_SYSTEM,
        content: sectionPrompt(source.kind, source.text),
        tool: sectionTool,
        maxTokens: 8_000,
      });
      const entries =
        (built.tool as { entries?: SectionEntry[] } | undefined)?.entries ?? [];
      if (!entries.length) {
        report.push({ source: source.title, failed: "no tool call" });
        return { title: source.title, entries };
      }
      const verified = await call({
        model,
        system: SECTION_VERIFY_SYSTEM,
        content: sectionVerifyPrompt(source.text, entries),
        tool: sectionVerifyTool,
        maxTokens: 4_000,
      });
      const rejected = new Set(
        (verified.tool as { unsupported?: string[] } | undefined)
          ?.unsupported ?? [],
      );
      const dropped: string[] = [];
      const kept = entries
        .map((entry, e) => ({
          heading: entry.heading,
          lines: entry.lines.filter((line, l) => {
            const keep = !rejected.has(`e${e + 1}l${l + 1}`);
            if (!keep) dropped.push(line);
            return keep;
          }),
        }))
        .filter((entry) => entry.lines.length);
      report.push({
        source: source.title,
        lines: entries.reduce((sum, entry) => sum + entry.lines.length, 0),
        dropped,
        verifierAnswered: verified.tool !== undefined,
        buildSeconds: built.usage.seconds,
        verifySeconds: verified.usage.seconds,
        cost: built.usage.cost + verified.usage.cost,
      });
      return { title: source.title, entries: kept };
    }),
  );
  return { sections, report };
}

const sourceBlock = (sections: { title: string; entries: SectionEntry[] }[]) =>
  `<career>\n${sections
    .map(
      ({ title, entries }) =>
        `<section source="${title}">\n${entries
          .map(
            (entry) =>
              `${entry.heading}\n${entry.lines.map((line) => `- ${line}`).join("\n")}`,
          )
          .join("\n\n")}\n</section>`,
    )
    .join("\n")}\n</career>\n\n<sources>\n${sources
    .map(({ title, text }) => `<source title="${title}">\n${text}\n</source>`)
    .join(
      "\n",
    )}\n</sources>\n\n<own_words>\nMotivation: ${personal.motivation}\nGoals: ${personal.goals}\n</own_words>`;

function parseAnswers(reply: string, count: number) {
  const answers = [
    ...reply.matchAll(/<answer id="(q\d)">([\s\S]*?)<\/answer>/gu),
  ].map((match) => ({ id: match[1]!, body: match[2]!.trim() }));
  const checks = [
    ...reply.matchAll(/<check id="(q\d)">([\s\S]*?)<\/check>/gu),
  ].map((match) => ({ id: match[1]!, text: match[2]!.trim() }));
  return answers.length === count ? { answers, checks } : null;
}

type Review = {
  id: string;
  answersQuestion: boolean;
  unsupported: { sentence: string; kind: string; reason: string }[];
};

const today = new Date().toISOString().slice(0, 10);

async function main() {
  const sectionModels = list("section-model");
  const writers = list("writer");
  const judges = list("judge");
  mkdirSync(out, { recursive: true });

  const built = await Promise.all(
    sectionModels.map(async (model) => ({
      model,
      ...(await buildSections(model)),
    })),
  );
  writeFileSync(join(out, "sections.json"), JSON.stringify(built, null, 2));
  // Answers are written from the first section model's sections.
  const block = sourceBlock(built[0]!.sections);

  const summary: Record<string, unknown>[] = [];
  let audit = "";
  await Promise.all(
    writers.map(async (writer) => {
      const stats = Object.fromEntries(
        judges.map((judge) => [
          judge,
          {
            invented: 0,
            inference: 0,
            unlocated: 0,
            notAnswered: 0,
            judgeFailed: 0,
            seconds: [] as number[],
            cost: 0,
          },
        ]),
      );
      const writerStats = {
        requests: 0,
        failed: 0,
        answers: 0,
        overLimit: 0,
        withList: 0,
        brackets: 0,
        seconds: [] as number[],
        cost: 0,
      };
      for (const item of cases)
        for (let run = 1; run <= runs; run += 1) {
          writerStats.requests += 1;
          const questions = item.questions.map((question, index) => ({
            id: `q${index + 1}`,
            question,
            maxWords: MAX_WORDS,
          }));
          const written = await call({
            model: writer,
            system: UNDERSTOOD_WRITER_SYSTEM,
            content: understoodWriterPrompt(block, item.jd, questions, today),
            maxTokens: 12_000,
          });
          writerStats.seconds.push(written.usage.seconds);
          writerStats.cost += written.usage.cost;
          const parsed = parseAnswers(written.text, questions.length);
          if (!parsed) {
            writerStats.failed += 1;
            continue;
          }
          const answers = parsed.answers.map((answer, index) => ({
            ...answer,
            question: questions[index]!.question,
          }));
          for (const { body } of answers) {
            writerStats.answers += 1;
            if (words(body) > MAX_WORDS) writerStats.overLimit += 1;
            if (/^\s*[-*•]/mu.test(body) || body.includes("**"))
              writerStats.withList += 1;
            writerStats.brackets += (body.match(/\[[^\]]+\]/gu) ?? []).length;
          }
          let file = `# ${writer} · ${item.name} · run ${run}\n\n${answers
            .map(
              ({ id, question, body }) => `## ${id}. ${question}\n\n${body}\n`,
            )
            .join(
              "\n",
            )}\n### Writer checks\n${parsed.checks.map(({ id, text }) => `- ${id}: ${text}`).join("\n") || "none"}\n`;
          await Promise.all(
            judges.map(async (judge) => {
              const judged = await call({
                model: judge,
                system: UNDERSTOOD_JUDGE_SYSTEM,
                content: understoodJudgePrompt(block, item.jd, answers, today),
                tool: understoodJudgeTool,
                maxTokens: 8_000,
              });
              const stat = stats[judge]!;
              stat.seconds.push(judged.usage.seconds);
              stat.cost += judged.usage.cost;
              const reviews = (
                judged.tool as { answers?: Review[] } | undefined
              )?.answers;
              if (!reviews) {
                stat.judgeFailed += 1;
                return;
              }
              file += `\n### Judge ${judge}\n`;
              for (const review of reviews) {
                const body =
                  answers.find(({ id }) => id === review.id)?.body ?? "";
                if (!review.answersQuestion) stat.notAnswered += 1;
                for (const item of review.unsupported) {
                  if (item.kind === "invented") stat.invented += 1;
                  else stat.inference += 1;
                  const located = body.includes(item.sentence.trim());
                  if (!located) stat.unlocated += 1;
                  file += `- ${review.id} [${item.kind}${located ? "" : ", not found verbatim"}] ${item.sentence} — ${item.reason}\n`;
                }
              }
            }),
          );
          writeFileSync(join(out, `${writer}__${item.name}-${run}.md`), file);
          audit += `${file}\n---\n\n`;
        }
      summary.push({
        writer,
        ...writerStats,
        seconds: undefined,
        medianWriterSeconds: median(writerStats.seconds),
        maxWriterSeconds: Math.max(...writerStats.seconds),
        writerCostPerRequest: writerStats.cost / writerStats.requests,
        judges: Object.fromEntries(
          Object.entries(stats).map(([judge, stat]) => [
            judge,
            {
              ...stat,
              seconds: undefined,
              medianJudgeSeconds: median(stat.seconds),
              maxJudgeSeconds: Math.max(...stat.seconds),
              judgeCostPerRequest: stat.cost / writerStats.requests,
            },
          ]),
        ),
      });
    }),
  );
  writeFileSync(join(out, "audit.md"), audit);
  writeFileSync(
    join(out, "summary.json"),
    JSON.stringify({ summary, spend }, null, 2),
  );
  process.stdout.write(`${JSON.stringify({ summary, spend }, null, 2)}\n`);
}

void main();
