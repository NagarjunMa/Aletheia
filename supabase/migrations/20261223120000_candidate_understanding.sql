-- Stored per-source career sections used by understood application answers.
-- Rollback: DROP FUNCTION public.reserve_understanding_build(integer);
--           DROP TABLE public.understanding_build_usage;
--           DROP TABLE public.candidate_understanding;

CREATE TABLE public.candidate_understanding (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  evidence_id UUID REFERENCES public.candidate_evidence(id) ON DELETE CASCADE,
  resume_id UUID REFERENCES public.user_resumes(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  -- JSON text: [{ "heading": string, "lines": string[] }]; empty when failed.
  content TEXT NOT NULL DEFAULT '',
  error_code TEXT,
  source_hash TEXT NOT NULL,
  model TEXT NOT NULL,
  version TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT candidate_understanding_one_source_check
    CHECK ((evidence_id IS NOT NULL)::int + (resume_id IS NOT NULL)::int = 1),
  CONSTRAINT candidate_understanding_status_check
    CHECK (status IN ('ready', 'failed')),
  CONSTRAINT candidate_understanding_content_check
    CHECK (char_length(content) <= 24000 AND (status = 'failed' OR char_length(content) > 0)),
  CONSTRAINT candidate_understanding_hash_check CHECK (char_length(source_hash) = 64),
  CONSTRAINT candidate_understanding_model_check CHECK (char_length(model) BETWEEN 1 AND 64),
  CONSTRAINT candidate_understanding_version_check CHECK (char_length(version) BETWEEN 1 AND 64),
  CONSTRAINT candidate_understanding_error_check
    CHECK (error_code IS NULL OR char_length(error_code) <= 64)
);

CREATE UNIQUE INDEX candidate_understanding_evidence_idx
  ON public.candidate_understanding (user_id, evidence_id) WHERE evidence_id IS NOT NULL;
CREATE UNIQUE INDEX candidate_understanding_resume_idx
  ON public.candidate_understanding (user_id, resume_id) WHERE resume_id IS NOT NULL;

CREATE TRIGGER set_candidate_understanding_updated_at
  BEFORE UPDATE ON public.candidate_understanding
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.candidate_understanding ENABLE ROW LEVEL SECURITY;

CREATE POLICY "candidate_understanding_select_own" ON public.candidate_understanding
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_understanding_insert_own" ON public.candidate_understanding
  FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_understanding_update_own" ON public.candidate_understanding
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
CREATE POLICY "candidate_understanding_delete_own" ON public.candidate_understanding
  FOR DELETE TO authenticated USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON TABLE public.candidate_understanding FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.candidate_understanding TO authenticated;

CREATE TABLE public.understanding_build_usage (
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL,
  build_count INTEGER NOT NULL DEFAULT 0 CHECK (build_count >= 0),
  PRIMARY KEY (user_id, usage_date)
);
ALTER TABLE public.understanding_build_usage ENABLE ROW LEVEL SECURITY;
CREATE POLICY "understanding_build_usage_select_own" ON public.understanding_build_usage
  FOR SELECT TO authenticated USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON TABLE public.understanding_build_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.understanding_build_usage TO authenticated;

CREATE FUNCTION public.reserve_understanding_build(p_limit INTEGER)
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
  INSERT INTO public.understanding_build_usage AS u (user_id, usage_date, build_count)
  VALUES (owner_id, (now() AT TIME ZONE 'utc')::date, 1)
  ON CONFLICT (user_id, usage_date)
  DO UPDATE SET build_count = u.build_count + 1
    WHERE u.build_count < p_limit
  RETURNING u.build_count INTO used;
  RETURN used IS NOT NULL;
END; $$;
REVOKE ALL ON FUNCTION public.reserve_understanding_build(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_understanding_build(integer) TO authenticated;
