-- Automatic claims: a claim keeps every condition, qualifier, scope and number
-- from the user's text, so a statement is never trimmed to fit a length. Raise
-- the statement bound from 200 to 400 characters. Existing rows already satisfy
-- the wider check. Apply this before enabling AUTO_CLAIMS_ENABLED.
-- Rollback: only after every statement over 200 characters is removed, restore
-- the previous check (BETWEEN 12 AND 200).
ALTER TABLE public.candidate_claims
  DROP CONSTRAINT candidate_claims_statement_length_check,
  ADD CONSTRAINT candidate_claims_statement_length_check
    CHECK (char_length(statement) BETWEEN 12 AND 400);
