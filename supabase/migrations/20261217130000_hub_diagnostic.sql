-- NEAPLICATĂ: pregătită pentru review manual. Diagnostic HUB v1 — tabel, RLS, RPC de raportare și retenție 30 zile.
-- Obiecte noi; nu modifică tabele, politici sau funcții existente. Citire Admin (rol_id = 1); scriere numai prin RPC.
BEGIN;
SET LOCAL lock_timeout = '10s';

-- Gardă: precondiții de schemă și lipsa unei rulări anterioare.
DO $guard$
BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Owner de migrare neașteptat'; END IF;
 IF to_regclass('public.hub_diagnostic') IS NOT NULL THEN RAISE EXCEPTION 'public.hub_diagnostic există deja'; END IF;
 IF to_regclass('public.auth_profiles') IS NULL
  OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='auth_profiles' AND column_name='rol_id')
  OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='auth_profiles' AND column_name='porecla')
 THEN RAISE EXCEPTION 'Contract auth_profiles schimbat; reia review-ul'; END IF;
END $guard$;

-- Evenimente de diagnostic: un rând = un incident distinct într-o fereastră de 10 minute.
CREATE TABLE public.hub_diagnostic (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 created_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '30 days', -- retenție 30 zile
 user_id uuid NOT NULL,
 user_name text NOT NULL DEFAULT '',
 modul text NOT NULL,
 operatie text NOT NULL,
 rezumat text NOT NULL,
 severitate text NOT NULL CHECK (severitate IN ('low','medium','high')),
 detalii jsonb NOT NULL DEFAULT '{}'::jsonb,
 fingerprint text NOT NULL,
 bucket timestamptz NOT NULL,
 aparitii integer NOT NULL DEFAULT 1,
 CONSTRAINT hub_diagnostic_dedup UNIQUE (fingerprint, bucket)
);
CREATE INDEX hub_diagnostic_last_seen_idx ON public.hub_diagnostic (last_seen_at DESC);
CREATE INDEX hub_diagnostic_expires_idx ON public.hub_diagnostic (expires_at);
CREATE INDEX hub_diagnostic_user_rate_idx ON public.hub_diagnostic (user_id, created_at DESC);

-- RLS: nicio scriere directă; SELECT numai pentru Admin și numai pentru rândurile neexpirate.
ALTER TABLE public.hub_diagnostic ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.hub_diagnostic FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.hub_diagnostic TO authenticated;
CREATE POLICY hub_diagnostic_admin_select ON public.hub_diagnostic FOR SELECT TO authenticated
 USING (expires_at > now() AND EXISTS (
  SELECT 1 FROM public.auth_profiles p WHERE p.id = (SELECT auth.uid()) AND p.rol_id = 1));

-- Curățare text: trunchiere + mascare JWT și adrese de email.
CREATE SCHEMA hub_diag_internal;
REVOKE ALL ON SCHEMA hub_diag_internal FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION hub_diag_internal.clean_text(p_text text, p_max integer)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$
 SELECT left(regexp_replace(regexp_replace(coalesce(p_text,''),
  'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.?[A-Za-z0-9_-]*','[token-redactat]','g'),
  '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}','[email-redactat]','g'), p_max) $f$;

-- Detalii: numai chei tehnice permise (inclusiv identificatori DF/EP); text curățat cu limită pe cheie, numere/booleene păstrate, restul eliminat.
CREATE FUNCTION hub_diag_internal.clean_details(p_details jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $f$
 SELECT coalesce(jsonb_object_agg(e.key,
   CASE jsonb_typeof(e.value) WHEN 'string' THEN to_jsonb(hub_diag_internal.clean_text(e.value #>> '{}',
     CASE WHEN e.key IN ('id','deviz_id','ep_import_id','ep_alocare_id') THEN 64   -- identificatori
          WHEN e.key='part_name' THEN 120 WHEN e.key='invoice_number' THEN 60 ELSE 300 END))
   ELSE e.value END),'{}'::jsonb)
 FROM jsonb_each(CASE WHEN jsonb_typeof(p_details)='object' THEN p_details ELSE '{}'::jsonb END) e
 WHERE e.key IN ('code','message','hint','status','durata_ms','prag_ms','requested','available',
   'id','deviz_id','ep_import_id','ep_alocare_id','part_name','invoice_number')
  AND jsonb_typeof(e.value) IN ('string','number','boolean') $f$;
REVOKE ALL ON FUNCTION hub_diag_internal.clean_text(text,integer), hub_diag_internal.clean_details(jsonb)
 FROM PUBLIC, anon, authenticated, service_role;

-- RPC de raportare: autorul vine din sesiune, nu din client; nu aruncă erori pentru cazuri neutilizabile.
CREATE FUNCTION public.hub_diag_report(
 p_modul text, p_operatie text, p_severitate text, p_rezumat text, p_detalii jsonb DEFAULT '{}'::jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE uid uuid:=(SELECT auth.uid()); v_mod text; v_op text; v_sum text; v_name text; v_fp text; v_det jsonb;
BEGIN
 IF uid IS NULL OR coalesce((SELECT auth.jwt()->>'is_anonymous'),'false')='true' THEN RETURN; END IF;
 IF p_severitate IS NULL OR p_severitate NOT IN ('low','medium','high') THEN
  RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Severitate invalidă';
 END IF;
 v_mod:=hub_diag_internal.clean_text(p_modul,60); v_op:=hub_diag_internal.clean_text(p_operatie,120);
 v_sum:=hub_diag_internal.clean_text(p_rezumat,300);
 v_det:=hub_diag_internal.clean_details(p_detalii);
 IF v_mod='' OR v_op='' OR v_sum='' THEN RETURN; END IF;
 -- Plafon anti-flood: maximum 30 incidente noi pe minut și utilizator.
 IF (SELECT count(*) FROM public.hub_diagnostic WHERE user_id=uid AND created_at>now()-interval '1 minute')>=30 THEN RETURN; END IF;
 SELECT coalesce(nullif(p.porecla,''),p.email,'') INTO v_name FROM public.auth_profiles p WHERE p.id=uid;
 -- Cantitățile din rezumat sunt normalizate, dar documentul/piesa/factura rămân în amprentă:
 -- documente sau piese diferite nu se deduplică între ele; aceeași piesă repetată da.
 v_fp:=md5(concat_ws('|',uid::text,v_mod,v_op,regexp_replace(lower(v_sum),'[0-9]+','#','g'),
  coalesce(v_det->>'id',''),coalesce(v_det->>'deviz_id',''),coalesce(v_det->>'ep_import_id',''),
  coalesce(v_det->>'ep_alocare_id',''),coalesce(v_det->>'part_name',''),coalesce(v_det->>'invoice_number','')));
 INSERT INTO public.hub_diagnostic(user_id,user_name,modul,operatie,rezumat,severitate,detalii,fingerprint,bucket)
 VALUES(uid,coalesce(v_name,''),v_mod,v_op,v_sum,p_severitate,v_det,v_fp,
  date_bin('10 minutes',now(),timestamptz '2000-01-01 00:00:00+00'))
 ON CONFLICT (fingerprint,bucket) DO UPDATE SET aparitii=public.hub_diagnostic.aparitii+1,last_seen_at=now(),
  -- ultimele valori raportate; created_at rămâne cel inițial
  rezumat=EXCLUDED.rezumat,detalii=EXCLUDED.detalii,
  severitate=CASE WHEN EXCLUDED.severitate='high' OR public.hub_diagnostic.severitate='high' THEN 'high'
                  WHEN EXCLUDED.severitate='medium' OR public.hub_diagnostic.severitate='medium' THEN 'medium' ELSE 'low' END;
END $f$;
REVOKE ALL ON FUNCTION public.hub_diag_report(text,text,text,text,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.hub_diag_report(text,text,text,text,jsonb) TO authenticated;

-- Retenție: ștergere zilnică a rândurilor expirate (producția are pg_cron; mediile fără cron sunt omise).
DO $retention$
BEGIN
 IF EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron') THEN
  EXECUTE $job$SELECT cron.schedule('hub-diagnostic-retention','17 3 * * *',
   'DELETE FROM public.hub_diagnostic WHERE expires_at < now()')$job$;
 ELSE
  RAISE NOTICE 'pg_cron lipsește: retenția rămâne doar la nivel de RLS (rândurile expirate nu sunt vizibile).';
 END IF;
END $retention$;

NOTIFY pgrst,'reload schema';
COMMIT;
