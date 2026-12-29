-- Rulare separată, numai după backup, verificarea căii de revenire și aprobare.
-- Ștergerea registrului permite reimportarea istoricului dacă funcția este reactivată.
begin;
select cron.unschedule(jobid) from cron.job
  where jobname = 'hub-bms-log-retention' and username = current_user;
drop function public.bms_read_logbook(integer, integer);
drop function public.bms_import_logbook(integer, bigint, jsonb);
drop table public.bms_log_events;
drop table public.bms_log_sync;
drop table bms_log_internal.seen;
drop schema bms_log_internal;
commit;
