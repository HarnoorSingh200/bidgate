-- A visitor's own bid, checked by the AI in the background. One row per upload.
-- The PDF and its text are never stored. The row holds the limits, the progress and the answer,
-- and expires 24 hours after it was made.
create table public.bid_checks (
  id           uuid primary key default gen_random_uuid(),
  visitor      text not null check (char_length(visitor) <= 64),  -- a one-way code, never an IP address
  status       text not null default 'reserved' check (status in ('reserved', 'reading', 'done', 'failed')),
  pages        integer not null check (pages > 0),
  scanned      integer not null check (scanned >= 0 and scanned <= pages),
  max_chars    integer not null check (max_chars > 0),
  scans_used   integer not null default 0,
  reserved_usd numeric(8, 4) not null check (reserved_usd >= 0),
  spent_usd    numeric(8, 4),
  step         text,
  error        text,
  result       jsonb,
  created_at   timestamptz not null default now(),
  started_at   timestamptz,
  expires_at   timestamptz not null default now() + interval '24 hours'
);
create index bid_checks_created_idx on public.bid_checks (created_at);
create index bid_checks_visitor_idx on public.bid_checks (visitor, created_at);

-- How often one visitor did something today. Used to limit waitlist sign-ups.
create table public.visitor_hits (
  visitor text not null check (char_length(visitor) <= 64),
  kind    text not null check (kind in ('waitlist')),
  day     date not null default current_date,
  hits    integer not null default 1,
  primary key (visitor, kind, day)
);

-- Row level security is on with no policies, and the browser roles get no grant.
-- Only our own servers (service_role, signed with an AWS role) can use these tables and functions.
alter table public.bid_checks enable row level security;
alter table public.visitor_hits enable row level security;
revoke all on public.bid_checks, public.visitor_hits from anon, authenticated;
grant select, insert, update, delete on public.bid_checks, public.visitor_hits to service_role;

-- What a check counts towards the daily limit: the real cost once known. Until then the full
-- reservation. An upload given up before the AI started frees its reservation after 30 minutes.
create function public.bid_check_cost(c public.bid_checks) returns numeric
  language sql stable security invoker set search_path = ''
  as $$
    select case
      when c.spent_usd is not null then c.spent_usd
      when c.status = 'reserved' and c.created_at < pg_catalog.now() - interval '30 minutes'
        then c.scans_used * 0.0015
      else c.reserved_usd
    end
  $$;

-- Start an upload: check both limits and reserve the cost in one step. The lock makes requests
-- that arrive together wait for each other, so they can't all pass the limit at once.
create function public.reserve_bid_check(
  p_visitor text, p_pages integer, p_scanned integer, p_max_chars integer,
  p_cost numeric, p_daily_budget numeric, p_per_visitor integer
) returns jsonb
  language plpgsql security invoker set search_path = ''
  as $$
  declare
    new_id uuid;
    used integer;
  begin
    perform pg_catalog.pg_advisory_xact_lock(7262026);
    -- Turns used today. The first upload that failed or was stopped halfway is free, because it may
    -- have been our fault. One given up before anything was read never counts.
    select count(*) filter (where c.status in ('reading', 'done'))
         + greatest(count(*) filter (where c.status = 'failed' or (c.status = 'reserved' and c.scans_used > 0)) - 1, 0)
      into used
      from public.bid_checks c
      where c.visitor = p_visitor and c.created_at > pg_catalog.now() - interval '24 hours';
    if used >= p_per_visitor then
      return pg_catalog.jsonb_build_object('refused', 'visitor');
    end if;
    -- One visitor can't hold the site's money with uploads they never start: with this one, their
    -- unused reservations may not pass their turns. The oldest ones go.
    delete from public.bid_checks where id in (
      select c.id from public.bid_checks c
      where c.visitor = p_visitor and c.status = 'reserved' and c.scans_used = 0
      order by c.created_at desc, c.id offset greatest(p_per_visitor - used - 1, 0));
    if (select coalesce(sum(public.bid_check_cost(c)), 0) from public.bid_checks c
        where c.created_at > pg_catalog.now() - interval '24 hours') + p_cost > p_daily_budget then
      return pg_catalog.jsonb_build_object('refused', 'site');
    end if;
    insert into public.bid_checks (visitor, pages, scanned, max_chars, reserved_usd)
      values (p_visitor, p_pages, p_scanned, p_max_chars, p_cost)
      returning id into new_id;
    return pg_catalog.jsonb_build_object('id', new_id);
  end
  $$;

-- One scanned page may be read. False when the upload is over its own count, started or expired.
-- Three extra, so a page that failed can be sent again.
create function public.claim_scan(p_id uuid) returns boolean
  language plpgsql security invoker set search_path = ''
  as $$
  begin
    update public.bid_checks set scans_used = scans_used + 1
      where id = p_id and status = 'reserved' and scanned > 0 and scans_used < scanned + 3
        and created_at > pg_catalog.now() - interval '30 minutes';
    return found;
  end
  $$;

-- The AI may start. Only once per upload, only with as much text as was reserved, and only while
-- the reservation still holds its money. Returns what the AI may spend, or null for "no".
create function public.start_bid_check(p_id uuid, p_pages integer, p_chars integer) returns numeric
  language sql security invoker set search_path = ''
  as $$
    update public.bid_checks
      set status = 'reading', step = 'Starting', started_at = pg_catalog.now()
      where id = p_id and status = 'reserved' and p_pages = pages and p_chars <= max_chars
        and created_at > pg_catalog.now() - interval '30 minutes'
      returning reserved_usd - greatest(scanned, scans_used) * 0.0015
  $$;

-- The background job says how far it is.
create function public.save_bid_step(p_id uuid, p_step text) returns void
  language sql security invoker set search_path = ''
  as $$ update public.bid_checks set step = p_step where id = p_id and status = 'reading' $$;

-- The background job is finished, well or badly. p_spent is null when the cost isn't known.
create function public.finish_bid_check(p_id uuid, p_result jsonb, p_error text, p_spent numeric) returns void
  language sql security invoker set search_path = ''
  as $$
    update public.bid_checks
      set status = case when p_result is null then 'failed' else 'done' end,
          result = p_result, error = p_error, step = null,
          spent_usd = case when p_spent is null then null else p_spent + scans_used * 0.0015 end
      where id = p_id and status in ('reserved', 'reading')
  $$;

-- What the visitor's page asks every few seconds. Null when the id is unknown or expired.
-- A job silent for 16 minutes has died: the job itself can't run longer than 15.
create function public.get_bid_check(p_id uuid) returns jsonb
  language sql stable security invoker set search_path = ''
  as $$
    select pg_catalog.jsonb_build_object(
      'status', case when c.status = 'reading' and c.started_at < pg_catalog.now() - interval '16 minutes'
                     then 'failed' else c.status end,
      'step', c.step, 'error', c.error, 'result', c.result)
    from public.bid_checks c where c.id = p_id and c.expires_at > pg_catalog.now()
  $$;

-- True while this visitor is under the limit for today.
create function public.count_visit(p_visitor text, p_kind text, p_max integer) returns boolean
  language sql security invoker set search_path = ''
  as $$
    insert into public.visitor_hits as v (visitor, kind) values (p_visitor, p_kind)
      on conflict (visitor, kind, day) do update set hits = v.hits + 1
      returning v.hits <= p_max
  $$;

-- Run once a day by the bid reader (infra/bid-reader.yaml): delete what has expired.
create function public.delete_expired() returns integer
  language plpgsql security invoker set search_path = ''
  as $$
  declare
    gone integer;
  begin
    delete from public.bid_checks where expires_at <= pg_catalog.now();
    get diagnostics gone = row_count;
    delete from public.visitor_hits where day < current_date;
    return gone;
  end
  $$;

do $$
declare
  f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('bid_check_cost', 'reserve_bid_check', 'claim_scan', 'start_bid_check',
                        'save_bid_step', 'finish_bid_check', 'get_bid_check', 'count_visit', 'delete_expired')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end
$$;
