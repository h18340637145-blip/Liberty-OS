-- ============================================================================
-- LIBERTY OS Stage 1 Backend-Only Gateway RPC Functions
-- Migration: 20261130000200_liberty_stage_one_rpc
-- Enables CloudBase SHARED PG access exclusively via service_role API Key
-- ============================================================================

CREATE OR REPLACE FUNCTION public.liberty_backend_exec(statement text, return_rows boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO pg_catalog, public
AS $liberty_exec$
DECLARE
  jwt_role text;
  result_rows jsonb;
BEGIN
  -- Enforce service_role boundary when running on CloudBase PostgreSQL
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    jwt_role := NULLIF(current_setting('request.jwt.claims', true), '')::jsonb->>'role';
    IF current_user <> 'service_role' OR jwt_role IS DISTINCT FROM 'service_role' THEN
      RAISE insufficient_privilege USING MESSAGE = 'FORBIDDEN: 仅 LIBERTY 后端服务角色允许调用此函数';
    END IF;
  END IF;

  statement := regexp_replace(statement, ';\s*$', '');

  IF statement !~* '^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\s+' THEN
    RAISE invalid_parameter_value USING MESSAGE = 'UNSUPPORTED_SQL: 仅允许 DML 与查询语句';
  END IF;

  IF NOT return_rows THEN
    EXECUTE statement;
    RETURN jsonb_build_object('rows', '[]'::jsonb);
  END IF;

  EXECUTE format(
    'WITH q AS (%s) SELECT jsonb_build_object(''rows'', COALESCE(jsonb_agg(to_jsonb(q)), ''[]''::jsonb)) FROM q',
    statement
  ) INTO result_rows;

  RETURN COALESCE(result_rows, jsonb_build_object('rows', '[]'::jsonb));
END;
$liberty_exec$;

DO $rpc_grants$
BEGIN
  REVOKE ALL ON FUNCTION public.liberty_backend_exec(text, boolean) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.liberty_backend_exec(text, boolean) FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON FUNCTION public.liberty_backend_exec(text, boolean) FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION public.liberty_backend_exec(text, boolean) TO service_role;
  END IF;
END
$rpc_grants$;
