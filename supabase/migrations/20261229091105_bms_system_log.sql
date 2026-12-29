begin;

-- Registrul privat reține numai amprentele pentru a bloca reimportul după expirare.
create schema bms_log_internal;
revoke all on schema bms_log_internal from public, anon, authenticated;
grant usage on schema bms_log_internal to service_role;
create table bms_log_internal.seen (
  battery_id smallint not null check (battery_id in (1, 2)),
  fingerprint bytea not null check (octet_length(fingerprint) = 32),
  primary key (battery_id, fingerprint)
);
revoke all on bms_log_internal.seen from public, anon, authenticated, service_role;
grant select, insert on bms_log_internal.seen to service_role;

-- Evenimentele și sincronizarea au aceeași audiență autentificată ca bms_status.
create table public.bms_log_sync (
  battery_id smallint primary key check (battery_id in (1, 2)),
  reported_count bigint not null check (reported_count between 0 and 4294967295),
  last_synced_at timestamptz not null
);
create table public.bms_log_events (
  id bigint generated always as identity primary key,
  battery_id smallint not null references public.bms_log_sync (battery_id),
  elapsed_seconds bigint not null check (elapsed_seconds between 0 and 4294967295),
  event_code smallint not null check (event_code between 0 and 255),
  first_observed_at timestamptz not null
);
create index bms_log_events_battery_recent_idx on public.bms_log_events (battery_id, id desc);
create index bms_log_events_expiry_idx on public.bms_log_events (first_observed_at);

revoke all on public.bms_log_events, public.bms_log_sync from public, anon, authenticated, service_role;
grant select on public.bms_log_events, public.bms_log_sync to authenticated;
grant select, insert, update on public.bms_log_sync to service_role;
grant insert on public.bms_log_events to service_role;
grant usage on sequence public.bms_log_events_id_seq to service_role;
alter table public.bms_log_sync enable row level security;
alter table public.bms_log_events enable row level security;
create policy bms_log_sync_read on public.bms_log_sync for select to authenticated using (true);
create policy bms_log_events_read on public.bms_log_events for select to authenticated
  using (first_observed_at > (select statement_timestamp()) - interval '168 hours');

-- Import atomic pe BMS. Poziția din cadru și contorul raportat pot varia între răspunsuri.
create function public.bms_import_logbook(p_battery_id integer, p_reported_count bigint, p_entries jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  observed_at timestamptz;
begin
  if p_battery_id is null or p_battery_id not in (1, 2)
    or p_reported_count is null or p_reported_count not between 0 and 4294967295
    or jsonb_typeof(p_entries) is distinct from 'array' then
    raise exception 'Invalid logbook' using errcode = '22023';
  end if;
  if jsonb_array_length(p_entries) > least(50, p_reported_count)
    or (p_reported_count > 0 and jsonb_array_length(p_entries) = 0)
    or exists (
      select 1 from jsonb_array_elements(p_entries) as input(entry)
      where case
        when jsonb_typeof(entry) <> 'array' then true
        when jsonb_array_length(entry) <> 2 then true
        when jsonb_typeof(entry -> 0) <> 'number' or jsonb_typeof(entry -> 1) <> 'number' then true
        when (entry ->> 0) !~ '^[0-9]{1,10}$' or (entry ->> 1) !~ '^[0-9]{1,3}$' then true
        else (entry ->> 0)::bigint > 4294967295 or (entry ->> 1)::integer > 255
          or ((entry ->> 0)::bigint = 0 and (entry ->> 1)::integer = 0)
      end
    ) then
    raise exception 'Invalid logbook entries' using errcode = '22023';
  end if;

  insert into public.bms_log_sync (battery_id, reported_count, last_synced_at)
    values (p_battery_id, p_reported_count, clock_timestamp())
    on conflict (battery_id) do update
      set reported_count = excluded.reported_count, last_synced_at = clock_timestamp()
    returning last_synced_at into observed_at;

  with entries as materialized (
    select distinct (entry ->> 0)::bigint as elapsed_seconds, (entry ->> 1)::smallint as event_code,
      sha256(convert_to((entry ->> 0) || ':' || (entry ->> 1), 'UTF8')) as fingerprint
    from jsonb_array_elements(p_entries) as input(entry)
  ), inserted as (
    insert into bms_log_internal.seen (battery_id, fingerprint)
      select p_battery_id, fingerprint from entries
      on conflict do nothing
      returning fingerprint
  )
  insert into public.bms_log_events (battery_id, elapsed_seconds, event_code, first_observed_at)
    select p_battery_id, e.elapsed_seconds, e.event_code, observed_at
    from entries e join inserted i using (fingerprint)
    order by e.elapsed_seconds, e.event_code;
end;
$$;
revoke all on function public.bms_import_logbook(integer, bigint, jsonb) from public, anon, authenticated;
grant execute on function public.bms_import_logbook(integer, bigint, jsonb) to service_role;

-- Numără aparițiile distincte ale fiecărui cod în ultimele 7 zile, înainte de paginare.
create function public.bms_read_logbook(p_battery_id integer, p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with recent as (
    select id, elapsed_seconds, event_code, first_observed_at,
      count(*) over (partition by event_code) as occurrences
    from public.bms_log_events
    where battery_id = p_battery_id and first_observed_at > statement_timestamp() - interval '168 hours'
  ), page as (
    select * from recent order by id desc limit 101 offset greatest(p_offset, 0)
  )
  select jsonb_build_object(
    'last_synced_at', (select last_synced_at from public.bms_log_sync where battery_id = p_battery_id),
    'has_more', (select count(*) > 100 from page),
    'events', coalesce((select jsonb_agg(to_jsonb(e) order by e.id desc)
      from (select * from page order by id desc limit 100) e), '[]'::jsonb)
  );
$$;
revoke all on function public.bms_read_logbook(integer, integer) from public, anon, service_role;
grant execute on function public.bms_read_logbook(integer, integer) to authenticated;

-- Producția folosește deja pg_cron. RLS ascunde datele expirate chiar între două curățări.
select cron.schedule('hub-bms-log-retention', '17 * * * *',
  $job$delete from public.bms_log_events where first_observed_at <= statement_timestamp() - interval '168 hours'$job$);

commit;
