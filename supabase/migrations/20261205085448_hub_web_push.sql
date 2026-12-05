begin;

-- Abonamente HUB distincte de cele ale prototipului, accesibile doar funcțiilor server.
create table public.hub_push_subscriptions (
  endpoint text primary key check (char_length(endpoint) between 1 and 2048),
  user_id uuid not null references auth.users(id) on delete cascade,
  origin text not null,
  environment text not null check (environment in ('preview', 'production')),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  dezmembrari_enabled boolean not null default false,
  require_interaction boolean not null default false
);

create index hub_push_subscriptions_user_idx on public.hub_push_subscriptions (user_id);
create index hub_push_subscriptions_dispatch_idx
  on public.hub_push_subscriptions (environment, endpoint) where dezmembrari_enabled;
alter table public.hub_push_subscriptions enable row level security;
revoke all on public.hub_push_subscriptions from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.hub_push_subscriptions to service_role;

-- Un endpoint nu poate fi transferat altui cont sau altei origini prin reînregistrare.
create function public.hub_push_save_subscription(
  p_endpoint text, p_user_id uuid, p_origin text, p_environment text,
  p_p256dh text, p_auth text, p_require_interaction boolean
) returns boolean
language sql security invoker set search_path = ''
as $$
  with saved as (
    insert into public.hub_push_subscriptions as s
      (endpoint, user_id, origin, environment, p256dh, auth, dezmembrari_enabled, require_interaction)
    values (p_endpoint, p_user_id, p_origin, p_environment, p_p256dh, p_auth, true, p_require_interaction)
    on conflict (endpoint) do update set
      p256dh = excluded.p256dh, auth = excluded.auth, dezmembrari_enabled = true,
      require_interaction = excluded.require_interaction
    where s.user_id = excluded.user_id and s.origin = excluded.origin and s.environment = excluded.environment
    returning 1
  )
  select exists (select 1 from saved);
$$;
revoke all on function public.hub_push_save_subscription(text,uuid,text,text,text,text,boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.hub_push_save_subscription(text,uuid,text,text,text,text,boolean) to service_role;

create schema hub_push_internal;
revoke all on schema hub_push_internal from public, anon, authenticated, service_role;
grant usage on schema hub_push_internal to authenticated, service_role;

-- Revendicarea rămâne unică inclusiv dacă furnizorul a acceptat mesajul înaintea unui timeout.
create table hub_push_internal.hub_push_deliveries (
  event_id bigint not null references public.dezmembrari_solicitari_istoric(id) on delete cascade,
  endpoint_hash text not null,
  claimed_at timestamptz not null default now(),
  primary key (event_id, endpoint_hash)
);
alter table hub_push_internal.hub_push_deliveries enable row level security;
revoke all on hub_push_internal.hub_push_deliveries from public, anon, authenticated, service_role;

-- Configurația este comună, iar separarea destinatarilor rămâne controlată de originea evenimentului.
create table hub_push_internal.hub_push_dispatch_settings (
  singleton boolean primary key default true check (singleton),
  mode text not null default 'OFF' check (mode in ('OFF', 'TEST', 'LIVE')),
  dezmembrari_enabled boolean not null default false,
  request_created_enabled boolean not null default false,
  test_admin_id uuid references auth.users(id) on delete set null,
  revision bigint not null default 1,
  effective_at timestamptz not null default clock_timestamp()
);
insert into hub_push_internal.hub_push_dispatch_settings default values;
alter table hub_push_internal.hub_push_dispatch_settings enable row level security;
revoke all on hub_push_internal.hub_push_dispatch_settings from public, anon, authenticated, service_role;

-- Panoul folosește sesiunea HUB. Doar rolul Admin poate citi sau schimba setările globale.
create function hub_push_internal.hub_push_admin_settings(
  p_mode text, p_dezmembrari_enabled boolean, p_request_created_enabled boolean,
  p_test_admin_id uuid, p_revision bigint
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  current_settings hub_push_internal.hub_push_dispatch_settings%rowtype;
  admins jsonb;
begin
  if not exists (
    select 1 from public.auth_profiles p join auth.users u on u.id = p.id
    where p.id = (select auth.uid()) and p.rol_id = 1 and not coalesce(u.is_anonymous, false)
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
  ) then
    raise exception using errcode = '42501', message = 'Acces rezervat administratorilor HUB.';
  end if;

  if p_mode is not null then
    if p_mode not in ('OFF', 'TEST', 'LIVE') or p_dezmembrari_enabled is null or p_request_created_enabled is null then
      raise exception using errcode = '22023', message = 'Setările de notificare sunt incomplete.';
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
    if (current_settings.mode, current_settings.dezmembrari_enabled,
        current_settings.request_created_enabled, current_settings.test_admin_id)
        is distinct from (p_mode, p_dezmembrari_enabled, p_request_created_enabled, p_test_admin_id) then
      update hub_push_internal.hub_push_dispatch_settings
      set mode = p_mode, dezmembrari_enabled = p_dezmembrari_enabled,
          request_created_enabled = p_request_created_enabled, test_admin_id = p_test_admin_id,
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
    'revision', current_settings.revision::text, 'admins', admins
  );
end;
$$;

create function public.hub_push_admin_settings(
  p_mode text default null, p_dezmembrari_enabled boolean default null,
  p_request_created_enabled boolean default null, p_test_admin_id uuid default null, p_revision bigint default null
) returns jsonb
language sql security invoker set search_path = ''
as $$
  select hub_push_internal.hub_push_admin_settings(
    p_mode, p_dezmembrari_enabled, p_request_created_enabled, p_test_admin_id, p_revision
  );
$$;

revoke all on function hub_push_internal.hub_push_admin_settings(text,boolean,boolean,uuid,bigint),
  public.hub_push_admin_settings(text,boolean,boolean,uuid,bigint) from public, anon, authenticated, service_role;
grant execute on function hub_push_internal.hub_push_admin_settings(text,boolean,boolean,uuid,bigint),
  public.hub_push_admin_settings(text,boolean,boolean,uuid,bigint) to authenticated;

-- Fixăm originea și revizia la crearea evenimentului. Schimbarea setărilor nu reia coada veche.
create table hub_push_internal.hub_push_queued_events (
  event_id bigint primary key references public.dezmembrari_solicitari_istoric(id) on delete cascade,
  source_origin text not null,
  settings_revision bigint not null
);
alter table hub_push_internal.hub_push_queued_events enable row level security;
revoke all on hub_push_internal.hub_push_queued_events from public, anon, authenticated, service_role;

-- Citirea privilegiată este limitată la evenimentele create și la destinatarii autorizați.
create function hub_push_internal.hub_push_claim_created(
  p_event_id bigint, p_settings_revision bigint, p_source_origin text, p_environment text, p_origins text[]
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
    join hub_push_internal.hub_push_queued_events q on q.event_id = h.id
    join hub_push_internal.hub_push_dispatch_settings g on g.singleton and g.revision = q.settings_revision
    join public.hub_push_subscriptions s on s.environment = p_environment and s.dezmembrari_enabled
    join public.auth_profiles p on p.id = s.user_id
    join auth.users u on u.id = s.user_id
    where h.id = p_event_id and h.actiune = 'created'
      and q.settings_revision = p_settings_revision and q.source_origin = p_source_origin
      and h.created_at >= g.effective_at and g.dezmembrari_enabled and g.request_created_enabled
      and not coalesce(u.is_anonymous, false) and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and p_source_origin = any(p_origins) and s.origin = any(p_origins)
      and (
        (g.mode = 'TEST' and p.rol_id = 1 and s.user_id = g.test_admin_id)
        or (g.mode = 'LIVE' and s.user_id <> h.actor_id and s.user_id <> r.created_by
          and (p.rol_id = 1 or coalesce((p.permissions ->> 'dezmembrari_solicitari')::boolean, false)))
      )
  ), claimed as (
    insert into hub_push_internal.hub_push_deliveries (event_id, endpoint_hash)
    select p_event_id, e.endpoint_hash from eligible e
    where not exists (
      select 1 from hub_push_internal.hub_push_deliveries d
      where d.event_id = p_event_id and d.endpoint_hash = e.endpoint_hash
    )
    order by e.endpoint_hash limit 10
    on conflict do nothing
    returning endpoint_hash
  )
  select e.request_id, e.endpoint, e.user_id, e.origin, e.p256dh, e.auth, e.require_interaction
  from eligible e join claimed c using (endpoint_hash);
$$;

create function public.hub_push_claim_created(
  p_event_id bigint, p_settings_revision bigint, p_source_origin text, p_environment text, p_origins text[]
)
returns table (
  request_id text, endpoint text, user_id uuid, origin text,
  p256dh text, auth text, require_interaction boolean
)
language sql security invoker set search_path = ''
as $$
  select * from hub_push_internal.hub_push_claim_created(
    p_event_id, p_settings_revision, p_source_origin, p_environment, p_origins
  );
$$;

revoke all on function hub_push_internal.hub_push_claim_created(bigint,bigint,text,text,text[]),
  public.hub_push_claim_created(bigint,bigint,text,text,text[]) from public, anon, authenticated, service_role;
grant execute on function hub_push_internal.hub_push_claim_created(bigint,bigint,text,text,text[]),
  public.hub_push_claim_created(bigint,bigint,text,text,text[]) to service_role;

-- pg_net expediază numai după commit. Orice eroare de înrolare rămâne izolată de crearea solicitării.
create function hub_push_internal.hub_push_enqueue_created()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  dispatch_url text;
  dispatch_secret text;
  source_origin text;
  settings_revision bigint;
begin
  select revision into settings_revision from hub_push_internal.hub_push_dispatch_settings
  where mode in ('TEST', 'LIVE') and dezmembrari_enabled and request_created_enabled and new.created_at >= effective_at;
  if settings_revision is null then
    return new;
  end if;
  -- PostgREST furnizează antetul Origin; o scriere fără origine nu intră în niciun mediu de livrare.
  source_origin := nullif(current_setting('request.headers', true), '')::jsonb ->> 'origin';
  if source_origin is null or char_length(source_origin) > 512 or source_origin not like 'https://%' then
    return new;
  end if;
  select decrypted_secret into dispatch_url from vault.decrypted_secrets where name = 'hub_push_dispatch_url';
  select decrypted_secret into dispatch_secret from vault.decrypted_secrets where name = 'hub_push_dispatch_secret';
  if dispatch_url is null or dispatch_secret is null then
    return new;
  end if;
  insert into hub_push_internal.hub_push_queued_events (event_id, source_origin, settings_revision)
  values (new.id, source_origin, settings_revision);
  perform net.http_post(
    url := dispatch_url,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-HUB-Dispatch-Secret', dispatch_secret),
    body := jsonb_build_object('kind', 'request-created', 'eventId', new.id::text,
      'sourceOrigin', source_origin, 'settingsRevision', settings_revision::text),
    timeout_milliseconds := 30000
  );
  return new;
exception when others then
  raise warning 'Notificarea HUB nu a putut fi programată (%).', sqlstate;
  return new;
end;
$$;
revoke all on function hub_push_internal.hub_push_enqueue_created() from public, anon, authenticated, service_role;

create trigger hub_push_request_created after insert on public.dezmembrari_solicitari_istoric
for each row when (new.actiune = 'created') execute function hub_push_internal.hub_push_enqueue_created();

commit;
