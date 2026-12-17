/* Diagnostic HUB — migrarea rulată pe PostgreSQL (PGlite) cu stub-uri minime pentru auth/roluri; nu atinge Supabase. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(__dirname, '..');
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };
const A = '00000000-0000-4000-8000-00000000000a', U = '00000000-0000-4000-8000-00000000000b';

(async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.sub',true),'')::uuid $$;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('test.claims',true),''),'{}')::jsonb $$;
    GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
    CREATE TABLE public.auth_profiles(id uuid PRIMARY KEY, rol_id int, porecla text, email text);
    ALTER TABLE public.auth_profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY own ON public.auth_profiles FOR SELECT TO authenticated USING (id = auth.uid());
    GRANT SELECT ON public.auth_profiles TO authenticated;
    INSERT INTO public.auth_profiles VALUES ('${A}',1,'admin-test','a@x.test'),('${U}',3,'user-test','u@x.test');
  `);
  await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20261217130000_hub_diagnostic.sql'), 'utf8'));
  check(true, true, 'migrarea se aplică curat (fără pg_cron: doar NOTICE)');

  const as = async (role, sub, fn, claims = '{}') => {
    await db.exec(`SET ROLE ${role}; SELECT set_config('test.sub','${sub || ''}',false), set_config('test.claims','${claims}',false);`);
    try { return await fn(); } finally { await db.exec('RESET ROLE'); }
  };
  const report = (sub, mod, op, sev, sum, det = '{}') => as('authenticated', sub, () =>
    db.query('SELECT public.hub_diag_report($1,$2,$3,$4,$5::jsonb)', [mod, op, sev, sum, det]));
  const rows = (sub) => as('authenticated', sub, async () => (await db.query('SELECT * FROM public.hub_diagnostic ORDER BY created_at')).rows);

  /* deduplicare: același incident cu numere diferite în aceeași fereastră = un rând */
  await report(U, 'Deviz Final', 'salvare', 'low', 'Cantitate 2 peste disponibil 1');
  await report(U, 'Deviz Final', 'salvare', 'high', 'Cantitate 5 peste disponibil 3');
  await report(U, 'Constatări v2', 'salvare', 'medium', 'Eroare neașteptată');
  const all = await as('postgres', '', async () => (await db.query('SELECT modul,aparitii,severitate,user_name FROM public.hub_diagnostic ORDER BY modul')).rows);
  check(all.length, 2, 'incidentele identice se deduplică; modulul diferit rămâne separat');
  check(all.find(r => r.modul === 'Deviz Final').aparitii, 2, 'contorul de apariții crește');
  check(all.find(r => r.modul === 'Deviz Final').severitate, 'high', 'severitatea cea mai mare se păstrează');
  check(all[0].user_name, 'user-test', 'numele utilizatorului vine din auth_profiles (server)');

  /* documente/piese diferite nu se unesc; aceeași piesă repetată se unește */
  const df = (doc, part, req) => report(U, 'Deviz Final', 'salvare_df', 'medium', `Cantitate ${req} peste disponibil 1`,
    JSON.stringify({ code: 'EPQ01', deviz_id: doc, ep_import_id: part, ep_alocare_id: 'al-' + part, part_name: 'KIT BURDUF AXA MOTOR', invoice_number: 'RO8126021279', requested: req, available: 1 }));
  await df('320', 'imp-1', 2); await df('320', 'imp-1', 5); await df('321', 'imp-1', 2); await df('320', 'imp-2', 2);
  const dfRows = await as('postgres', '', async () => (await db.query("SELECT detalii,aparitii FROM public.hub_diagnostic WHERE operatie='salvare_df' ORDER BY detalii->>'deviz_id',detalii->>'ep_import_id'")).rows);
  check(dfRows.length, 3, 'documente sau piese diferite nu se deduplică doar pentru că numerele sunt normalizate');
  const latest = (await as('postgres', '', async () => (await db.query("SELECT rezumat,detalii,aparitii,severitate,created_at,last_seen_at FROM public.hub_diagnostic WHERE operatie='salvare_df' AND detalii->>'deviz_id'='320' AND detalii->>'ep_import_id'='imp-1'")).rows))[0];
  check([latest.rezumat, latest.detalii.requested], ['Cantitate 5 peste disponibil 1', 5], 'dedup actualizează rezumatul și detaliile cu ultimele valori');
  check([latest.aparitii, latest.severitate], [2, 'medium'], 'contorul și severitatea se păstrează');
  check(latest.last_seen_at > latest.created_at, true, 'last_seen_at avansează, created_at rămâne cel inițial');
  check(dfRows.find(r => r.detalii.deviz_id === '320' && r.detalii.ep_import_id === 'imp-1').aparitii, 2, 'aceeași piesă din același document se deduplică');
  check(Object.keys(dfRows[0].detalii).sort(), ['available', 'code', 'deviz_id', 'ep_alocare_id', 'ep_import_id', 'invoice_number', 'part_name', 'requested'], 'identificatorii structurați sunt păstrați');
  await df('d'.repeat(200), 'p'.repeat(200), 2);
  await report(U, 'Deviz Final', 'lungimi', 'low', 'limite', JSON.stringify({ part_name: 'N'.repeat(500), invoice_number: 'F'.repeat(500), ep_alocare_id: 'a'.repeat(500), nume_client: 'Ion', telefon: '0700', pret_unitar: 12 }));
  const lim = (await as('postgres', '', async () => (await db.query("SELECT detalii FROM public.hub_diagnostic WHERE operatie='lungimi'")).rows))[0].detalii;
  check([lim.part_name.length, lim.invoice_number.length, lim.ep_alocare_id.length], [120, 60, 64], 'limite de lungime pe identificatori');
  check(Object.keys(lim).sort(), ['ep_alocare_id', 'invoice_number', 'part_name'], 'date personale sau financiare rămân excluse');

  /* autorizare */
  check((await rows(U)).length, 0, 'non-Admin nu vede nimic (RLS)');
  check((await rows(A)).length > 0 && (await rows(A)).length === (await db.query('SELECT count(*)::int n FROM public.hub_diagnostic')).rows[0].n, true, 'Admin vede toate incidentele');
  await assert.rejects(as('anon', '', () => db.query('SELECT * FROM public.hub_diagnostic')), /permission denied/); count++; console.log('PASS anon nu poate citi');
  await assert.rejects(as('authenticated', U, () => db.query("INSERT INTO public.hub_diagnostic(user_id,modul,operatie,rezumat,severitate,fingerprint,bucket) VALUES (gen_random_uuid(),'x','x','x','low','f',now())")), /permission denied/); count++; console.log('PASS INSERT direct refuzat');
  await assert.rejects(as('authenticated', U, () => db.query("UPDATE public.hub_diagnostic SET rezumat='x'")), /permission denied/); count++; console.log('PASS UPDATE direct refuzat');
  await assert.rejects(as('authenticated', U, () => db.query('DELETE FROM public.hub_diagnostic')), /permission denied/); count++; console.log('PASS DELETE direct refuzat');
  await assert.rejects(as('anon', '', () => db.query("SELECT public.hub_diag_report('m','o','low','r','{}')")), /permission denied/); count++; console.log('PASS anon nu execută RPC');
  const before = (await db.query('SELECT count(*)::int n FROM public.hub_diagnostic')).rows[0].n;
  await as('authenticated', '', () => db.query("SELECT public.hub_diag_report('m','o','low','r','{}')"));
  await as('authenticated', U, () => db.query("SELECT public.hub_diag_report('m','o','low','r','{}')"), '{"is_anonymous":"true"}');
  check((await db.query('SELECT count(*)::int n FROM public.hub_diagnostic')).rows[0].n, before, 'sesiune lipsă/anonimă: RPC ignoră fără eroare');
  await assert.rejects(report(U, 'm', 'o', 'critical', 'r'), /Severitate invalidă/); count++; console.log('PASS severitate invalidă refuzată');

  /* date sigure */
  await report(U, 'Deviz Final', 'sanitizare', 'low', 'Eroare pentru client@exemplu.ro',
    JSON.stringify({ code: 'EPQ01', message: 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk și ion@x.ro', password: 'secret', form: { nume: 'X' }, status: 400, nested: { a: 1 }, durata_ms: 6000 }));
  const safe = (await as('postgres', '', async () => (await db.query("SELECT rezumat,detalii FROM public.hub_diagnostic WHERE operatie='sanitizare'")).rows))[0];
  check(Object.keys(safe.detalii).sort(), ['code', 'durata_ms', 'message', 'status'], 'doar cheile tehnice permise sunt păstrate');
  check(/eyJ|@/.test(JSON.stringify(safe)), false, 'tokenurile și emailurile sunt mascate');
  await report(U, 'M'.repeat(200), 'o', 'low', 'x'.repeat(900));
  const long = await as('postgres', '', async () => (await db.query("SELECT length(modul) m,length(rezumat) r FROM public.hub_diagnostic WHERE operatie='o' AND modul LIKE 'MMM%'")).rows[0]);
  check([long.m, long.r], [60, 300], 'câmpurile text sunt trunchiate');

  /* plafon anti-flood: maximum 30 incidente noi pe minut și utilizator */
  for (let i = 0; i < 40; i++) await report(U, 'Flood', 'op' + i, 'low', 'incident distinct ' + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)));
  check((await as('postgres', '', async () => (await db.query("SELECT count(*)::int n FROM public.hub_diagnostic WHERE modul='Flood'")).rows[0].n)) <= 30, true, 'plafonul anti-flood limitează rândurile noi');

  /* retenție: expirate invizibile și șterse de comanda jobului */
  await as('postgres', '', () => db.exec("UPDATE public.hub_diagnostic SET expires_at=now()-interval '1 day' WHERE operatie='sanitizare'"));
  check((await as('authenticated', A, async () => (await db.query("SELECT count(*)::int n FROM public.hub_diagnostic WHERE operatie='sanitizare'")).rows[0].n)), 0, 'rândurile expirate nu sunt vizibile Adminului');
  await as('postgres', '', () => db.exec('DELETE FROM public.hub_diagnostic WHERE expires_at < now()'));
  check((await db.query("SELECT count(*)::int n FROM public.hub_diagnostic WHERE operatie='sanitizare'")).rows[0].n, 0, 'comanda de retenție șterge rândurile expirate');
  console.log(`TOTAL ${count} PASS — PostgreSQL (PGlite), stub-uri auth`);
})().catch(e => { console.error(e); process.exitCode = 1; });
