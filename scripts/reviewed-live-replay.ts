/**
 * ALE-85 live verifier replay. Measures the real reviewed LinkedIn workflow against the real model.
 *
 * Costs money and is never run in CI or by vitest (the file name has no `.test.`).
 * Synthetic inputs only: an invented candidate, an invented recipient and a public-style job post.
 *
 *   npm run replay:reviewed -- --env /path/to/.env.local --runs 10 --limits 200,300
 *
 * Raw model inputs and outputs are written to `.replay/` (gitignored). Print nothing secret.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { candidateProfileInputSchema } from "../lib/candidate-profile/schema";
import { prepareFactReview } from "../lib/candidate-profile/fact-review";
import { createLogger } from "../lib/logger";
import {
  collectReviewedEvidence,
  recheckReviewedEvidence,
  ReviewedDraftGap,
  reviewedDraftPrompt,
  type ReviewedEvidence,
} from "../modules/grounding/application/reviewed-draft";
import {
  ReviewedNoteLimitError,
  runReviewedGeneration,
  type ReviewedProviderCall,
} from "../modules/grounding/application/reviewed-generation-workflow";
import { AtomicClaimValidationError } from "../modules/grounding/application/validate-atomic-claims";
import {
  createReviewedWorkflowMessage,
  getOutreachOutputBudget,
} from "../modules/outreach/infrastructure/anthropic.repository";
import type { CandidateGroundingData } from "../modules/candidate-context/domain/candidate-context.types";

type Limit = 200 | 300;

const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2)
  args.set(process.argv[i]!.replace(/^--/u, ""), process.argv[i + 1] ?? "");
const envFile = args.get("env") ?? ".env.local";
const runsPerLimit = Number(args.get("runs") ?? 10);
const limits = (args.get("limits") ?? "200,300")
  .split(",")
  .map(Number) as Limit[];
if (!limits.every((l) => l === 200 || l === 300) || !(runsPerLimit >= 1))
  throw new Error("Use --limits 200,300 and --runs N");
try {
  process.loadEnvFile(envFile);
} catch {
  // The key may already be in the environment.
}
if (!process.env.ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is required (use --env <file>). Aborting.");
  process.exit(1);
}

const POST = [
  "Hiring: AI Engineer, Applied AI | NYC Hybrid",
  "A global investment firm has just launched an internal Applied AI team. Seven engineers, running like a startup, building an agentic platform used daily by 500+ people.",
  "Real 0 to 1, shaping the platform from day one. Agents in production with real users, not demos.",
  "Looking for 5+ years in software or AI engineering, hands-on with LLMs, agents and RAG.",
].join("\n\n");
// Raw Chrome shape: the name is not on the first line.
const RECIPIENT =
  "Background image\n\nCal Carlisle\n\nAI Search Partner\n\nAbout\n\nI help teams hire applied AI engineers.";

const projects = [
  {
    title: "Refund review agent",
    actions:
      "I built a refund review agent that checks refund requests against policy and routes unclear cases to a human reviewer.",
    outcome:
      "In an internal pilot it cut manual triage time by 35% on a sample of 200 requests.",
  },
  {
    title: "Device provisioning",
    actions:
      "I automated BIOS setup and firmware checks for enterprise laptops using Python and a vendor API.",
    outcome: "",
  },
  {
    title: "Agent audit log",
    actions:
      "I built an audit log that records each tool call an AI agent makes so reviewers can replay the steps.",
    outcome: "",
  },
  {
    title: "Support search",
    actions:
      "I added retrieval over a help center so a support assistant could cite the article behind each answer.",
    outcome: "",
  },
];

const evidence = projects.map((project, index) => {
  const record = {
    id: `ae550000-0000-4000-8000-00000000000${index + 1}`,
    kind: "technical_project" as const,
    title: project.title,
    context: "",
    actions: project.actions,
    outcome: project.outcome,
    metrics: [],
    skills: [],
    links: [],
    confirmed: true,
    sortOrder: index,
  };
  const excerpts = [
    project.actions,
    ...(project.outcome ? [project.outcome] : []),
  ];
  return {
    ...record,
    factReview: prepareFactReview(
      record,
      excerpts.map((excerpt, n) => ({
        id: `11111111-1111-4111-8111-1111111111${index}${n}`,
        kind: n === 0 ? "action" : "outcome",
        excerpt,
        confirmed: true,
      })),
    ),
  };
});
const data: CandidateGroundingData = {
  identity: { fullName: "Synthetic Candidate", linkedinUrl: "" },
  profile: candidateProfileInputSchema.parse({ excludedClaims: [] }),
  confirmedEvidence: evidence,
  resume: { text: "", source: "none" },
};

const words = (text: string) =>
  text.trim().split(/\s+/u).filter(Boolean).length;
const stamp = new Date().toISOString().replace(/[:.]/gu, "-");
const outDir = path.resolve(".replay", stamp);
mkdirSync(outDir, { recursive: true });

type Call = {
  step: number;
  tool: string;
  maxTokens: number;
  response: unknown;
  usage: { input_tokens: number; output_tokens: number };
};

async function runOnce(limit: Limit, index: number) {
  const reviewed = collectReviewedEvidence(data);
  const reviewedEvidence: ReviewedEvidence = {
    ...reviewed,
    recheck: recheckReviewedEvidence(async () => data),
    candidateName: data.identity.fullName,
  };
  const prompt = reviewedDraftPrompt({
    category: "linkedin_connection",
    jobDescription: POST,
    naturalWording: true,
    questions: [
      {
        id: "q1",
        question: "Write a draft for the intended recipient and purpose.",
      },
    ],
    facts: reviewed.facts,
    requiredRoots: reviewed.requiredRoots,
    recipientContext: RECIPIENT,
    intent: "job_inquiry",
    minimum: 1,
    maximum: limit,
  });
  const calls: Call[] = [];
  const decisions: unknown[] = [];
  const checks: { check: string; failed: boolean }[] = [];
  const logger = createLogger("reviewed-live-replay");
  const info = logger.info.bind(logger);
  logger.info = ((fields: unknown, message?: string) => {
    if (
      fields &&
      typeof fields === "object" &&
      (fields as { event?: string }).event === "reviewed.workflow.decision"
    )
      decisions.push(fields);
    (info as (f: unknown, m?: string) => void)(fields, message);
  }) as typeof logger.info;
  let step = 0;
  const started = Date.now();
  let outcome: Record<string, unknown>;
  try {
    const result = await runReviewedGeneration({
      category: "linkedin_connection",
      connectionNoteLimit: limit,
      questions: [{ id: "q1", question: "Write a draft." }],
      opportunity: POST,
      recipientContext: RECIPIENT,
      recipientFirstName: "Cal",
      intent: "job_inquiry",
      evidence: reviewedEvidence,
      userPrompt: prompt.userPrompt,
      writerTokens: getOutreachOutputBudget("linkedin_connection"),
      deadline: performance.now() + 110_000,
      logger,
      observeCheck: (check, detail) =>
        checks.push({ check, failed: detail === "rejected" }),
      admit: async () => ({ allowed: true, attemptId: "replay" }),
      provider: async (call: ReviewedProviderCall) => {
        // A stalled provider call must not hang the whole replay (one run hung for 15 minutes).
        let timer: NodeJS.Timeout | undefined;
        const message = await Promise.race([
          createReviewedWorkflowMessage(call),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error("replay_provider_timeout")),
              60_000,
            );
          }),
        ]).finally(() => clearTimeout(timer));
        step += 1;
        const block = message.content[0];
        calls.push({
          step,
          tool: call.tool.name,
          maxTokens: call.maxTokens,
          response: block?.type === "tool_use" ? block.input : message.content,
          usage: message.usage,
        });
        return message;
      },
    });
    const body = result.drafts[0]!.body;
    outcome = { released: true, body, length: body.length, words: words(body) };
  } catch (error) {
    const failedCheck = [...checks].reverse().find((entry) => entry.failed);
    outcome = {
      released: false,
      error:
        error instanceof ReviewedNoteLimitError
          ? "note_limit"
          : error instanceof ReviewedDraftGap
            ? "evidence_gap"
            : error instanceof AtomicClaimValidationError
              ? `claim_validation:${error.code}`
              : (error as Error).name,
      failedCheck: failedCheck?.check ?? null,
      // Frames only (file:line), never message text, to locate a bare validation failure.
      frames: ((error as Error).stack ?? "")
        .split("\n")
        .filter((line) => line.includes("modules/"))
        .slice(0, 4)
        .map((line) => line.trim().replace(/^.*\/(modules\/)/u, "$1")),
    };
  }
  const writer = calls[0]?.response as
    { items?: { body?: string }[] } | undefined;
  const firstBody = writer?.items?.[0]?.body ?? "";
  const record = {
    limit,
    index,
    durationMs: Date.now() - started,
    calls: calls.length,
    firstDraft: {
      length: firstBody.length,
      words: words(firstBody),
      overshoot: Math.max(0, firstBody.length - limit),
    },
    outcome,
    decisions,
    checks: checks.filter((entry) => entry.failed),
    calls_raw: calls,
  };
  writeFileSync(
    path.join(outDir, `run-${limit}-${index}.json`),
    JSON.stringify(record, null, 2),
  );
  return record;
}

async function main() {
  const factText = new Map(
    collectReviewedEvidence(data).facts.map((fact) => [fact.id, fact.content]),
  );
  const results: Awaited<ReturnType<typeof runOnce>>[] = [];
  for (const limit of limits)
    for (let i = 1; i <= runsPerLimit; i++) {
      const record = await runOnce(limit, i);
      results.push(record);
      const o = record.outcome;
      console.log(
        `limit ${limit} run ${i}: ${o.released ? `released ${o.length}c/${o.words}w` : `${o.error} (${o.failedCheck ?? "no check"})`}, ${record.calls} calls, first draft ${record.firstDraft.length}c/${record.firstDraft.words}w, ${Math.round(record.durationMs / 1000)}s`,
      );
    }

  const count = (items: string[]) =>
    items.reduce<Record<string, number>>((acc, key) => {
      acc[key] = (acc[key] ?? 0) + 1;
      return acc;
    }, {});
  const contradicted = results.flatMap((record) =>
    record.calls_raw
      .filter((call) => call.tool === "verify_reviewed_wording")
      .flatMap((call) =>
        (
          (call.response as { items?: { spans?: unknown[] }[] })?.items?.[0]
            ?.spans ?? []
        )
          .map(
            (span) =>
              span as {
                verdict?: string;
                text?: string;
                refs?: { id?: string; excerpt?: string }[];
              },
          )
          .filter((span) => span.verdict === "contradicted")
          .map((span) => ({
            limit: record.limit,
            run: record.index,
            step: call.step,
            span: span.text,
            refs: (span.refs ?? []).map((ref) => ({
              excerpt: ref.excerpt,
              source: factText.get(ref.id ?? ""),
            })),
          })),
      ),
  );
  const summary = {
    stamp,
    perLimit: Object.fromEntries(
      limits.map((limit) => {
        const own = results.filter((r) => r.limit === limit);
        const first = own.map((r) => r.firstDraft);
        return [
          limit,
          {
            runs: own.length,
            released: own.filter((r) => r.outcome.released).length,
            releaseRate:
              own.filter((r) => r.outcome.released).length / own.length,
            failures: count(
              own
                .filter((r) => !r.outcome.released)
                .map(
                  (r) =>
                    `${r.outcome.error as string} @ ${(r.outcome.failedCheck as string | null) ?? "-"}`,
                ),
            ),
            providerCalls: count(own.map((r) => String(r.calls))),
            firstDraftOverLimit: first.filter((f) => f.overshoot > 0).length,
            firstDraftMaxOvershoot: Math.max(...first.map((f) => f.overshoot)),
            firstDraftMedianWords:
              [...first.map((f) => f.words)].sort((a, b) => a - b)[
                Math.floor(first.length / 2)
              ] ?? 0,
            releasedMaxLength: Math.max(
              0,
              ...own.map((r) => (r.outcome.length as number | undefined) ?? 0),
            ),
          },
        ];
      }),
    ),
    contradicted,
  };
  writeFileSync(
    path.join(outDir, "summary.json"),
    JSON.stringify(summary, null, 2),
  );
  console.log("\nSUMMARY\n" + JSON.stringify(summary, null, 2));
  console.log(`\nRaw output: ${outDir}`);
}
void main();
