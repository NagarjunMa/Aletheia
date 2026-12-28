-- What stopped or changed a generation request, as fixed rule and stage names only.
-- No user id and no draft, question, profile or prompt text: a row cannot be tied to a person.
-- Written by the server when RULE_RECORDS_ENABLED is true; rows older than 90 days are removed
-- by the daily quality cleanup.
-- Rollback: DROP TABLE public.generation_rule_records;

CREATE TABLE public.generation_rule_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  request_id TEXT,
  status INTEGER NOT NULL,
  -- The first event that stopped the request, as event[stage](phase):code+code.
  root_cause TEXT,
  -- Every stopping event in order.
  failures TEXT[] NOT NULL DEFAULT '{}',
  -- Events that changed the request without stopping it, including every meaning rule that
  -- matched and whether it was enforced or only flagged.
  contributing TEXT[] NOT NULL DEFAULT '{}',
  CONSTRAINT generation_rule_records_request_check
    CHECK (request_id IS NULL OR char_length(request_id) <= 64),
  CONSTRAINT generation_rule_records_status_check CHECK (status BETWEEN 100 AND 599),
  CONSTRAINT generation_rule_records_cause_check
    CHECK (root_cause IS NULL OR char_length(root_cause) <= 160),
  CONSTRAINT generation_rule_records_failures_check
    CHECK (cardinality(failures) <= 10 AND char_length(array_to_string(failures, '')) <= 1600),
  CONSTRAINT generation_rule_records_contributing_check
    CHECK (cardinality(contributing) <= 20
      AND char_length(array_to_string(contributing, '')) <= 3200)
);

CREATE INDEX generation_rule_records_created_idx
  ON public.generation_rule_records (created_at DESC);

-- Server only: no policy, so no signed-in or anonymous client can read or write a row.
ALTER TABLE public.generation_rule_records ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.generation_rule_records FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.generation_rule_records TO service_role;
