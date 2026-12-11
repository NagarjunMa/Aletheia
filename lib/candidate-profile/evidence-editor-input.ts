import type { CandidateEvidenceRecord } from "./service";
import type { CandidateEvidenceInput } from "./schema";

/**
 * Editable input for a saved record. Read-only server fields (review state,
 * revision, delivered claims) are removed because the save schema is strict.
 */
export function evidenceEditorInput(
  record: CandidateEvidenceRecord,
): CandidateEvidenceInput {
  const {
    factReview: _review,
    updatedAt: _revision,
    approvedClaims: _claims,
    ...input
  } = record;
  return input;
}
