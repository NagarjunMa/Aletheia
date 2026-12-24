import type { StoredSection } from "@/lib/candidate-profile/understanding-repository";
import type { UnderstandingSourceText } from "@/lib/candidate-profile/understanding-sources";
import { safeReviewedDraftInput } from "@/modules/grounding/application/reviewed-draft";
import type {
  UnderstoodInput,
  UnderstoodSource,
} from "@/modules/grounding/application/understood-answer";
import { containsExcludedClaim } from "@/modules/grounding/domain/excluded-claims";
import type { CandidateGroundingData } from "../domain/yc-grounding.types";

/**
 * What an understood answer may draw on: every confirmed project and the verified
 * résumé in full, the stored section of each when it matches the current text, the
 * approved claims, and the user's own motivation and goals. Text that carries an
 * injection attempt is left out. `hashes` lets the caller confirm before release
 * that none of these sources changed during the request.
 */
export function buildUnderstoodInput(input: {
  candidate: CandidateGroundingData;
  sources: readonly UnderstandingSourceText[];
  sections: readonly StoredSection[];
  /** When the user picked projects, only those are used; the résumé always is. */
  selectedEvidenceIds?: readonly string[];
}): {
  understood: UnderstoodInput;
  hashes: Map<string, string>;
  /** Changes when a source, claim, exclusion or the user's own words change. */
  fingerprint: string;
} {
  const { profile, confirmedEvidence } = input.candidate;
  const excludedClaims = profile.excludedClaims;
  const usable = (text: string) =>
    safeReviewedDraftInput(text) &&
    !containsExcludedClaim(text, excludedClaims);
  const stored = new Map(input.sections.map((row) => [row.key, row]));
  const projectIds = new Set(
    input.sources.filter(({ kind }) => kind === "evidence").map(({ id }) => id),
  );
  const claimsOf = (source: UnderstandingSourceText) =>
    confirmedEvidence
      .filter(({ id }) =>
        // Résumé claims arrive as entries that belong to no project.
        source.kind === "evidence" ? id === source.id : !projectIds.has(id),
      )
      .flatMap(({ approvedClaims }) => approvedClaims ?? [])
      .map(({ statement }) => statement)
      .filter(usable);

  const hashes = new Map<string, string>();
  const sources = input.sources.flatMap<UnderstoodSource>((source) => {
    if (
      source.kind === "evidence" &&
      input.selectedEvidenceIds &&
      !input.selectedEvidenceIds.includes(source.id)
    )
      return [];
    if (!safeReviewedDraftInput(source.text)) return [];
    hashes.set(source.key, source.hash);
    const row = stored.get(source.key);
    const section =
      row?.status === "ready" && row.sourceHash === source.hash
        ? row.entries.flatMap(({ heading, lines }) => {
            const safe = lines.filter(safeReviewedDraftInput);
            return safe.length && safeReviewedDraftInput(heading)
              ? [{ heading, lines: safe }]
              : [];
          })
        : [];
    return [
      {
        key: source.key,
        kind: source.kind,
        title: safeReviewedDraftInput(source.title) ? source.title : "Project",
        text: source.text,
        ...(section.length ? { section } : {}),
        claims: claimsOf(source),
      },
    ];
  });

  const motivation = profile.startupMotivation.trim();
  const goals = profile.careerGoals.trim();
  const personal = {
    ...(motivation && safeReviewedDraftInput(motivation) ? { motivation } : {}),
    ...(goals && safeReviewedDraftInput(goals) ? { goals } : {}),
  };
  return {
    understood: { sources, personal, excludedClaims },
    hashes,
    // Stored sections are left out: one may finish building during a request.
    fingerprint: JSON.stringify([
      sources.map(({ key, claims }) => [key, hashes.get(key), claims]),
      personal,
      excludedClaims,
    ]),
  };
}
