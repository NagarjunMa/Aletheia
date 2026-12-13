-- Atomic, user-approved claims extracted from a project or résumé.
-- Owner RLS only. Not applied to production by this change.
CREATE TABLE public.candidate_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  short_id UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  evidence_id UUID REFERENCES public.candidate_evidence(id) ON DELETE CASCADE,
  resume_id UUID REFERENCES public.user_resumes(id) ON DELETE CASCADE,
  statement TEXT NOT NULL,
  short_statement TEXT,
  kind TEXT NOT NULL,
  source_field TEXT NOT NULL,
  source_start INTEGER NOT NULL DEFAULT 0,
  source_end INTEGER NOT NULL DEFAULT 0,
  source_hash TEXT NOT NULL,
  user_edited BOOLEAN NOT NULL DEFAULT false,
  approved_at TIMESTAMPTZ,
  sort_order SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT candidate_claims_one_source_check
    CHECK ((evidence_id IS NOT NULL)::int + (resume_id IS NOT NULL)::int = 1),
  CONSTRAINT candidate_claims_statement_length_check
    CHECK (char_length(statement) BETWEEN 12 AND 200),
  CONSTRAINT candidate_claims_short_length_check
    CHECK (short_statement IS NULL OR char_length(short_statement) <= 90),
  CONSTRAINT candidate_claims_kind_check
    CHECK (kind IN ('action','outcome','metric','role','technology','preference')),
  CONSTRAINT candidate_claims_source_field_check
    CHECK (source_field IN ('title','context','actions','outcome','metrics','skills','resume','manual')),
  CONSTRAINT candidate_claims_span_check
    CHECK (source_start >= 0 AND source_end >= source_start),
  CONSTRAINT candidate_claims_hash_check CHECK (char_length(source_hash) = 64),
  CONSTRAINT candidate_claims_sort_order_check CHECK (sort_order BETWEEN 0 AND 99)
);
CREATE INDEX candidate_claims_user_evidence_idx
  ON public.candidate_claims (user_id, evidence_id, sort_order);
CREATE INDEX candidate_claims_user_resume_idx
  ON public.candidate_claims (user_id, resume_id, sort_order);

CREATE TRIGGER set_candidate_claims_updated_at
  BEFORE UPDATE ON public.candidate_claims
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.candidate_claims ENABLE ROW LEVEL SECURITY;
CREATE POLICY "candidate_claims_select_own" ON public.candidate_claims
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_claims_insert_own" ON public.candidate_claims
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_claims_update_own" ON public.candidate_claims
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_claims_delete_own" ON public.candidate_claims
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_claims TO authenticated;

-- Editing a source returns its claims to "needs re-approval" (never deletes).
CREATE FUNCTION public.invalidate_candidate_claims_on_evidence_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF ROW(NEW.kind, NEW.title, NEW.context, NEW.actions, NEW.outcome,
         NEW.metrics, NEW.skills, NEW.links)
     IS DISTINCT FROM
     ROW(OLD.kind, OLD.title, OLD.context, OLD.actions, OLD.outcome,
         OLD.metrics, OLD.skills, OLD.links)
     OR NEW.confirmed_at IS NULL THEN
    UPDATE public.candidate_claims SET approved_at = null
    WHERE evidence_id = NEW.id AND approved_at IS NOT NULL;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.invalidate_candidate_claims_on_evidence_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER invalidate_candidate_claims_on_evidence_change
  AFTER UPDATE ON public.candidate_evidence
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_candidate_claims_on_evidence_change();

CREATE FUNCTION public.invalidate_candidate_claims_on_resume_change()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF NEW.parsed_text IS DISTINCT FROM OLD.parsed_text
     OR NEW.is_primary IS DISTINCT FROM OLD.is_primary
     OR NEW.review_source_verified IS DISTINCT FROM OLD.review_source_verified THEN
    UPDATE public.candidate_claims SET approved_at = null
    WHERE resume_id = NEW.id AND approved_at IS NOT NULL;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.invalidate_candidate_claims_on_resume_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER invalidate_candidate_claims_on_resume_change
  AFTER UPDATE ON public.user_resumes
  FOR EACH ROW EXECUTE FUNCTION public.invalidate_candidate_claims_on_resume_change();

-- Daily extraction cap. Users cannot write the table directly.
CREATE TABLE public.claim_extraction_usage (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL,
  extraction_count INTEGER NOT NULL DEFAULT 0 CHECK (extraction_count >= 0),
  PRIMARY KEY (user_id, usage_date)
);
ALTER TABLE public.claim_extraction_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "claim_extraction_usage_select_own" ON public.claim_extraction_usage
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
GRANT SELECT ON TABLE public.claim_extraction_usage TO authenticated;

-- True when this call is within p_limit and was counted; false when exhausted.
CREATE FUNCTION public.reserve_claim_extraction(p_limit INTEGER)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  owner_id UUID := auth.uid();
  used INTEGER;
BEGIN
  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN
    RAISE EXCEPTION 'Invalid limit' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.claim_extraction_usage AS u (user_id, usage_date, extraction_count)
  VALUES (owner_id, (now() AT TIME ZONE 'utc')::date, 1)
  ON CONFLICT (user_id, usage_date)
  DO UPDATE SET extraction_count = u.extraction_count + 1
    WHERE u.extraction_count < p_limit
  RETURNING u.extraction_count INTO used;
  RETURN used IS NOT NULL;
END; $$;
REVOKE ALL ON FUNCTION public.reserve_claim_extraction(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_claim_extraction(integer) TO authenticated;
