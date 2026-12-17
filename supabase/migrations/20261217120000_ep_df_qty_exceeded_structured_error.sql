-- NEAPLICATĂ: pregătită pentru review manual. Modifică numai excepția de depășire a cantității din ep_private.save_df().
-- Păstrează condiția q>cap, ACL-urile, lock-urile, reviziile, auditul și salvarea atomică; adaugă SQLSTATE EPQ01 + DETAIL JSON.
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(19520,7001);
DO $migration$
DECLARE definition text; previous text; replacement text;
BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Owner de migrare neașteptat'; END IF;
 definition := pg_get_functiondef('ep_private.save_df(bigint,jsonb,jsonb)'::regprocedure);
 previous := $old$  IF q>cap THEN RAISE EXCEPTION 'Cantitatea importată depășește disponibilul actual'; END IF;$old$;
 replacement := $new$  IF q>cap THEN
   -- Eroare structurată: identifică rândul DF afectat (nume, cerut, disponibil) pentru frontend.
   RAISE EXCEPTION USING ERRCODE='EPQ01',
    MESSAGE=format('Cantitatea importată depășește disponibilul actual: %s — cerut %s, disponibil %s (factura %s)',l.denumire,q,cap,f.numar),
    DETAIL=jsonb_build_object('ep_import_id',iid,'ep_alocare_id',aid,'name',l.denumire,'invoice_number',f.numar,'requested',q,'available',cap)::text;
  END IF;$new$;
 IF (length(definition)-length(replace(definition,previous,'')))/length(previous) <> 1 THEN
  RAISE EXCEPTION 'Contract save_df modificat; reia review-ul înainte de migrare';
 END IF;
 EXECUTE replace(definition,previous,replacement);
END $migration$;
COMMIT;
