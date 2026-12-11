-- ALE-85: an admitted generation request must be able to finish its continuation calls.
-- The 10-minute burst limit is enforced when a request starts (start_generation_attempt).
-- Denying a continuation on that same limit killed a request after the first model call was
-- already paid for. Continuations still count toward the burst window, so the next request is
-- limited, and the 24-hour work budget still applies to every continuation.
CREATE OR REPLACE FUNCTION public.admit_generation_continuation(
  p_user_id uuid, p_attempt_id uuid, p_step integer, p_work_units integer,
  p_short_limit integer, p_work_limit integer
)
RETURNS TABLE(allowed boolean, denial_code text, retry_time timestamptz, attempt_id uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_state public.generation_admission_state%ROWTYPE;
  v_now timestamptz;
BEGIN
  IF p_step IS NULL OR p_step NOT BETWEEN 2 AND 4 OR
     p_work_units IS NULL OR p_work_units NOT BETWEEN 1 AND 8 OR
     p_short_limit IS NULL OR p_short_limit NOT BETWEEN 1 AND 100 OR
     p_work_limit IS NULL OR p_work_limit NOT BETWEEN 1 AND 1000 THEN
    RAISE EXCEPTION 'Invalid continuation policy';
  END IF;
  SELECT * INTO v_state FROM public.generation_admission_state
    WHERE user_id = p_user_id FOR UPDATE;
  v_now := clock_timestamp();
  IF NOT FOUND OR p_attempt_id IS NULL OR
     v_state.active_attempt_id IS DISTINCT FROM p_attempt_id OR
     v_state.active_until IS NULL OR v_state.active_until <= v_now OR
     p_step <> (CASE WHEN v_state.continuation_attempt_id = p_attempt_id
                    THEN v_state.continuation_step + 1 ELSE 2 END) THEN
    RAISE EXCEPTION 'Invalid generation continuation';
  END IF;
  IF v_state.short_window_start <= v_now - interval '10 minutes' THEN
    v_state.short_window_start := v_now;
    v_state.short_attempts := 0;
  END IF;
  IF v_state.work_window_start <= v_now - interval '24 hours' THEN
    v_state.work_window_start := v_now;
    v_state.work_units := 0;
  END IF;
  IF v_state.work_units + p_work_units > p_work_limit THEN
    RETURN QUERY SELECT false, 'WORK_BUDGET_REACHED'::text,
      v_state.work_window_start + interval '24 hours', NULL::uuid;
    RETURN;
  END IF;
  UPDATE public.generation_admission_state SET
    short_window_start = v_state.short_window_start,
    short_attempts = v_state.short_attempts + 1,
    work_window_start = v_state.work_window_start,
    work_units = v_state.work_units + p_work_units,
    continuation_attempt_id = p_attempt_id,
    continuation_step = p_step
    WHERE user_id = p_user_id;
  RETURN QUERY SELECT true, NULL::text, NULL::timestamptz, p_attempt_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admit_generation_continuation(uuid,uuid,integer,integer,integer,integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_generation_continuation(uuid,uuid,integer,integer,integer,integer)
  TO service_role;
