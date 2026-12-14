-- APLICAT în producție (xyovkxmtbvgcwavuyxxu), versiunea 20261214170433: clopoțelul arată numai ultima notificare pentru fiecare mașină (constatare_id) și departament.
-- Schimbă numai VIEW-ul; istoricul, confirmările de citire, politicile și triggerul rămân neschimbate.
-- Selecția e în VIEW, deci se aplică înaintea sortării după citit, a limitei listei și a contorului.
begin;

-- aceleași coloane ca înainte; create or replace păstrează granturile existente
create or replace view public.hub_notificari_feed with (security_invoker = true) as
  select u.id, u.constatare_id, u.departament, u.status, u.nr_inmatriculare, u.model_masina, u.creat_la,
    /* citit se calculează DUPĂ alegerea ultimei notificări: una veche necitită nu reapare */
    exists (
      select 1 from public.hub_notificari_citiri c
      where c.notificare_id = u.id and c.user_id = (select auth.uid())
    ) as citit
  from (
    /* ultima pe mașină + departament: cel mai nou timp, apoi ID-ul la egalitate */
    select distinct on (n.constatare_id, n.departament)
      n.id, n.constatare_id, n.departament, n.status, n.nr_inmatriculare, n.model_masina, n.creat_la
    from public.hub_notificari n
    /* mașinile închise rămân ascunse (statusul general, citit cu RLS pe constatari) */
    join public.constatari v on v.id = n.constatare_id
    where coalesce(v.status, '') not in ('Finalizat', 'Arhivat')
    order by n.constatare_id, n.departament, n.creat_la desc, n.id desc
  ) u;

commit;
