begin;

-- Registrul de solicitări, separat de inventarul Dezmembrări.
create table public.dezmembrari_solicitari (
  id bigint generated always as identity primary key,
  vehicul text not null check (char_length(btrim(vehicul)) between 1 and 80),
  vin text check (char_length(vin) between 1 and 17 and vin = upper(btrim(vin))),
  an_fabricatie smallint check (an_fabricatie between 1900 and 2099),
  motorizare text check (char_length(btrim(motorizare)) between 1 and 60),
  observatii text check (char_length(observatii) <= 1200),
  status text not null default 'unclaimed' check (status in ('unclaimed', 'searching', 'checked', 'closed')),
  created_by uuid not null references public.auth_profiles(id),
  responsabil_id uuid references public.auth_profiles(id),
  first_viewed_by uuid references public.auth_profiles(id),
  created_at timestamptz not null default clock_timestamp(),
  first_viewed_at timestamptz,
  claimed_at timestamptz,
  checked_at timestamptz,
  closed_at timestamptz,
  check ((first_viewed_at is null) = (first_viewed_by is null)),
  check (first_viewed_by is distinct from created_by),
  check (first_viewed_at is null or first_viewed_at >= created_at),
  check ((responsabil_id is null) = (claimed_at is null)),
  check (claimed_at is null or claimed_at >= created_at),
  check (checked_at is null or (claimed_at is not null and checked_at >= claimed_at)),
  check (closed_at is null or (checked_at is not null and closed_at >= checked_at)),
  check (
    (status = 'unclaimed' and claimed_at is null and checked_at is null and closed_at is null)
    or (status = 'searching' and claimed_at is not null and checked_at is null and closed_at is null)
    or (status = 'checked' and claimed_at is not null and checked_at is not null and closed_at is null)
    or (status = 'closed' and claimed_at is not null and checked_at is not null and closed_at is not null)
  )
);

-- Poziția păstrează ordinea introdusă la crearea solicitării.
create table public.dezmembrari_solicitari_piese (
  id bigint generated always as identity primary key,
  solicitare_id bigint not null references public.dezmembrari_solicitari(id),
  denumire text not null check (char_length(btrim(denumire)) between 1 and 1200),
  pozitie integer not null check (pozitie > 0),
  status text not null default 'unchecked' check (status in ('unchecked', 'found', 'missing')),
  observatii text check (char_length(observatii) <= 400),
  updated_by uuid not null references public.auth_profiles(id),
  updated_at timestamptz not null default clock_timestamp(),
  unique (solicitare_id, pozitie),
  unique (solicitare_id, id)
);

-- Cronologia este completată doar de operațiile de server.
create table public.dezmembrari_solicitari_istoric (
  id bigint generated always as identity primary key,
  solicitare_id bigint not null references public.dezmembrari_solicitari(id),
  piesa_id bigint,
  actor_id uuid not null references public.auth_profiles(id),
  actiune text not null check (actiune in ('created', 'first_viewed', 'claimed', 'part_updated', 'checked', 'closed')),
  detalii jsonb not null default '{}'::jsonb check (jsonb_typeof(detalii) = 'object'),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (solicitare_id, piesa_id) references public.dezmembrari_solicitari_piese(solicitare_id, id),
  check ((actiune = 'part_updated') = (piesa_id is not null))
);

create index dezmembrari_solicitari_created_idx
  on public.dezmembrari_solicitari (created_at desc, id desc);
create index dezmembrari_solicitari_status_created_idx
  on public.dezmembrari_solicitari (status, created_at desc, id desc);
create index dezmembrari_solicitari_istoric_timeline_idx
  on public.dezmembrari_solicitari_istoric (solicitare_id, created_at desc, id desc);
create index dezmembrari_solicitari_istoric_piesa_idx
  on public.dezmembrari_solicitari_istoric (solicitare_id, piesa_id) where piesa_id is not null;

alter table public.dezmembrari_solicitari enable row level security;
alter table public.dezmembrari_solicitari_piese enable row level security;
alter table public.dezmembrari_solicitari_istoric enable row level security;

-- Registru comun pentru colegii autorizați. Verificarea HUB include administratorii.
revoke all on table public.dezmembrari_solicitari, public.dezmembrari_solicitari_piese,
  public.dezmembrari_solicitari_istoric from public, anon, authenticated, service_role;
grant select on table public.dezmembrari_solicitari, public.dezmembrari_solicitari_piese,
  public.dezmembrari_solicitari_istoric to authenticated;
revoke all on sequence public.dezmembrari_solicitari_id_seq, public.dezmembrari_solicitari_piese_id_seq,
  public.dezmembrari_solicitari_istoric_id_seq from public, anon, authenticated, service_role;

create policy dezmembrari_solicitari_read on public.dezmembrari_solicitari
  for select to authenticated using ((select private.has_hub_permission('dezmembrari_solicitari')));
create policy dezmembrari_solicitari_piese_read on public.dezmembrari_solicitari_piese
  for select to authenticated using ((select private.has_hub_permission('dezmembrari_solicitari')));
create policy dezmembrari_solicitari_istoric_read on public.dezmembrari_solicitari_istoric
  for select to authenticated using ((select private.has_hub_permission('dezmembrari_solicitari')));

-- Scrierile privilegiate rămân în schema privată. Fiecare operație verifică sesiunea HUB.
create function private.dezmembrari_solicitari_write(
  p_action text, p_id bigint, p_data jsonb
)
returns public.dezmembrari_solicitari
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := auth.uid();
  v_at timestamptz;
  v_request public.dezmembrari_solicitari%rowtype;
  v_part public.dezmembrari_solicitari_piese%rowtype;
  v_action text;
  v_part_id bigint;
  v_part_status text;
  v_notes text;
  v_first_view boolean;
  v_details jsonb := '{}'::jsonb;
begin
  if v_actor is null or not coalesce(private.has_hub_permission('dezmembrari_solicitari'), false) then
    raise exception using errcode = '42501', message = 'Acces refuzat la solicitările Dezmembrări.';
  end if;

  if p_action = 'create' then
    if jsonb_typeof(p_data->'piese') is distinct from 'array' then
      raise exception using errcode = '22023', message = 'Este necesară o listă de piese.';
    end if;
    if jsonb_array_length(p_data->'piese') = 0 or exists (
      select 1 from jsonb_array_elements(p_data->'piese') as x(item)
      where jsonb_typeof(x.item) <> 'string' or btrim(x.item #>> '{}') = ''
    ) then
      raise exception using errcode = '22023', message = 'Introdu cel puțin o piesă și completează toate denumirile.';
    end if;

    v_at := clock_timestamp();
    insert into public.dezmembrari_solicitari
      (vehicul, vin, an_fabricatie, motorizare, observatii, created_by, created_at)
    values (btrim(p_data->>'vehicul'), nullif(upper(btrim(p_data->>'vin')), ''),
      (p_data->>'an_fabricatie')::smallint, nullif(btrim(p_data->>'motorizare'), ''),
      nullif(btrim(p_data->>'observatii'), ''), v_actor, v_at)
    returning * into v_request;

    insert into public.dezmembrari_solicitari_piese
      (solicitare_id, denumire, pozitie, updated_by, updated_at)
    select v_request.id, btrim(x.denumire), x.pozitie::integer, v_actor, v_at
    from jsonb_array_elements_text(p_data->'piese') with ordinality as x(denumire, pozitie);

    v_action := 'created';
  else
    -- Toate operațiile blochează întâi solicitarea; verificarea și finalizarea nu pot concura.
    select s.* into v_request from public.dezmembrari_solicitari s where s.id = p_id for update;
    if not found then
      raise exception using errcode = 'P0002', message = 'Solicitarea nu există.';
    end if;
    if p_action = 'open' and (v_request.status = 'closed'
        or v_request.first_viewed_at is not null or v_request.created_by = v_actor) then
      return v_request;
    end if;
    if v_request.status = 'closed' then
      raise exception using errcode = 'PT409', message = 'Solicitarea este finalizată.';
    end if;
    v_at := clock_timestamp();

    case p_action
      when 'open' then
        update public.dezmembrari_solicitari
        set first_viewed_at = v_at, first_viewed_by = v_actor where id = p_id
        returning * into v_request;
        v_action := 'first_viewed';
      when 'claim' then
        if v_request.status <> 'unclaimed' or v_request.responsabil_id is not null then
          raise exception using errcode = 'PT409', message = 'Solicitarea a fost deja preluată.';
        end if;
        -- Preluarea de către creator păstrează prima vizualizare disponibilă pentru un coleg.
        v_first_view := v_request.first_viewed_at is null and v_request.created_by <> v_actor;
        update public.dezmembrari_solicitari
        set status = 'searching', responsabil_id = v_actor, claimed_at = v_at,
          first_viewed_at = case when v_first_view then v_at else first_viewed_at end,
          first_viewed_by = case when v_first_view then v_actor else first_viewed_by end
        where id = p_id returning * into v_request;
        if v_first_view then
          insert into public.dezmembrari_solicitari_istoric
            (solicitare_id, actor_id, actiune, created_at)
          values (p_id, v_actor, 'first_viewed', v_at);
        end if;
        v_action := 'claimed';
      when 'update_part' then
        v_part_id := (p_data->>'piesa_id')::bigint;
        select p.* into v_part from public.dezmembrari_solicitari_piese p
        where p.solicitare_id = p_id and p.id = v_part_id;
        if not found then
          raise exception using errcode = 'P0002', message = 'Piesa nu aparține solicitării.';
        end if;
        v_part_status := coalesce(p_data->>'status', v_part.status);
        v_notes := case when p_data->>'observatii' is null then v_part.observatii
          else nullif(btrim(p_data->>'observatii'), '') end;
        if v_part_status is distinct from v_part.status and v_request.status <> 'searching' then
          raise exception using errcode = 'PT409', message = 'Statusul piesei se poate schimba doar în căutare.';
        end if;
        if v_part_status is not distinct from v_part.status and v_notes is not distinct from v_part.observatii then
          return v_request;
        end if;
        update public.dezmembrari_solicitari_piese
        set status = v_part_status, observatii = v_notes, updated_by = v_actor, updated_at = v_at
        where solicitare_id = p_id and id = v_part_id;
        v_action := 'part_updated';
        v_details := jsonb_build_object('status_anterior', v_part.status, 'status', v_part_status,
          'observatii_modificate', v_notes is distinct from v_part.observatii);
      when 'check' then
        if v_request.status <> 'searching' or not exists (
          select 1 from public.dezmembrari_solicitari_piese p where p.solicitare_id = p_id
        ) or exists (
          select 1 from public.dezmembrari_solicitari_piese p where p.solicitare_id = p_id and p.status = 'unchecked'
        ) then
          raise exception using errcode = 'PT409', message = 'Căutarea se finalizează după verificarea tuturor pieselor.';
        end if;
        update public.dezmembrari_solicitari
        set status = 'checked', checked_at = v_at where id = p_id returning * into v_request;
        v_action := 'checked';
      when 'close' then
        if v_request.status <> 'checked' then
          raise exception using errcode = 'PT409', message = 'Verifică solicitarea înainte de finalizare.';
        end if;
        update public.dezmembrari_solicitari
        set status = 'closed', closed_at = v_at where id = p_id returning * into v_request;
        v_action := 'closed';
      else
        raise exception using errcode = '22023', message = 'Operație necunoscută.';
    end case;
  end if;

  insert into public.dezmembrari_solicitari_istoric
    (solicitare_id, piesa_id, actor_id, actiune, detalii, created_at)
  values (v_request.id, v_part_id, v_actor, v_action, v_details, v_at);
  return v_request;
end;
$function$;

-- Intrările PostgREST sunt invoker. Datele de actor și timp nu sunt parametri publici.
create function public.dezmembrari_solicitari_create(
  p_vehicul text, p_piese text[], p_an_fabricatie integer default null, p_motorizare text default null,
  p_vin text default null, p_observatii text default null
)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$
  select * from private.dezmembrari_solicitari_write('create', null,
    jsonb_build_object('vehicul', p_vehicul, 'an_fabricatie', p_an_fabricatie,
      'motorizare', p_motorizare, 'piese', p_piese, 'vin', p_vin, 'observatii', p_observatii));
$$;

create function public.dezmembrari_solicitari_open(p_id bigint)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$ select * from private.dezmembrari_solicitari_write('open', p_id, null); $$;

create function public.dezmembrari_solicitari_claim(p_id bigint)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$ select * from private.dezmembrari_solicitari_write('claim', p_id, null); $$;

create function public.dezmembrari_solicitari_update_part(
  p_id bigint, p_piesa_id bigint, p_status text default null, p_observatii text default null
)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$
  select * from private.dezmembrari_solicitari_write('update_part', p_id,
    jsonb_build_object('piesa_id', p_piesa_id, 'status', p_status, 'observatii', p_observatii));
$$;

create function public.dezmembrari_solicitari_check(p_id bigint)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$ select * from private.dezmembrari_solicitari_write('check', p_id, null); $$;

create function public.dezmembrari_solicitari_close(p_id bigint)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$ select * from private.dezmembrari_solicitari_write('close', p_id, null); $$;

revoke all on function private.dezmembrari_solicitari_write(text, bigint, jsonb),
  public.dezmembrari_solicitari_create(text, text[], integer, text, text, text),
  public.dezmembrari_solicitari_open(bigint), public.dezmembrari_solicitari_claim(bigint),
  public.dezmembrari_solicitari_update_part(bigint, bigint, text, text),
  public.dezmembrari_solicitari_check(bigint), public.dezmembrari_solicitari_close(bigint)
  from public, anon, authenticated, service_role;
grant execute on function private.dezmembrari_solicitari_write(text, bigint, jsonb),
  public.dezmembrari_solicitari_create(text, text[], integer, text, text, text),
  public.dezmembrari_solicitari_open(bigint), public.dezmembrari_solicitari_claim(bigint),
  public.dezmembrari_solicitari_update_part(bigint, bigint, text, text),
  public.dezmembrari_solicitari_check(bigint), public.dezmembrari_solicitari_close(bigint)
  to authenticated;

-- Adaugă exclusiv tabelele noi în publicația Realtime existentă.
alter publication supabase_realtime add table public.dezmembrari_solicitari,
  public.dezmembrari_solicitari_piese, public.dezmembrari_solicitari_istoric;

commit;
