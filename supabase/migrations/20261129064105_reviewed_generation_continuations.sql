ALTER TABLE public.generation_admission_state
  ADD COLUMN continuation_attempt_id uuid,
  ADD COLUMN continuation_step smallint CHECK (continuation_step BETWEEN 2 AND 4);

CREATE FUNCTION public.admit_generation_continuation(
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
  IF v_state.short_attempts >= p_short_limit THEN
    RETURN QUERY SELECT false, 'SHORT_WINDOW_LIMIT_REACHED'::text,
      v_state.short_window_start + interval '10 minutes', NULL::uuid;
    RETURN;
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

ALTER TABLE public.generation_daily_reservations ADD COLUMN reviewed_operation_id uuid;
CREATE UNIQUE INDEX generation_daily_reservations_reviewed_operation_idx
  ON public.generation_daily_reservations (user_id, reviewed_operation_id)
  WHERE reviewed_operation_id IS NOT NULL;

-- Check an exact replay before taking another daily slot or credit debit.
-- Retain the key through a refund until the existing reservation cleanup.
CREATE FUNCTION public.reserve_reviewed_generation_daily_slot(
  p_user_id uuid, p_daily_limit integer, p_operation_id uuid
)
RETURNS TABLE(
  allowed boolean, remaining integer, reset_time timestamptz,
  reservation_id uuid, duplicate_request boolean
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_slot record;
BEGIN
  IF p_user_id IS NULL OR p_operation_id IS NULL THEN
    RAISE EXCEPTION 'Invalid reviewed generation operation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':' || p_operation_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM public.generation_daily_reservations
    WHERE user_id = p_user_id AND reviewed_operation_id = p_operation_id
      AND created_at >= clock_timestamp() - interval '48 hours'
  ) THEN
    RETURN QUERY SELECT false, NULL::integer, NULL::timestamptz, NULL::uuid, true;
    RETURN;
  END IF;
  SELECT * INTO v_slot FROM public.reserve_generation_daily_slot(p_user_id, p_daily_limit);
  IF v_slot.allowed THEN
    UPDATE public.generation_daily_reservations SET reviewed_operation_id = p_operation_id
      WHERE id = v_slot.reservation_id AND user_id = p_user_id;
  END IF;
  RETURN QUERY SELECT v_slot.allowed, v_slot.remaining, v_slot.reset_time, v_slot.reservation_id, false;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_reviewed_generation_daily_slot(uuid,integer,uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_reviewed_generation_daily_slot(uuid,integer,uuid)
  TO service_role;
