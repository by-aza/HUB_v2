-- APLICAT în producție (xyovkxmtbvgcwavuyxxu), versiunea 20261214134512: notificări HUB pentru schimbările de status din Atelier Rapid (pilot).
-- Nu modifică politicile, granturile sau triggerele existente.
-- „Birou” = aceeași regulă ca în atelier_dept_write_guard: rol Admin (rol_id = 1) sau permisiunea constatari.
begin;

-- un rând = o schimbare reală de status; datele mașinii sunt copiate pentru afișare
create table public.hub_notificari (
  id bigint generated always as identity primary key,
  constatare_id bigint not null references public.constatari (id) on delete cascade,
  departament text not null,
  status text not null check (status in ('În lucru', 'Așteptare piese', 'Finalizat')),
  nr_inmatriculare text,
  model_masina text,
  creat_la timestamptz not null default now(),
  creat_de uuid
);

-- starea „citit” este separată pentru fiecare utilizator
create table public.hub_notificari_citiri (
  notificare_id bigint not null references public.hub_notificari (id) on delete cascade,
  user_id uuid not null default auth.uid(),
  citit_la timestamptz not null default now(),
  primary key (notificare_id, user_id)
);

alter table public.hub_notificari enable row level security;
alter table public.hub_notificari_citiri enable row level security;

-- clienții nu pot crea, modifica sau șterge notificări; inserarea o face numai triggerul
revoke all on public.hub_notificari, public.hub_notificari_citiri from public, anon, authenticated;
grant select on public.hub_notificari to authenticated;
grant select, insert on public.hub_notificari_citiri to authenticated;

create policy hub_notificari_office_select on public.hub_notificari
  for select to authenticated
  using ((select exists (
    select 1 from public.auth_profiles p
    where p.id = (select auth.uid())
      and (p.rol_id = 1 or (p.permissions -> 'constatari') = 'true'::jsonb)
  )));

create policy hub_notificari_citiri_select on public.hub_notificari_citiri
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy hub_notificari_citiri_insert on public.hub_notificari_citiri
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    /* subinterogarea respectă RLS: numai biroul vede notificarea */
    and exists (select 1 from public.hub_notificari n where n.id = notificare_id)
  );

-- lista citită de clopoțel; security_invoker păstrează RLS al utilizatorului
create view public.hub_notificari_feed with (security_invoker = true) as
  select n.id, n.constatare_id, n.departament, n.status, n.nr_inmatriculare, n.model_masina, n.creat_la,
    exists (
      select 1 from public.hub_notificari_citiri c
      where c.notificare_id = n.id and c.user_id = (select auth.uid())
    ) as citit
  from public.hub_notificari n;
revoke all on public.hub_notificari_feed from public, anon, authenticated;
grant select on public.hub_notificari_feed to authenticated;

-- SECURITY DEFINER: mecanicul nu primește niciun drept pe tabela de notificări
create function public.hub_notificare_atelier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if new.status is null or new.status not in ('În lucru', 'Așteptare piese', 'Finalizat') then
    return null;
  end if;
  /* același status (ex. salvare de note) nu produce alertă */
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;
  /* numai secția Atelier Rapid: permisiunea + repartizare activă proprie pe acest departament */
  if not exists (
    select 1
    from public.auth_profiles p
    join public.service_personal sp on sp.user_id = p.id and sp.activ and sp.departament = new.departament
    join public.constatari_repartizari r on r.service_personal_id = sp.id
      and r.constatare_id = new.constatare_id and r.activ and r.retras_la is null
    where p.id = v_uid and (p.permissions -> 'atelier_rapid') = 'true'::jsonb
  ) then
    return null;
  end if;
  /* o eroare la notificare nu trebuie să blocheze salvarea mecanicului */
  begin
    insert into public.hub_notificari (constatare_id, departament, status, nr_inmatriculare, model_masina, creat_de)
    select c.id, new.departament, new.status, c.nr_inmatriculare, c.model_masina, v_uid
    from public.constatari c where c.id = new.constatare_id;
  exception when others then
    raise warning 'Notificarea HUB nu a putut fi creată: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.hub_notificare_atelier() from public, anon, authenticated;

create trigger trg_hub_notificare_atelier
  after insert or update of status on public.constatari_departamente
  for each row execute function public.hub_notificare_atelier();

-- livrare fără reîncărcare prin Supabase Realtime (RLS se aplică și aici)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.hub_notificari;
  end if;
end;
$$;

commit;
