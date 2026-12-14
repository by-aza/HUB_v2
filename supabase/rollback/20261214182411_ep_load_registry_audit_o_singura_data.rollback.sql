-- Revenire pentru 20261214182411_ep_load_registry_audit_o_singura_data: restaurează definiția ep_private.load_registry() de dinainte (md5 16c4518c7a57b6a5401370b42237b9fd).
-- Se rulează manual, numai după aprobare; nu este o migrare.
begin;

-- nu suprascrie o definiție modificată ulterior de altcineva
do $guard$
begin
  if (select md5(prosrc) from pg_proc where oid = 'ep_private.load_registry()'::regprocedure)
     not in ('47df77704b3dd2f30137ec3bf238c0f3', '16c4518c7a57b6a5401370b42237b9fd') then
    raise exception 'ep_private.load_registry() are altă definiție decât cea a migrării; revenire oprită';
  end if;
end
$guard$;

CREATE OR REPLACE FUNCTION ep_private.load_registry()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 PERFORM ep_private.require_access();
 RETURN jsonb_build_object(
  'suppliers',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.denumire,s.id) FROM public.ep_furnizori s),'[]'::jsonb),
  'accounts',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM public.ep_furnizor_conturi a),'[]'::jsonb),
  'invoices',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.data_factura DESC,f.id) FROM public.ep_facturi f),'[]'::jsonb),
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object(
    'pret_achizitie_net',l.pret_achizitie_net::text,'tva_proc',l.tva_proc::text,
    'coeficient_df',l.coeficient_df::text) ORDER BY l.factura_id,l.nr_crt) FROM public.ep_linii_valori l),'[]'::jsonb),
  'allocations',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at,a.id) FROM public.ep_alocari a),'[]'::jsonb),
  'returns',coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at,r.id) FROM public.ep_retururi r),'[]'::jsonb),
  'transfers',coalesce((SELECT jsonb_agg(to_jsonb(t) ORDER BY t.created_at,t.id) FROM public.ep_transferuri_magazie t),'[]'::jsonb),
  'imports',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'id',d.ep_import_id,'allocation_id',d.ep_alocare_id,'part_id',a.linie_id,'df_id',d.id_deviz_final,
    'qty',d.cantitate,'snapshot',d.ep_snapshot,
    -- Numai auditul care introduce UUID-ul importului, niciodată creatorul antetului DF.
    'created_by',(
      SELECT CASE WHEN count(*)=1 THEN (array_agg(log.user_id))[1] END
      FROM public.audit_logs log
      CROSS JOIN LATERAL (SELECT CASE WHEN log.descriere IS JSON OBJECT
        THEN log.descriere::jsonb ELSE '{}'::jsonb END AS doc) audit
      WHERE log.modul='Evidență Facturi & Piese' AND log.actiune='save_df'
        AND log.entitate='deviz_final' AND log.entitate_id=d.id_deviz_final::text
        AND audit.doc->>'format'='1'
        AND jsonb_typeof(audit.doc->'before')='array'
        AND jsonb_typeof(audit.doc->'after')='array'
        AND nullif(d.ep_snapshot->>'imported_at','') IS NOT NULL
        AND audit.doc->'after' @> jsonb_build_array(jsonb_build_object(
          'ep_import_id',d.ep_import_id,'ep_snapshot',jsonb_build_object(
            'imported_at',d.ep_snapshot->>'imported_at')))
        AND NOT (audit.doc->'before' @> jsonb_build_array(jsonb_build_object(
          'ep_import_id',d.ep_import_id)))
    )) ORDER BY d.id_deviz_final,d.nr_crt)
    FROM public.deviz_final_linii d JOIN public.ep_alocari a ON a.id=d.ep_alocare_id WHERE d.ep_import_id IS NOT NULL),'[]'::jsonb),
  'associations',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.created_at,s.id) FROM public.ep_asocieri_df s),'[]'::jsonb),
  'defaults',jsonb_build_object('tva_proc',21,'coeficient_df',ep_private.default_markup()::text));
END $function$;

commit;
