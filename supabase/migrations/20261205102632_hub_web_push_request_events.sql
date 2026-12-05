begin;

-- Adaugă evenimentele fără să activeze comutatoarele sau să schimbe modul curent.
alter table hub_push_internal.hub_push_dispatch_settings
  add column request_claimed_enabled boolean not null default false,
  add column part_observation_enabled boolean not null default false,
  add column part_status_enabled boolean not null default false,
  add column search_completed_enabled boolean not null default false,
  add column unclaimed_reminder_enabled boolean not null default false,
  add column first_reminder_minutes integer not null default 15,
  add column second_reminder_minutes integer not null default 30,
  add constraint hub_push_reminder_thresholds_ordered
    check (first_reminder_minutes > 0 and second_reminder_minutes > first_reminder_minutes);

-- Pragul zero este rezervat evenimentelor obișnuite. Reminderele refolosesc coada și registrul.
alter table hub_push_internal.hub_push_queued_events
  add column event_kind text not null default 'request-created',
  add column reminder_minutes integer not null default 0,
  drop constraint hub_push_queued_events_pkey,
  add primary key (event_id, reminder_minutes),
  add constraint hub_push_queue_kind_threshold check (
    (event_kind = 'request-unclaimed-reminder' and reminder_minutes > 0)
    or (event_kind in ('request-created', 'request-claimed', 'part-observation-changed', 'part-status-updated', 'search-completed')
      and reminder_minutes = 0)
  );

alter table hub_push_internal.hub_push_deliveries
  add column reminder_minutes integer not null default 0 check (reminder_minutes >= 0),
  drop constraint hub_push_deliveries_pkey,
  add primary key (event_id, reminder_minutes, endpoint_hash);

-- Originea solicitării rămâne disponibilă pentru cron chiar dacă evenimentul de creare este oprit.
create table hub_push_internal.hub_push_request_origins (
  request_id bigint primary key references public.dezmembrari_solicitari(id) on delete cascade,
  created_event_id bigint not null unique references public.dezmembrari_solicitari_istoric(id) on delete cascade,
  source_origin text not null
);
alter table hub_push_internal.hub_push_request_origins enable row level security;
revoke all on hub_push_internal.hub_push_request_origins from public, anon, authenticated, service_role;

-- Un rând din istoric produce cel mult un eveniment. La o salvare comună preferăm statusul,
-- iar observația rămâne eligibilă când comutatorul de status este oprit.
create function hub_push_internal.hub_push_request_event_kind(
  p_action text, p_details jsonb, p_settings hub_push_internal.hub_push_dispatch_settings
) returns text
language sql immutable security invoker set search_path = ''
as $$
  select case
    when p_action = 'created' and p_settings.request_created_enabled then 'request-created'
    when p_action = 'claimed' and p_settings.request_claimed_enabled then 'request-claimed'
    when p_action = 'checked' and p_settings.search_completed_enabled then 'search-completed'
    when p_action = 'part_updated' and p_settings.part_status_enabled
      and p_details ->> 'status' is distinct from p_details ->> 'status_anterior'
      then 'part-status-updated'
    when p_action = 'part_updated' and p_settings.part_observation_enabled
      and p_details -> 'observatii_modificate' = 'true'::jsonb then 'part-observation-changed'
  end;
$$;
revoke all on function hub_push_internal.hub_push_request_event_kind(text,jsonb,hub_push_internal.hub_push_dispatch_settings)
  from public, anon, authenticated, service_role;

-- NULL la comutatoarele adăugate înseamnă că vechiul panou își păstrează contractul.
create function hub_push_internal.hub_push_admin_event_settings(
  p_mode text, p_dezmembrari_enabled boolean, p_request_created_enabled boolean,
  p_test_admin_id uuid, p_revision bigint, p_event_switches jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  current_settings hub_push_internal.hub_push_dispatch_settings%rowtype;
  admins jsonb;
  request_claimed boolean;
  part_observation boolean;
  part_status boolean;
  search_completed boolean;
  unclaimed_reminder boolean;
  first_minutes integer;
  second_minutes integer;
begin
  if not exists (
    select 1 from public.auth_profiles p join auth.users u on u.id = p.id
    where p.id = (select auth.uid()) and p.rol_id = 1 and not coalesce(u.is_anonymous, false)
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception using errcode = '42501', message = 'Acces rezervat administratorilor HUB.';
  end if;

  if p_mode is not null then
    if p_mode not in ('OFF', 'TEST', 'LIVE') or p_dezmembrari_enabled is null or p_request_created_enabled is null
      or (p_event_switches is not null and (
        jsonb_typeof(p_event_switches) is distinct from 'object'
        or jsonb_typeof(p_event_switches -> 'requestClaimed') is distinct from 'boolean'
        or jsonb_typeof(p_event_switches -> 'partObservation') is distinct from 'boolean'
        or jsonb_typeof(p_event_switches -> 'partStatus') is distinct from 'boolean'
        or jsonb_typeof(p_event_switches -> 'searchCompleted') is distinct from 'boolean'
        or (p_event_switches ? 'unclaimedReminder'
          and jsonb_typeof(p_event_switches -> 'unclaimedReminder') is distinct from 'boolean')
      )) then
      raise exception using errcode = '22023', message = 'Setările de notificare sunt incomplete.';
    end if;
    if (p_event_switches ? 'firstReminderMinutes' and (
        jsonb_typeof(p_event_switches -> 'firstReminderMinutes') is distinct from 'number'
        or (p_event_switches ->> 'firstReminderMinutes') !~ '^[1-9][0-9]{0,9}$'
      )) or (p_event_switches ? 'secondReminderMinutes' and (
        jsonb_typeof(p_event_switches -> 'secondReminderMinutes') is distinct from 'number'
        or (p_event_switches ->> 'secondReminderMinutes') !~ '^[1-9][0-9]{0,9}$'
      )) then
      raise exception using errcode = '22023', message = 'Pragurile trebuie să fie minute întregi pozitive.';
    end if;
    if (p_mode = 'TEST' or p_test_admin_id is not null) and not exists (
      select 1 from public.auth_profiles p join auth.users u on u.id = p.id
      where p.id = p_test_admin_id and p.rol_id = 1 and not coalesce(u.is_anonymous, false)
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    ) then
      raise exception using errcode = '22023', message = 'Alege un cont de administrator activ.';
    end if;
    select * into current_settings from hub_push_internal.hub_push_dispatch_settings where singleton for update;
    if current_settings.revision is distinct from p_revision then
      raise exception using errcode = 'PT409', message = 'Setările au fost schimbate. Reîncarcă panoul.';
    end if;
    request_claimed := coalesce((p_event_switches ->> 'requestClaimed')::boolean, current_settings.request_claimed_enabled);
    part_observation := coalesce((p_event_switches ->> 'partObservation')::boolean, current_settings.part_observation_enabled);
    part_status := coalesce((p_event_switches ->> 'partStatus')::boolean, current_settings.part_status_enabled);
    search_completed := coalesce((p_event_switches ->> 'searchCompleted')::boolean, current_settings.search_completed_enabled);
    unclaimed_reminder := coalesce((p_event_switches ->> 'unclaimedReminder')::boolean, current_settings.unclaimed_reminder_enabled);
    if (p_event_switches ->> 'firstReminderMinutes')::bigint > 2147483647
      or (p_event_switches ->> 'secondReminderMinutes')::bigint > 2147483647 then
      raise exception using errcode = '22023', message = 'Pragurile depășesc intervalul acceptat.';
    end if;
    first_minutes := coalesce((p_event_switches ->> 'firstReminderMinutes')::integer, current_settings.first_reminder_minutes);
    second_minutes := coalesce((p_event_switches ->> 'secondReminderMinutes')::integer, current_settings.second_reminder_minutes);
    if first_minutes >= second_minutes then
      raise exception using errcode = '22023', message = 'Primul prag trebuie să fie mai mic decât al doilea.';
    end if;
    if (current_settings.mode, current_settings.dezmembrari_enabled, current_settings.request_created_enabled,
        current_settings.test_admin_id, current_settings.request_claimed_enabled, current_settings.part_observation_enabled,
        current_settings.part_status_enabled, current_settings.search_completed_enabled,
        current_settings.unclaimed_reminder_enabled, current_settings.first_reminder_minutes, current_settings.second_reminder_minutes)
        is distinct from (p_mode, p_dezmembrari_enabled, p_request_created_enabled, p_test_admin_id,
          request_claimed, part_observation, part_status, search_completed, unclaimed_reminder, first_minutes, second_minutes) then
      update hub_push_internal.hub_push_dispatch_settings
      set mode = p_mode, dezmembrari_enabled = p_dezmembrari_enabled,
          request_created_enabled = p_request_created_enabled, test_admin_id = p_test_admin_id,
          request_claimed_enabled = request_claimed, part_observation_enabled = part_observation,
          part_status_enabled = part_status, search_completed_enabled = search_completed,
          unclaimed_reminder_enabled = unclaimed_reminder, first_reminder_minutes = first_minutes,
          second_reminder_minutes = second_minutes,
          revision = revision + 1, effective_at = clock_timestamp()
      where singleton returning * into current_settings;
    end if;
  else
    select * into current_settings from hub_push_internal.hub_push_dispatch_settings where singleton;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'label',
      coalesce(nullif(btrim(concat_ws(' ', p.prenume, p.nume)), ''), nullif(btrim(p.porecla), ''), u.email, p.id::text))
    order by p.nume, p.prenume, p.id), '[]'::jsonb) into admins
  from public.auth_profiles p join auth.users u on u.id = p.id
  where p.rol_id = 1 and not coalesce(u.is_anonymous, false) and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= now());

  return jsonb_build_object(
    'mode', current_settings.mode, 'dezmembrariEnabled', current_settings.dezmembrari_enabled,
    'requestCreatedEnabled', current_settings.request_created_enabled, 'testAdminId', current_settings.test_admin_id,
    'requestClaimedEnabled', current_settings.request_claimed_enabled,
    'partObservationEnabled', current_settings.part_observation_enabled, 'partStatusEnabled', current_settings.part_status_enabled,
    'searchCompletedEnabled', current_settings.search_completed_enabled,
    'unclaimedReminderEnabled', current_settings.unclaimed_reminder_enabled, 'firstReminderMinutes', current_settings.first_reminder_minutes,
    'secondReminderMinutes', current_settings.second_reminder_minutes, 'revision', current_settings.revision::text, 'admins', admins
  );
end;
$$;

create function public.hub_push_admin_event_settings(
  p_mode text default null, p_dezmembrari_enabled boolean default null, p_request_created_enabled boolean default null,
  p_test_admin_id uuid default null, p_revision bigint default null, p_event_switches jsonb default null
) returns jsonb
language sql security invoker set search_path = ''
as $$
  select hub_push_internal.hub_push_admin_event_settings(
    p_mode, p_dezmembrari_enabled, p_request_created_enabled, p_test_admin_id, p_revision, p_event_switches
  );
$$;

create or replace function hub_push_internal.hub_push_admin_settings(
  p_mode text, p_dezmembrari_enabled boolean, p_request_created_enabled boolean,
  p_test_admin_id uuid, p_revision bigint
) returns jsonb
language sql security invoker set search_path = ''
as $$
  select hub_push_internal.hub_push_admin_event_settings(
    p_mode, p_dezmembrari_enabled, p_request_created_enabled, p_test_admin_id, p_revision, null
  );
$$;

revoke all on function hub_push_internal.hub_push_admin_event_settings(text,boolean,boolean,uuid,bigint,jsonb),
  public.hub_push_admin_event_settings(text,boolean,boolean,uuid,bigint,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function hub_push_internal.hub_push_admin_event_settings(text,boolean,boolean,uuid,bigint,jsonb),
  public.hub_push_admin_event_settings(text,boolean,boolean,uuid,bigint,jsonb) to authenticated;

-- Preferințele noi se aplică numai pragurilor care expiră după data ultimei configurări.
create function hub_push_internal.hub_push_unclaimed_reminder_due(
  p_request public.dezmembrari_solicitari, p_settings hub_push_internal.hub_push_dispatch_settings,
  p_minutes integer, p_checked_at timestamptz
) returns boolean
language sql stable security invoker set search_path = ''
as $$
  select p_settings.mode in ('TEST', 'LIVE') and p_settings.dezmembrari_enabled and p_settings.unclaimed_reminder_enabled
    and p_request.status = 'unclaimed' and p_request.responsabil_id is null and p_request.closed_at is null
    and p_minutes in (p_settings.first_reminder_minutes, p_settings.second_reminder_minutes)
    and p_request.created_at + pg_catalog.make_interval(mins => p_minutes) > p_settings.effective_at
    and p_request.created_at + pg_catalog.make_interval(mins => p_minutes) <= p_checked_at;
$$;
revoke all on function hub_push_internal.hub_push_unclaimed_reminder_due(
  public.dezmembrari_solicitari,hub_push_internal.hub_push_dispatch_settings,integer,timestamptz
) from public, anon, authenticated, service_role;

-- Fiecare lot reconfirmă originea, evenimentul, activarea și accesul actual al destinatarilor.
create function hub_push_internal.hub_push_claim_event(
  p_event_id bigint, p_event_kind text, p_settings_revision bigint,
  p_source_origin text, p_environment text, p_origins text[], p_reminder_minutes integer
)
returns table (
  request_id text, endpoint text, user_id uuid, origin text,
  p256dh text, auth text, require_interaction boolean
)
language sql security definer set search_path = ''
as $$
  with eligible as materialized (
    select h.solicitare_id::text as request_id, s.endpoint, s.user_id, s.origin,
           s.p256dh, s.auth, s.require_interaction,
           pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(s.endpoint, 'UTF8')), 'hex') as endpoint_hash
    from public.dezmembrari_solicitari_istoric h
    join public.dezmembrari_solicitari r on r.id = h.solicitare_id
    join hub_push_internal.hub_push_queued_events q on q.event_id = h.id and q.reminder_minutes = p_reminder_minutes
    join hub_push_internal.hub_push_dispatch_settings g on g.singleton and g.revision = q.settings_revision
    join public.hub_push_subscriptions s on s.environment = p_environment and s.dezmembrari_enabled
    join public.auth_profiles p on p.id = s.user_id
    join auth.users u on u.id = s.user_id
    where h.id = p_event_id and q.event_kind = p_event_kind
      and q.settings_revision = p_settings_revision and q.source_origin = p_source_origin
      and (
        (q.reminder_minutes = 0 and h.created_at >= g.effective_at and g.dezmembrari_enabled
          and q.event_kind = hub_push_internal.hub_push_request_event_kind(h.actiune, h.detalii, g))
        or (q.event_kind = 'request-unclaimed-reminder' and h.actiune = 'created'
          and hub_push_internal.hub_push_unclaimed_reminder_due(r, g, q.reminder_minutes, clock_timestamp()))
      )
      and not coalesce(u.is_anonymous, false) and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and p_source_origin = any(p_origins) and s.origin = any(p_origins)
      and (
        (g.mode = 'TEST' and p.rol_id = 1 and s.user_id = g.test_admin_id)
        or (g.mode = 'LIVE' and s.user_id <> h.actor_id
          and (p.rol_id = 1 or coalesce((p.permissions ->> 'dezmembrari_solicitari')::boolean, false))
          and case q.event_kind
            when 'request-created' then s.user_id <> r.created_by
            when 'request-unclaimed-reminder' then s.user_id <> r.created_by
            when 'request-claimed' then s.user_id = r.created_by
            when 'search-completed' then s.user_id = r.created_by
            when 'part-observation-changed' then s.user_id = r.responsabil_id
            when 'part-status-updated' then s.user_id = r.responsabil_id
            else false
          end)
      )
  ), claimed as (
    insert into hub_push_internal.hub_push_deliveries (event_id, reminder_minutes, endpoint_hash)
    select p_event_id, p_reminder_minutes, e.endpoint_hash from eligible e
    where not exists (
      select 1 from hub_push_internal.hub_push_deliveries d
      where d.event_id = p_event_id and d.reminder_minutes = p_reminder_minutes and d.endpoint_hash = e.endpoint_hash
    )
    order by e.endpoint_hash limit 10
    on conflict do nothing
    returning endpoint_hash
  )
  select e.request_id, e.endpoint, e.user_id, e.origin, e.p256dh, e.auth, e.require_interaction
  from eligible e join claimed c using (endpoint_hash);
$$;

create function public.hub_push_claim_event(
  p_event_id bigint, p_event_kind text, p_settings_revision bigint,
  p_source_origin text, p_environment text, p_origins text[], p_reminder_minutes integer default 0
)
returns table (
  request_id text, endpoint text, user_id uuid, origin text,
  p256dh text, auth text, require_interaction boolean
)
language sql security invoker set search_path = ''
as $$
  select * from hub_push_internal.hub_push_claim_event(
    p_event_id, p_event_kind, p_settings_revision, p_source_origin, p_environment, p_origins, p_reminder_minutes
  );
$$;

-- Funcția Edge deja publicată continuă să poată revendica solicitările noi în timpul actualizării.
create or replace function hub_push_internal.hub_push_claim_created(
  p_event_id bigint, p_settings_revision bigint, p_source_origin text, p_environment text, p_origins text[]
)
returns table (
  request_id text, endpoint text, user_id uuid, origin text,
  p256dh text, auth text, require_interaction boolean
)
language sql security invoker set search_path = ''
as $$
  select * from hub_push_internal.hub_push_claim_event(
    p_event_id, 'request-created', p_settings_revision, p_source_origin, p_environment, p_origins, 0
  );
$$;

revoke all on function hub_push_internal.hub_push_claim_event(bigint,text,bigint,text,text,text[],integer),
  public.hub_push_claim_event(bigint,text,bigint,text,text,text[],integer) from public, anon, authenticated, service_role;
grant execute on function hub_push_internal.hub_push_claim_event(bigint,text,bigint,text,text,text[],integer),
  public.hub_push_claim_event(bigint,text,bigint,text,text,text[],integer) to service_role;

-- Ultima verificare înaintea apelului către furnizor, fără blocarea solicitării.
create function hub_push_internal.hub_push_reminder_sendable(
  p_event_id bigint, p_settings_revision bigint, p_source_origin text, p_reminder_minutes integer
) returns boolean
language sql volatile security definer set search_path = ''
as $$
  select exists (
    select 1
    from hub_push_internal.hub_push_queued_events q
    join hub_push_internal.hub_push_request_origins o on o.created_event_id = q.event_id and o.source_origin = q.source_origin
    join public.dezmembrari_solicitari r on r.id = o.request_id
    join hub_push_internal.hub_push_dispatch_settings g on g.singleton and g.revision = q.settings_revision
    where q.event_id = p_event_id and q.settings_revision = p_settings_revision
      and q.event_kind = 'request-unclaimed-reminder' and q.source_origin = p_source_origin
      and q.reminder_minutes = p_reminder_minutes
      and hub_push_internal.hub_push_unclaimed_reminder_due(r, g, q.reminder_minutes, clock_timestamp())
  );
$$;

create function public.hub_push_reminder_sendable(
  p_event_id bigint, p_settings_revision bigint, p_source_origin text, p_reminder_minutes integer
) returns boolean
language sql volatile security invoker set search_path = ''
as $$
  select hub_push_internal.hub_push_reminder_sendable(
    p_event_id, p_settings_revision, p_source_origin, p_reminder_minutes
  );
$$;
revoke all on function hub_push_internal.hub_push_reminder_sendable(bigint,bigint,text,integer),
  public.hub_push_reminder_sendable(bigint,bigint,text,integer) from public, anon, authenticated, service_role;
grant execute on function hub_push_internal.hub_push_reminder_sendable(bigint,bigint,text,integer),
  public.hub_push_reminder_sendable(bigint,bigint,text,integer) to service_role;

-- Aceeași funcție de înrolare deservește triggerul și cronul, cu cheie atomică pe eveniment și prag.
create function hub_push_internal.hub_push_schedule_dispatch(
  p_event_id bigint, p_kind text, p_origin text, p_revision bigint, p_reminder_minutes integer default 0
) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare
  dispatch_url text;
  dispatch_secret text;
  payload jsonb;
begin
  select decrypted_secret into dispatch_url from vault.decrypted_secrets where name = 'hub_push_dispatch_url';
  select decrypted_secret into dispatch_secret from vault.decrypted_secrets where name = 'hub_push_dispatch_secret';
  if dispatch_url is null or dispatch_secret is null then
    return false;
  end if;
  insert into hub_push_internal.hub_push_queued_events (event_id, source_origin, settings_revision, event_kind, reminder_minutes)
  values (p_event_id, p_origin, p_revision, p_kind, p_reminder_minutes)
  on conflict (event_id, reminder_minutes) do nothing;
  if not found then
    return false;
  end if;
  payload := jsonb_build_object('kind', p_kind, 'eventId', p_event_id::text,
    'sourceOrigin', p_origin, 'settingsRevision', p_revision::text);
  if p_reminder_minutes > 0 then
    payload := payload || jsonb_build_object('reminderMinutes', p_reminder_minutes);
  end if;
  perform net.http_post(
    url := dispatch_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-HUB-Dispatch-Secret', dispatch_secret),
    body := payload,
    timeout_milliseconds := 30000
  );
  return true;
end;
$$;
revoke all on function hub_push_internal.hub_push_schedule_dispatch(bigint,text,text,bigint,integer)
  from public, anon, authenticated, service_role;

-- Păstrăm originea chiar în OFF, fără să programăm vreo notificare în această etapă.
create function hub_push_internal.hub_push_remember_request_origin()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  source_origin text;
begin
  source_origin := nullif(current_setting('request.headers', true), '')::jsonb ->> 'origin';
  if source_origin like 'https://%' and char_length(source_origin) <= 512 then
    insert into hub_push_internal.hub_push_request_origins (request_id, created_event_id, source_origin)
    values (new.solicitare_id, new.id, source_origin) on conflict (request_id) do nothing;
  end if;
  return new;
exception when others then
  raise warning 'Originea solicitării pentru Web Push nu a putut fi salvată (%).', sqlstate;
  return new;
end;
$$;
revoke all on function hub_push_internal.hub_push_remember_request_origin() from public, anon, authenticated, service_role;

create trigger hub_push_remember_request_origin after insert on public.dezmembrari_solicitari_istoric
for each row when (new.actiune = 'created') execute function hub_push_internal.hub_push_remember_request_origin();

-- Păstrăm funcția legată de triggerul existent și extindem filtrul la evenimentele noi.
create or replace function hub_push_internal.hub_push_enqueue_created()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  source_origin text;
  settings_revision bigint;
  notification_kind text;
begin
  select g.revision, hub_push_internal.hub_push_request_event_kind(new.actiune, new.detalii, g)
  into settings_revision, notification_kind
  from hub_push_internal.hub_push_dispatch_settings g
  where g.mode in ('TEST', 'LIVE') and g.dezmembrari_enabled and new.created_at >= g.effective_at;
  if notification_kind is null then
    return new;
  end if;
  source_origin := nullif(current_setting('request.headers', true), '')::jsonb ->> 'origin';
  if source_origin is null or char_length(source_origin) > 512 or source_origin not like 'https://%' then
    return new;
  end if;
  perform hub_push_internal.hub_push_schedule_dispatch(new.id, notification_kind, source_origin, settings_revision);
  return new;
exception when others then
  raise warning 'Notificarea HUB nu a putut fi programată (%).', sqlstate;
  return new;
end;
$$;

create or replace trigger hub_push_request_created after insert on public.dezmembrari_solicitari_istoric
for each row when (new.actiune in ('created', 'claimed', 'part_updated', 'checked'))
execute function hub_push_internal.hub_push_enqueue_created();

-- Cronul citește doar intervalul scadent după ultima configurare, fără blocări pe solicitări.
create function hub_push_internal.hub_push_enqueue_unclaimed_reminders()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  settings hub_push_internal.hub_push_dispatch_settings%rowtype;
  scan_at timestamptz := clock_timestamp();
  candidate record;
  enqueued integer := 0;
begin
  select * into settings from hub_push_internal.hub_push_dispatch_settings
  where singleton and mode in ('TEST', 'LIVE') and dezmembrari_enabled and unclaimed_reminder_enabled;
  if not found then
    return 0;
  end if;
  for candidate in
    select o.created_event_id, o.source_origin, threshold.minutes
    from (values (settings.first_reminder_minutes), (settings.second_reminder_minutes)) threshold(minutes)
    join public.dezmembrari_solicitari r on r.status = 'unclaimed' and r.responsabil_id is null and r.closed_at is null
      and r.created_at > settings.effective_at - pg_catalog.make_interval(mins => threshold.minutes)
      and r.created_at <= scan_at - pg_catalog.make_interval(mins => threshold.minutes)
    join hub_push_internal.hub_push_request_origins o on o.request_id = r.id
    where not exists (
      select 1 from hub_push_internal.hub_push_queued_events q
      where q.event_id = o.created_event_id and q.reminder_minutes = threshold.minutes
    )
    order by r.created_at + pg_catalog.make_interval(mins => threshold.minutes), o.created_event_id
    limit 100
  loop
    begin
      if hub_push_internal.hub_push_schedule_dispatch(candidate.created_event_id, 'request-unclaimed-reminder',
          candidate.source_origin, settings.revision, candidate.minutes) then
        enqueued := enqueued + 1;
      end if;
    exception when others then
      raise warning 'Reminderul HUB nu a putut fi programat (%).', sqlstate;
    end;
  end loop;
  return enqueued;
end;
$$;
revoke all on function hub_push_internal.hub_push_enqueue_unclaimed_reminders() from public, anon, authenticated, service_role;

select cron.schedule('hub-push-unclaimed-reminders', '* * * * *',
  'select hub_push_internal.hub_push_enqueue_unclaimed_reminders();');

commit;
