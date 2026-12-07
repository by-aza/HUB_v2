begin;

-- Adaugă redeschiderea în cronologia existentă, fără rescrierea evenimentelor salvate.
alter table public.dezmembrari_solicitari_istoric
  drop constraint dezmembrari_solicitari_istoric_actiune_check,
  add constraint dezmembrari_solicitari_istoric_actiune_check
    check (actiune in ('created', 'first_viewed', 'claimed', 'part_updated', 'checked', 'closed', 'reopened'));

-- Păstrează același punct de scriere privilegiat și granturile RPC-urilor instalate.
create or replace function private.dezmembrari_solicitari_write(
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

  -- Biroul folosește accesul existent la modul, împreună cu rolul Birou sau Admin.
  if p_action in ('close', 'reopen') and not exists (
    select 1 from public.auth_profiles p where p.id = v_actor and p.rol_id in (1, 3)
  ) then
    raise exception using errcode = '42501', message = 'Doar Biroul și administratorii pot finaliza sau redeschide solicitări.';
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
    if v_request.status = 'closed' and p_action is distinct from 'reopen' then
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
          raise exception using errcode = 'PT409', message = 'Verificarea se finalizează după ce toate piesele au un rezultat.';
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
      when 'reopen' then
        if v_request.status <> 'closed' then
          raise exception using errcode = 'PT409', message = 'Doar o solicitare finalizată poate fi redeschisă.';
        end if;
        -- Cronologia reține marcajele ciclului încheiat, iar dosarul începe un nou ciclu.
        v_details := jsonb_build_object('checked_at_anterior', v_request.checked_at,
          'closed_at_anterior', v_request.closed_at);
        update public.dezmembrari_solicitari
        set status = 'searching', checked_at = null, closed_at = null
        where id = p_id returning * into v_request;
        v_action := 'reopened';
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

-- Intrarea nouă folosește aceeași verificare de acces și aceeași blocare a rândului.
create function public.dezmembrari_solicitari_reopen(p_id bigint)
returns public.dezmembrari_solicitari language sql security invoker set search_path = ''
as $$ select * from private.dezmembrari_solicitari_write('reopen', p_id, null); $$;

revoke all on function public.dezmembrari_solicitari_reopen(bigint) from public, anon, authenticated, service_role;
grant execute on function public.dezmembrari_solicitari_reopen(bigint) to authenticated;

commit;
