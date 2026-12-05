-- 记住用户已保存的空白作息日，避免重新加载时再次预填模板。
CREATE TABLE IF NOT EXISTS public.time_block_day_overrides (
  user_id varchar(64) NOT NULL REFERENCES public.master_users(id) ON DELETE CASCADE,
  record_date date NOT NULL,
  is_cleared boolean NOT NULL,
  PRIMARY KEY (user_id, record_date)
);

ALTER TABLE public.time_block_day_overrides ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.time_block_day_overrides FROM PUBLIC;

DO $rls$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.time_block_day_overrides FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.time_block_day_overrides FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.time_block_day_overrides TO service_role;
  END IF;
END
$rls$;
