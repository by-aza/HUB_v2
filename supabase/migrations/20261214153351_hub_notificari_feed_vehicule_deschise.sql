-- PREGĂTIT, NEAPLICAT: clopoțelul ascunde notificările mașinilor închise (constatari.status Finalizat sau Arhivat).
-- Schimbă numai VIEW-ul; notificările, confirmările de citire, politicile și triggerul rămân neschimbate.
-- Filtrul e în VIEW, deci se aplică înaintea limitei listei și contorului de necitite.
-- Statusul departamentului (n.status = 'Finalizat') nu ascunde nimic cât timp mașina e deschisă.
begin;

-- aceleași coloane ca înainte; create or replace păstrează granturile existente
create or replace view public.hub_notificari_feed with (security_invoker = true) as
  select n.id, n.constatare_id, n.departament, n.status, n.nr_inmatriculare, n.model_masina, n.creat_la,
    exists (
      select 1 from public.hub_notificari_citiri c
      where c.notificare_id = n.id and c.user_id = (select auth.uid())
    ) as citit
  from public.hub_notificari n
  /* statusul general al mașinii, citit cu drepturile utilizatorului (RLS pe constatari) */
  join public.constatari v on v.id = n.constatare_id
  where coalesce(v.status, '') not in ('Finalizat', 'Arhivat');

commit;
