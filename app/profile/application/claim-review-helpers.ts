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

/**
 * Unsaved cards that are blank or rejected have nothing to store, so they are
 * left out instead of failing validation for the whole batch.
 */
export function submittableClaimCards<
  T extends { id?: string; statement: string; action: string },
>(cards: readonly T[]): T[] {
  return cards.filter(
    (card) =>
      Boolean(card.id) || (card.statement.trim() && card.action !== "reject"),
  );
}
