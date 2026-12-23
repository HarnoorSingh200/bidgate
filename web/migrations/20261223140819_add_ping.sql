-- A tiny question the daily keep-awake job asks (infra/keep-awake.yaml), so the free
-- database is never unused for 7 days. It returns the time and touches no table.
create function public.ping() returns timestamptz
  language sql stable security invoker set search_path = ''
  as $$ select pg_catalog.now() $$;

revoke all on function public.ping() from public, authenticated;
grant execute on function public.ping() to anon;
