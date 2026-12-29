-- Rollback manual pentru Setări AI. ATENȚIE: șterge definitiv istoricul de consum și tarifele;
-- exportă public.ai_usage, public.ai_usage_imported și public.ai_model_prices înainte. Endpointul nou nu funcționează
-- fără aceste obiecte: revino întâi la versiunea anterioară a api/invoice-extract.mjs.
BEGIN;
DROP FUNCTION public.ai_usage_start(text,uuid,text,text);
DROP FUNCTION public.ai_usage_finish(uuid,text,text,bigint,bigint,bigint);
DROP FUNCTION public.ai_admin_overview();
DROP FUNCTION public.ai_admin_save_settings(boolean,text,text,text,bigint);
DROP FUNCTION public.ai_admin_add_price(text,numeric,numeric);
DROP TABLE public.ai_usage, public.ai_usage_imported, public.ai_model_prices, public.ai_feature_settings;
NOTIFY pgrst,'reload schema';
COMMIT;
