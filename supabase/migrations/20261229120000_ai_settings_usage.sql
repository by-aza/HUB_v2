-- NEAPLICATĂ: pregătită pentru review manual. Admin → Setări AI: setări, tarife și consum AI.
-- Obiecte noi; nu modifică tabele, politici sau funcții existente. Acces numai prin RPC.
BEGIN;
SET LOCAL lock_timeout = '10s';

-- Gardă: precondiții de schemă și lipsa unei rulări anterioare.
DO $guard$
BEGIN
 IF to_regclass('public.ai_usage') IS NOT NULL THEN RAISE EXCEPTION 'public.ai_usage există deja'; END IF;
 IF to_regclass('public.auth_profiles') IS NULL
  OR (SELECT count(*) FROM information_schema.columns WHERE table_schema='public' AND table_name='auth_profiles'
      AND column_name IN ('rol_id','porecla','email')) <> 3
 THEN RAISE EXCEPTION 'Contract auth_profiles schimbat; reia review-ul'; END IF;
END $guard$;

-- Setări pe funcționalitate. model NULL = modelul implicit al serverului (GEMINI_MODEL).
CREATE TABLE public.ai_feature_settings (
 feature text PRIMARY KEY CHECK (feature IN ('invoice_extraction')),
 enabled boolean NOT NULL DEFAULT true,
 provider text NOT NULL DEFAULT 'gemini' CHECK (provider IN ('gemini')),
 model text CHECK (model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,79}$'),
 instructions text NOT NULL DEFAULT '' CHECK (char_length(instructions) <= 2000),
 revision bigint NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid
);
INSERT INTO public.ai_feature_settings(feature) VALUES ('invoice_extraction');

-- Tarife USD / 1M tokeni, doar adăugare: ultimul rând pentru model este cel curent.
CREATE TABLE public.ai_model_prices (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 provider text NOT NULL CHECK (provider IN ('gemini')),
 model text NOT NULL CHECK (model ~ '^gemini-[a-z0-9][a-z0-9.-]{0,79}$'),
 input_usd_per_mtok numeric(12,6) NOT NULL CHECK (input_usd_per_mtok >= 0),
 output_usd_per_mtok numeric(12,6) NOT NULL CHECK (output_usd_per_mtok >= 0),
 created_at timestamptz NOT NULL DEFAULT now(),
 created_by uuid
);
-- Tarif Standard publicat de Google pentru modelul implicit (verificat la 29.12.2026).
INSERT INTO public.ai_model_prices(provider,model,input_usd_per_mtok,output_usd_per_mtok)
VALUES ('gemini','gemini-3.1-flash-lite',0.25,1.50);

-- Un rând per cerere către furnizor. NULL la tokeni/cost = necunoscut (diferit de 0).
-- Fără imagini, date de factură, chei sau tokenuri de autorizare.
CREATE TABLE public.ai_usage (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 feature text NOT NULL CHECK (feature IN ('invoice_extraction')),
 user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 provider text NOT NULL,
 model text NOT NULL,
 environment text NOT NULL CHECK (environment IN ('production','preview','development')),
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','error')),
 error_code text CHECK (error_code ~ '^[A-Z_]{1,60}$'),
 input_tokens bigint CHECK (input_tokens >= 0),
 output_tokens bigint CHECK (output_tokens >= 0),
 thinking_tokens bigint CHECK (thinking_tokens >= 0),
 -- Tariful este copiat la momentul cererii și păstrează istoricul costului.
 input_usd_per_mtok numeric(12,6),
 output_usd_per_mtok numeric(12,6),
 cost_usd numeric(18,10)
);
CREATE INDEX ai_usage_created_idx ON public.ai_usage (created_at DESC, id);

-- Totaluri istorice importate din rapoarte externe: fără cereri individuale și fără utilizatori.
-- Separat de ai_usage; cheia unică împiedică importul repetat al aceluiași total.
CREATE TABLE public.ai_usage_imported (
 source text NOT NULL CHECK (source IN ('google_ai_studio')),
 usage_date date NOT NULL,
 environment text NOT NULL CHECK (environment IN ('production','preview','development')),
 provider text NOT NULL,
 model text NOT NULL,
 requests integer NOT NULL CHECK (requests > 0),
 input_tokens bigint NOT NULL CHECK (input_tokens >= 0),
 output_tokens bigint NOT NULL CHECK (output_tokens >= 0),
 thinking_tokens bigint CHECK (thinking_tokens >= 0), -- NULL: nespecificat de sursă
 input_usd_per_mtok numeric(12,6) NOT NULL,
 output_usd_per_mtok numeric(12,6) NOT NULL,
 cost_usd numeric(18,10) NOT NULL CHECK (cost_usd >= 0),
 imported_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (source, usage_date, environment, provider, model)
);
-- Cererile de dinaintea monitorizării; nu există rânduri corespondente în ai_usage.
INSERT INTO public.ai_usage_imported(source,usage_date,environment,provider,model,requests,input_tokens,output_tokens,
 input_usd_per_mtok,output_usd_per_mtok,cost_usd)
VALUES ('google_ai_studio',DATE '2026-12-29','preview','gemini','gemini-3.1-flash-lite',7,8117,2069,0.25,1.50,0.00513275);

-- RLS fără politici și fără granturi: nici clientul, nici service_role nu scriu direct.
ALTER TABLE public.ai_feature_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_model_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_imported ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_feature_settings, public.ai_model_prices, public.ai_usage, public.ai_usage_imported
 FROM PUBLIC, anon, authenticated, service_role;

-- Server: verifică activarea și deschide înregistrarea ÎNAINTE de apelul către furnizor.
CREATE FUNCTION public.ai_usage_start(p_feature text, p_user_id uuid, p_environment text, p_default_model text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
DECLARE s public.ai_feature_settings%ROWTYPE; pr public.ai_model_prices%ROWTYPE; v_model text; v_id uuid;
BEGIN
 SELECT * INTO STRICT s FROM public.ai_feature_settings WHERE feature = p_feature;
 IF NOT s.enabled THEN RETURN jsonb_build_object('enabled', false); END IF;
 v_model := coalesce(s.model, p_default_model);
 SELECT * INTO pr FROM public.ai_model_prices WHERE provider = s.provider AND model = v_model ORDER BY id DESC LIMIT 1;
 INSERT INTO public.ai_usage(feature,user_id,provider,model,environment,input_usd_per_mtok,output_usd_per_mtok)
 VALUES (p_feature,p_user_id,s.provider,v_model,p_environment,pr.input_usd_per_mtok,pr.output_usd_per_mtok)
 RETURNING id INTO v_id;
 RETURN jsonb_build_object('enabled',true,'usageId',v_id,'provider',s.provider,'model',v_model,'instructions',s.instructions);
END $f$;

-- Server: închide o singură dată înregistrarea; costul folosește tariful copiat.
CREATE FUNCTION public.ai_usage_finish(p_id uuid, p_status text, p_error_code text,
 p_input_tokens bigint, p_output_tokens bigint, p_thinking_tokens bigint)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $f$
 UPDATE public.ai_usage SET status = p_status, error_code = p_error_code, completed_at = now(),
  input_tokens = p_input_tokens, output_tokens = p_output_tokens, thinking_tokens = p_thinking_tokens,
  -- tokenii de gândire se taxează la tariful de ieșire; orice necunoscută lasă costul NULL
  cost_usd = (p_input_tokens * input_usd_per_mtok
    + (p_output_tokens + p_thinking_tokens) * output_usd_per_mtok) / 1000000
 WHERE id = p_id AND status = 'pending' AND p_status IN ('success','error') $f$;

-- Admin: setări, tarife, totaluri pe mediu (live + importat) și ultimele 100 de cereri.
CREATE FUNCTION public.ai_admin_overview()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $f$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.auth_profiles p WHERE p.id = (SELECT auth.uid()) AND p.rol_id = 1) THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Acces rezervat administratorilor';
 END IF;
 -- o singură reuniune: cererile individuale (1 rând = 1 cerere) și totalurile importate
 WITH u AS (
  SELECT environment, (created_at AT TIME ZONE 'Europe/Bucharest')::date AS d,
   1 AS requests, 0 AS imported,
   (status = 'success')::int AS success, (status = 'error')::int AS errors, (status = 'pending')::int AS pending,
   (input_tokens IS NULL OR output_tokens IS NULL OR thinking_tokens IS NULL)::int AS unknown_usage,
   (cost_usd IS NULL)::int AS unknown_cost,
   input_tokens, output_tokens, thinking_tokens, cost_usd
  FROM public.ai_usage
  UNION ALL
  SELECT environment, usage_date, requests, requests, 0, 0, 0, 0, 0,
   input_tokens, output_tokens, thinking_tokens, cost_usd
  FROM public.ai_usage_imported
 ), agg AS (
  SELECT environment,
   CASE WHEN grouping(d) = 0 THEN 'day' WHEN grouping(m) = 0 THEN 'month' ELSE 'total' END AS scope,
   coalesce(to_char(d,'YYYY-MM-DD'), m) AS period,
   sum(requests) AS requests, sum(imported) AS imported,
   sum(success) AS success, sum(errors) AS errors, sum(pending) AS pending,
   sum(unknown_usage) AS unknown_usage, sum(unknown_cost) AS unknown_cost,
   sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens,
   sum(thinking_tokens) AS thinking_tokens, sum(cost_usd) AS cost_usd
  FROM (SELECT *, to_char(d,'YYYY-MM') AS m FROM u) x
  GROUP BY GROUPING SETS ((environment,d), (environment,m), (environment))
 )
 SELECT jsonb_build_object(
  'today', to_char(now() AT TIME ZONE 'Europe/Bucharest','YYYY-MM-DD'),
  'settings', (SELECT jsonb_build_object('enabled',enabled,'provider',provider,'model',model,
     'instructions',instructions,'revision',revision::text)
    FROM public.ai_feature_settings WHERE feature = 'invoice_extraction'),
  'prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('model',model,'input',input_usd_per_mtok,
     'output',output_usd_per_mtok) ORDER BY model), '[]'::jsonb)
    FROM (SELECT DISTINCT ON (model) * FROM public.ai_model_prices ORDER BY model, id DESC) p),
  -- zilnic: ultimele 62 de zile; lunar și general: tot istoricul
  'usage', (SELECT coalesce(jsonb_agg(to_jsonb(agg) ORDER BY period DESC), '[]'::jsonb) FROM agg
    WHERE scope <> 'day' OR period >= to_char((now() AT TIME ZONE 'Europe/Bucharest')::date - 61,'YYYY-MM-DD')),
  'imported', (SELECT coalesce(jsonb_agg(jsonb_build_object('source',source,'date',usage_date,'environment',environment,
     'provider',provider,'model',model,'requests',requests,'input_tokens',input_tokens,'output_tokens',output_tokens,
     'thinking_tokens',thinking_tokens,'cost_usd',cost_usd) ORDER BY usage_date DESC), '[]'::jsonb)
    FROM public.ai_usage_imported),
  -- numele urmează convenția HUB: porecla, apoi email
  'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('created_at',h.created_at,
     'username',coalesce(nullif(p.porecla,''),nullif(p.email,''),'Utilizator necunoscut'),
     'feature',h.feature,'model',h.model,'environment',h.environment,'status',h.status,'error_code',h.error_code,
     'input_tokens',h.input_tokens,'output_tokens',h.output_tokens,'thinking_tokens',h.thinking_tokens,
     'cost_usd',h.cost_usd) ORDER BY h.created_at DESC, h.id), '[]'::jsonb)
    FROM (SELECT * FROM public.ai_usage ORDER BY created_at DESC, id LIMIT 100) h
    LEFT JOIN public.auth_profiles p ON p.id = h.user_id)
 ) INTO result;
 RETURN result;
END $f$;

-- Admin: salvare cu revizie, pentru a detecta modificările din altă filă.
CREATE FUNCTION public.ai_admin_save_settings(p_enabled boolean, p_provider text, p_model text,
 p_instructions text, p_revision bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.auth_profiles p WHERE p.id = (SELECT auth.uid()) AND p.rol_id = 1) THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Acces rezervat administratorilor';
 END IF;
 UPDATE public.ai_feature_settings SET enabled = p_enabled, provider = p_provider,
  model = nullif(btrim(p_model),''), instructions = btrim(coalesce(p_instructions,''), E' \t\r\n'),
  revision = revision + 1, updated_at = now(), updated_by = (SELECT auth.uid())
 WHERE feature = 'invoice_extraction' AND revision = p_revision;
 IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = 'PT409', MESSAGE = 'Setările s-au schimbat'; END IF;
END $f$;

-- Admin: un tarif nou se aplică numai cererilor viitoare.
CREATE FUNCTION public.ai_admin_add_price(p_model text, p_input numeric, p_output numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $f$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.auth_profiles p WHERE p.id = (SELECT auth.uid()) AND p.rol_id = 1) THEN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Acces rezervat administratorilor';
 END IF;
 INSERT INTO public.ai_model_prices(provider,model,input_usd_per_mtok,output_usd_per_mtok,created_by)
 VALUES ('gemini', btrim(p_model), p_input, p_output, (SELECT auth.uid()));
END $f$;

-- Granturi: RPC de consum numai pentru server; RPC Admin pentru sesiuni (verificare internă).
REVOKE ALL ON FUNCTION public.ai_usage_start(text,uuid,text,text),
 public.ai_usage_finish(uuid,text,text,bigint,bigint,bigint),
 public.ai_admin_overview(), public.ai_admin_save_settings(boolean,text,text,text,bigint),
 public.ai_admin_add_price(text,numeric,numeric) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ai_usage_start(text,uuid,text,text),
 public.ai_usage_finish(uuid,text,text,bigint,bigint,bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_admin_overview(),
 public.ai_admin_save_settings(boolean,text,text,text,bigint),
 public.ai_admin_add_price(text,numeric,numeric) TO authenticated;

NOTIFY pgrst,'reload schema';
COMMIT;
