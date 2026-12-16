import { MAX_FACT_EXCERPT } from "@/lib/candidate-profile/fact-review";
import {
  EVIDENCE_LIST_LIMITS,
  EXCLUDED_CLAIMS_LIMITS,
  MAX_EVIDENCE_TITLE,
  MAX_EVIDENCE_URL,
  MIN_EVIDENCE_ACTIONS,
  MIN_EVIDENCE_TITLE,
  PROFILE_TEXT_LIMITS,
} from "@/lib/candidate-profile/schema";

export type FieldLimit = {
  max?: number;
  min?: number;
  items?: number;
  perItem?: number;
};
export type FieldGuide = { why: string; example: string; limit: FieldLimit };

export const FIELD_GUIDANCE = {
  title: {
    why: `A short name for the project so you can recognise it. At least ${MIN_EVIDENCE_TITLE} characters.`,
    example: "Refund agent with deterministic guardrails",
    limit: { min: MIN_EVIDENCE_TITLE, max: MAX_EVIDENCE_TITLE },
  },
  context: {
    why: "The problem and constraints. One or two sentences.",
    example: "Refund requests waited two days for a manual policy check.",
    limit: { max: MAX_FACT_EXCERPT },
  },
  actions: {
    why: `Your own actions, one or two sentences. This is the main source of claims. At least ${MIN_EVIDENCE_ACTIONS} characters; add another project for more work.`,
    example:
      "I built an agent that checks each request against policy and sends unclear cases to a reviewer.",
    limit: { min: MIN_EVIDENCE_ACTIONS, max: MAX_FACT_EXCERPT },
  },
  outcome: {
    why: "What changed afterwards. Keep any condition with the result.",
    example: "In a staging benchmark, triage time fell by 35%.",
    limit: { max: MAX_FACT_EXCERPT },
  },
  metrics: {
    why: "One measurement per line, with its unit and condition. Commas also split lines.",
    example: "35% less triage time on 200 test requests",
    limit: EVIDENCE_LIST_LIMITS.metrics,
  },
  skills: {
    why: "Only tools you used on this project. One per line or comma-separated.",
    example: "TypeScript",
    limit: EVIDENCE_LIST_LIMITS.skills,
  },
  links: {
    why: "Public proof a reviewer can open. One complete URL per line.",
    example: "https://github.com/you/project",
    limit: { ...EVIDENCE_LIST_LIMITS.links, perItem: MAX_EVIDENCE_URL },
  },
  currentRole: {
    why: "Sets the level your drafts speak from.",
    example: "Platform Engineer",
    limit: { max: PROFILE_TEXT_LIMITS.currentRole },
  },
  currentResponsibilities: {
    why: "What you own today, so drafts stay at your real scope.",
    example: "I own the deployment pipeline for four backend services.",
    limit: { max: PROFILE_TEXT_LIMITS.currentResponsibilities },
  },
  startupMotivation: {
    why: "Used when an application asks why you want early-stage work.",
    example: "I like owning a problem from the first customer call to release.",
    limit: { max: PROFILE_TEXT_LIMITS.startupMotivation },
  },
  excludedClaims: {
    why: "Topics Aletheia must never mention. One per line. Commas also split lines.",
    example: "People management",
    limit: EXCLUDED_CLAIMS_LIMITS,
  },
} satisfies Record<string, FieldGuide>;

export type CounterState = {
  count: number;
  max: number;
  longest?: number;
  perItem?: number;
  tone: "ok" | "near" | "over";
};

const NEAR = 0.9;
const toneOf = (ratio: number) =>
  ratio > 1 ? "over" : ratio >= NEAR ? "near" : "ok";

/** Text limits count characters; list limits count items and the longest item. */
export function counterState(value: string, limit: FieldLimit): CounterState {
  if (limit.items === undefined) {
    const max = limit.max ?? 0;
    return { count: value.length, max, tone: toneOf(value.length / max) };
  }
  // Same separators as parseListInput, without its silent item cap.
  const unique = new Map<string, string>();
  for (const part of value.split(/[\n,]/)) {
    const item = part.trim();
    if (item) unique.set(item.toLocaleLowerCase(), item);
  }
  const items = [...unique.values()];
  const longest = Math.max(0, ...items.map((item) => item.length));
  return {
    count: items.length,
    max: limit.items,
    longest,
    ...(limit.perItem !== undefined && { perItem: limit.perItem }),
    tone: toneOf(
      Math.max(
        items.length / limit.items,
        limit.perItem ? longest / limit.perItem : 0,
      ),
    ),
  };
}
