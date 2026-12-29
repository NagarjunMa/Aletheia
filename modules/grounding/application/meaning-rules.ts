import { createLogger } from "@/lib/logger";

const log = createLogger("meaning-rules");

/**
 * Wording rules that decide meaning on a path where a judge also reads the text. Each can be
 * switched from "block" to "flag only" so its record shows, per request, whether it caught
 * something the judge missed, before it is removed or kept. Rules on a path with no judge, the
 * safety scans, the length limits and the user's own excluded phrases are not in this list:
 * they always block.
 */
export const MEANING_RULES = [
  /** A greeting, sign-off or invitation in an application answer. */
  "letter_form",
  /** A sentence that states an approved claim in other words. */
  "claim_reworded",
  /** A number that its source does not contain. */
  "number",
  /** A server rule that replaces the judge's "supported" with "contradicted". */
  "judge_override",
] as const;
export type MeaningRule = (typeof MEANING_RULES)[number];

/** `MEANING_RULES_FLAG_ONLY`: a comma-separated list of rule names, or `all`. Default: none. */
function flagOnly(rule: MeaningRule) {
  const names = (process.env.MEANING_RULES_FLAG_ONLY ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return names.includes("all") || names.includes(rule);
}

/**
 * Records that a meaning rule matched, by fixed names only, and returns whether it must still
 * be enforced. `detail` is the fixed name of the sub-rule; anything else is dropped.
 */
export function enforceMeaningRule(
  rule: MeaningRule,
  path: string,
  detail?: string,
): boolean {
  const enforced = !flagOnly(rule);
  log.info(
    {
      event: "meaning_rule.fired",
      stage: path,
      rule:
        detail && /^[a-z][a-z0-9_:]{0,60}$/u.test(detail)
          ? `${rule}:${detail}`
          : rule,
      reason: enforced ? "enforced" : "flagged",
    },
    "Meaning rule matched",
  );
  return enforced;
}
