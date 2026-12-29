/* Setări AI — migrarea rulată pe PostgreSQL (PGlite) cu stub-uri minime pentru auth/roluri; nu atinge Supabase. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const root = path.resolve(__dirname, '..');
const A = '00000000-0000-4000-8000-00000000000a', U = '00000000-0000-4000-8000-00000000000b';

(async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
    CREATE TABLE public.auth_profiles(id uuid PRIMARY KEY, rol_id int, porecla text, email text);
    INSERT INTO public.auth_profiles VALUES ('${A}',1,'sef','a@x.test'),('${U}',3,'','u@x.test');
  `);
  await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20261229120000_ai_settings_usage.sql'), 'utf8'));
  const as = async (role, sub, sql, args = []) => {
    await db.exec(`SET ROLE ${role}; SELECT set_config('test.sub','${sub}',false);`);
    try { return (await db.query(sql, args)).rows; } finally { await db.exec('RESET ROLE'); }
  };
  const start = async (env = 'preview') => (await as('service_role', '',
    "SELECT public.ai_usage_start('invoice_extraction',$1,$2,'gemini-3.1-flash-lite') r", [U, env]))[0].r;
  const finish = (id, status, i, o, t) => as('service_role', '',
    'SELECT public.ai_usage_finish($1,$2,$3,$4,$5,$6)', [id, status, status === 'error' ? 'GEMINI_TIMEOUT' : null, i, o, t]);
  const overview = async () => (await as('authenticated', A, 'SELECT public.ai_admin_overview() r'))[0].r;
  const save = (sub, enabled, rev, provider = 'gemini') => as('authenticated', sub,
    "SELECT public.ai_admin_save_settings($1,$2,'','',$3)", [enabled, provider, rev]);

  // importul singur: apare în totaluri Preview, fără cereri sau utilizatori individuali
  const seeded = await overview();
  const imported = seeded.usage.find((r) => r.environment === 'preview' && r.scope === 'total');
  assert.deepEqual([imported.requests, imported.imported, imported.input_tokens, imported.output_tokens, imported.thinking_tokens, Number(imported.cost_usd), imported.success, imported.unknown_cost],
    [7, 7, 8117, 2069, null, 0.00513275, 0, 0]);
  assert.deepEqual([seeded.history, seeded.imported.length, seeded.usage.filter((r) => r.environment === 'production').length], [[], 1, 0]);
  assert.equal(8117 * 0.25 / 1e6 + 2069 * 1.5 / 1e6, 0.00513275);
  console.log('PASS total istoric importat, fără cereri fabricate');

  // consum: cunoscut, apoi tarif nou, apoi necunoscut
  const first = await start();
  assert.equal(first.instructions, '');
  await finish(first.usageId, 'success', 1000, 200, 100);
  await finish(first.usageId, 'error', 9, 9, 9); // a doua închidere este ignorată
  await as('authenticated', A, "SELECT public.ai_admin_add_price('gemini-3.1-flash-lite',1,2)");
  const second = await start();
  await finish(second.usageId, 'error', null, null, null);
  await start('production'); // rămâne pending
  const data = await overview();
  const total = (env) => data.usage.find((r) => r.environment === env && r.scope === 'total');
  assert.equal(Number(total('preview').cost_usd), 0.00513275 + (1000 * 0.25 + 300 * 1.5) / 1e6); // tarif istoric păstrat
  assert.deepEqual([total('preview').requests, total('preview').success, total('preview').errors, total('preview').unknown_usage], [9, 1, 1, 1]); // 7 importate + 2 live, o singură dată
  assert.equal(data.history.length, 3);
  assert.ok(data.history.every((r) => r.username === 'u@x.test' && !('user_id' in r)));
  assert.deepEqual([total('production').pending, total('production').cost_usd], [1, null]);
  assert.ok(data.usage.some((r) => r.scope === 'day' && r.period === data.today));
  assert.ok(data.usage.some((r) => r.scope === 'month' && r.period === data.today.slice(0, 7)));
  console.log('PASS consum, cost istoric, necunoscut, separare pe mediu');

  // limita de 100 și porecla ca nume afișat
  await db.exec(`INSERT INTO public.ai_usage(feature,user_id,provider,model,environment,created_at)
    SELECT 'invoice_extraction','${A}','gemini','gemini-3.1-flash-lite','preview', now() + make_interval(secs => g) FROM generate_series(1,101) g`);
  const limited = await overview();
  assert.deepEqual([limited.history.length, limited.history[0].username], [100, 'sef']);
  assert.ok(limited.history[0].created_at > limited.history[99].created_at);
  console.log('PASS istoric: ultimele 100, descrescător, porecla apoi email');

  // Admin, revizie, dezactivare, furnizor
  await assert.rejects(() => save(U, false, 1), /administratorilor/);
  await assert.rejects(() => as('authenticated', U, 'SELECT public.ai_admin_overview()'), /administratorilor/);
  await assert.rejects(() => save(A, true, 1, 'openrouter'), /check/i);
  await save(A, false, 1);
  await assert.rejects(() => save(A, true, 1), /schimbat/);
  assert.deepEqual(await start(), { enabled: false });
  console.log('PASS numai Admin, revizie, dezactivare fără înregistrare, fără OpenRouter');

  // fără acces direct și fără fabricare de consum din client
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(() => as(role, A, "SELECT public.ai_usage_start('invoice_extraction',$1,'preview','gemini-x')", [U]), /permission denied/);
    await assert.rejects(() => as(role, A, 'SELECT public.ai_usage_finish($1,$2,null,0,0,0)', [second.usageId, 'success']), /permission denied/);
  }
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await assert.rejects(() => as(role, A, 'SELECT * FROM public.ai_usage'), /permission denied/);
    await assert.rejects(() => as(role, A, 'DELETE FROM public.ai_usage'), /permission denied/);
    await assert.rejects(() => as(role, A, 'SELECT * FROM public.ai_usage_imported'), /permission denied/);
  }
  await assert.rejects(() => as('anon', '', 'SELECT public.ai_admin_overview()'), /permission denied/);
  console.log('PASS granturi: clientul nu poate scrie sau citi direct consumul');

  await db.exec(fs.readFileSync(path.join(root, 'supabase/rollback/20261229120000_ai_settings_usage.rollback.sql'), 'utf8'));
  console.log('PASS rollback');
})().catch((error) => { console.error(error); process.exit(1); });
