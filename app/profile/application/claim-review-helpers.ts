import type { ClaimWarning } from "./claim-actions";

const PREVIEW_CHARS = 40;

function preview(statement: string): string {
  const text = statement.trim();
  return text.length > PREVIEW_CHARS
    ? `${text.slice(0, PREVIEW_CHARS).trimEnd()}…`
    : text;
}

/**
 * Warning indexes refer to the submitted decisions, not the refreshed list,
 * so each message names the statement the user actually submitted.
 */
export function claimWarningMessages(
  submitted: ReadonlyArray<{ statement: string }>,
  warnings: readonly ClaimWarning[],
): string[] {
  return warnings.flatMap(({ index }) => {
    const decision = submitted[index];
    return decision
      ? [
          `A number in "${preview(decision.statement)}" is not in the source text. Check it.`,
        ]
      : [];
  });
}
