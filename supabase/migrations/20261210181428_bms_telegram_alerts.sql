begin;

-- Starea alertelor rămâne în schema internă, cu câte un rând pentru fiecare baterie și prag.
create schema bms_alert_internal;
revoke all on schema bms_alert_internal from public, anon, authenticated, service_role;

create table bms_alert_internal.alert_state (
  battery_id integer not null check (battery_id in (1, 2)),
  threshold integer not null check (threshold in (50, 20, 10)),
  reading_at timestamptz not null default '-infinity',
  pending_soc numeric check (pending_soc >= 0 and pending_soc < threshold),
  delivered boolean not null default false,
  claim_id uuid,
  claim_until timestamptz,
  primary key (battery_id, threshold),
  check ((claim_id is null) = (claim_until is null)),
  check (claim_id is null or pending_soc is not null),
  check (not delivered or pending_soc is null)
);

alter table bms_alert_internal.alert_state enable row level security;
revoke all on bms_alert_internal.alert_state from public, anon, authenticated, service_role;

insert into bms_alert_internal.alert_state (battery_id, threshold)
values (1, 50), (1, 20), (1, 10), (2, 50), (2, 20), (2, 10);

-- Revendicarea atomică serializează cererile pentru aceeași baterie.
create function public.bms_claim_alerts(p_battery_id integer, p_soc numeric, p_reading_at timestamptz)
returns table (threshold integer, soc numeric, claim_id uuid)
language plpgsql security definer set search_path = ''
as $$
declare
  state bms_alert_internal.alert_state%rowtype;
  pending numeric;
  claim_expires_at timestamptz;
  new_claim uuid := pg_catalog.gen_random_uuid();
begin
  if p_battery_id is null or p_battery_id not in (1, 2)
    or p_soc is null or p_soc not between 0 and 100
    or p_reading_at is null or not pg_catalog.isfinite(p_reading_at) then
    return;
  end if;

  for state in
    select s.* from bms_alert_internal.alert_state s
    where s.battery_id = p_battery_id
    order by s.threshold desc
    for update
  loop
    if p_reading_at < state.reading_at then
      continue;
    end if;

    if p_soc > 55 then
      update bms_alert_internal.alert_state s
      set reading_at = p_reading_at, pending_soc = null, delivered = false,
          claim_id = null, claim_until = null
      where s.battery_id = p_battery_id and s.threshold = state.threshold;
      continue;
    end if;

    pending := state.pending_soc;
    if not state.delivered and p_soc < state.threshold then
      pending := coalesce(pending, p_soc);
    end if;

    claim_expires_at := pg_catalog.clock_timestamp() + interval '60 seconds';
    if pending is not null
      and (state.claim_until is null or state.claim_until <= pg_catalog.clock_timestamp()) then
      update bms_alert_internal.alert_state s
      set reading_at = p_reading_at, pending_soc = pending,
          claim_id = new_claim, claim_until = claim_expires_at
      where s.battery_id = p_battery_id and s.threshold = state.threshold;

      threshold := state.threshold;
      soc := pending;
      claim_id := new_claim;
      return next;
    else
      update bms_alert_internal.alert_state s
      set reading_at = p_reading_at
      where s.battery_id = p_battery_id and s.threshold = state.threshold;
    end if;
  end loop;
end;
$$;

-- Numai deținătorul revendicării poate confirma sau elibera o livrare.
create function public.bms_finish_alert(p_battery_id integer, p_threshold integer, p_claim_id uuid, p_delivered boolean)
returns void
language sql security definer set search_path = ''
as $$
  update bms_alert_internal.alert_state s
  set delivered = p_delivered,
      pending_soc = case when p_delivered then null else s.pending_soc end,
      claim_id = null,
      claim_until = null
  where s.battery_id = p_battery_id and s.threshold = p_threshold
    and s.claim_id = p_claim_id and p_delivered is not null;
$$;

revoke all on function public.bms_claim_alerts(integer, numeric, timestamptz),
  public.bms_finish_alert(integer, integer, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.bms_claim_alerts(integer, numeric, timestamptz),
  public.bms_finish_alert(integer, integer, uuid, boolean) to service_role;

commit;
