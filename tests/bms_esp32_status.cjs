/* ESP32 diagnostics — migrare pe PostgreSQL (PGlite) + handler bms-update cu fetch simulat; nu atinge Supabase. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };

/* Încarcă handlerul real bms-update (TS → JS) cu Deno, EdgeRuntime și fetch simulate. */
async function loadHandler(fetchImpl, pending) {
  const src = fs.readFileSync(path.join(root, 'supabase/functions/bms-update/index.ts'), 'utf8');
  const js = esbuild.transformSync(src, { loader: 'ts', format: 'cjs' }).code;
  let handler;
  const env = { BMS_DEVICE_TOKEN: 'x'.repeat(40), SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
  const Deno = { env: { get: k => env[k] }, serve: h => { handler = h; } };
  new Function('Deno', 'EdgeRuntime', 'fetch', 'exports', 'module', 'require', js)(Deno, { waitUntil: p => pending.push(p) }, fetchImpl, {}, {}, require);
  return handler;
}

const batt = (id, soc) => ({ id, online: true, soc, voltage: 52.1, current: -3.2, power: -160, temperature: 24, remaining_capacity: 80, cell_delta: 0.01 });
const post = (handler, body, token = 'x'.repeat(40)) => handler(new Request('https://f.test/bms-update', { method: 'POST', headers: { 'x-bms-token': token }, body: typeof body === 'string' ? body : JSON.stringify(body) }));

(async () => {
  /* ---- Baza de date ---- */
  const db = new PGlite();
  await db.exec(`CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;`);
  await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations/20261218184022_esp32_status.sql'), 'utf8'));
  const as = async (role, fn) => { await db.exec(`SET ROLE ${role}`); try { return await fn(); } finally { await db.exec('RESET ROLE'); } };
  const fails = async (role, sql) => as(role, async () => { try { await db.query(sql); return false; } catch { return true; } });

  check(await fails('authenticated', "select 1 from public.esp32_status") === false, true, 'authenticated poate citi');
  check(await fails('anon', "select 1 from public.esp32_status"), true, 'anon nu poate citi');
  check(await fails('authenticated', "insert into public.esp32_status(id) values (1)"), true, 'authenticated nu poate scrie');
  check(await fails('authenticated', "update public.esp32_status set rssi=-1"), true, 'authenticated nu poate actualiza');
  await as('service_role', () => db.query("insert into public.esp32_status(id,temperature,rssi,uptime_seconds,ip) values (1,65,-66,124,'192.168.1.152')"));
  await as('service_role', () => db.query("insert into public.esp32_status(id,rssi) values (1,-70) on conflict (id) do update set rssi=excluded.rssi, temperature=null, updated_at=now()"));
  const rows = (await as('authenticated', () => db.query('select * from public.esp32_status'))).rows;
  check([rows.length, rows[0].rssi, rows[0].temperature], [1, -70, null], 'upsert păstrează un singur rând, cu NULL acceptat');
  check(rows[0].updated_at instanceof Date, true, 'timestamp generat de server');
  check(await fails('service_role', "insert into public.esp32_status(id) values (2)"), true, 'id ≠ 1 respins');
  check(await fails('service_role', "update public.esp32_status set rssi=10"), true, 'rssi > 0 respins');
  check(await fails('service_role', "update public.esp32_status set ip='abc'"), true, 'IP invalid respins');
  check(await fails('service_role', "update public.esp32_status set uptime_seconds=-1"), true, 'uptime negativ respins');
  await db.exec(fs.readFileSync(path.join(root, 'supabase/rollback/20261218184022_esp32_status.rollback.sql'), 'utf8'));
  check((await db.query("select to_regclass('public.esp32_status') t")).rows[0].t, null, 'rollback elimină tabelul');

  /* ---- Handler ---- */
  const run = async (body, { espStatus = 200, espThrows = false, token } = {}) => {
    const calls = [], pending = [];
    const fetchImpl = async (url, init = {}) => {
      const u = String(url), call = { url: u, body: init.body ? JSON.parse(init.body) : null };
      calls.push(call);
      if (u.includes('/esp32_status')) { if (espThrows) throw new Error('boom'); return new Response('', { status: espStatus }); }
      if (u.includes('/rpc/bms_claim_alerts')) return Response.json(call.body.p_soc < 50 ? [{ threshold: 50, soc: call.body.p_soc, claim_id: 'c1' }] : []);
      if (u.includes('/rpc/')) return Response.json(null);
      if (u.includes('telegram')) return Response.json({ ok: true });
      return new Response('', { status: 201 });
    };
    const handler = await loadHandler(fetchImpl, pending);
    const res = await post(handler, body, token);
    await Promise.all(pending);
    return { res, calls, esp: calls.filter(c => c.url.includes('/esp32_status')), bms: calls.filter(c => c.url.includes('/bms_status')) };
  };
  const esp = { temperature: 65.0, rssi: -66, uptime: 124, ip: '192.168.1.152' };

  let r = await run([batt(1, 80), batt(2, 80)]);
  check([r.res.status, r.esp.length, r.bms.length], [200, 0, 1], 'firmware vechi (fără esp): 200, fără scriere ESP32, telemetrie scrisă');
  r = await run([{ ...batt(1, 80), esp }, batt(2, 80)]);
  const row = r.esp[0]?.body;
  check([r.res.status, row.id, row.temperature, row.rssi, row.uptime_seconds, row.ip, typeof row.updated_at], [200, 1, 65, -66, 124, '192.168.1.152', 'string'], 'payload nou: diagnostic stocat cu timestamp server');
  check(row.updated_at, r.bms[0].body[0].updated_at, 'același timestamp de server ca telemetria');
  r = await run([{ ...batt(1, 80), esp: { temperature: null, rssi: null, uptime: null, ip: null } }, batt(2, 80)]);
  check([r.res.status, r.esp[0].body.temperature, r.esp[0].body.rssi, r.esp[0].body.uptime_seconds, r.esp[0].body.ip], [200, null, null, null, null], 'valori null acceptate');
  r = await run([{ ...batt(1, 80), esp: { temperature: 'hot', rssi: 12, uptime: -5, ip: '999.1.1.1' } }, batt(2, 80)]);
  check([r.res.status, r.esp[0].body.temperature, r.esp[0].body.rssi, r.esp[0].body.uptime_seconds, r.esp[0].body.ip], [200, null, null, null, null], 'valori invalide devin NULL, fără 400');
  r = await run([{ ...batt(1, 80), esp: { uptime: 1.5, ip: '10.0.0.1<script>', rssi: -50 } }, batt(2, 80)]);
  check([r.res.status, r.esp[0].body.uptime_seconds, r.esp[0].body.ip, r.esp[0].body.rssi], [200, 1, null, -50], 'uptime fracționar rotunjit în jos; IP cu text extra respins');
  for (const [u, exp] of [[124.9, 124], ['7500', 7500], [7500.0, 7500], ['abc', null], ['', null], [{}, null], [1e12, null]]) {
    r = await run([{ ...batt(1, 80), esp: { uptime: u } }, batt(2, 80)]);
    check([r.res.status, r.esp[0].body.uptime_seconds], [200, exp], 'uptime ' + JSON.stringify(u) + ' → ' + exp);
  }
  for (const bad of ['str', 5, [1], null]) {
    r = await run([{ ...batt(1, 80), esp: bad }, batt(2, 80)]);
    check([r.res.status, r.esp.length, r.bms.length], [200, 0, 1], 'esp non-obiect ignorat: ' + JSON.stringify(bad));
  }
  r = await run([batt(1, 80), { ...batt(2, 80), esp }]);
  check(r.esp.length, 0, 'esp pe bateria 2 ignorat');

  /* Eșecul scrierii diagnosticelor nu afectează telemetria sau alertele Telegram. */
  for (const opt of [{ espStatus: 500 }, { espThrows: true }]) {
    r = await run([{ ...batt(1, 30), esp }, batt(2, 80)], opt);
    const tg = r.calls.filter(c => c.url.includes('telegram'));
    check([r.res.status, r.bms.length, r.calls.some(c => c.url.includes('bms_claim_alerts')), tg.length, r.calls.some(c => c.url.includes('bms_finish_alert') && c.body.p_delivered === true)],
      [200, 1, true, 1, true], 'scriere ESP32 eșuată (' + JSON.stringify(opt) + '): 200, telemetrie, alertă SOC și Telegram intacte');
  }
  /* Eșecul telemetriei: comportament existent păstrat (502), diagnosticul tot încercat. */
  r = await (async () => {
    const pending = [], calls = [];
    const h = await loadHandler(async (u, i) => { calls.push(String(u)); return new Response('', { status: String(u).includes('/bms_status') ? 500 : 201 }); }, pending);
    const res = await post(h, [{ ...batt(1, 80), esp }, batt(2, 80)]); await Promise.all(pending); return { res, calls };
  })();
  check([r.res.status, r.calls.some(u => u.includes('/esp32_status'))], [502, true], 'telemetrie eșuată: 502 ca înainte, diagnostic independent');
  /* Validări existente neschimbate. */
  r = await run([{ ...batt(1, 80), soc: 'x', esp }, batt(2, 80)]);
  check([r.res.status, r.bms.length], [400, 0], 'baterie invalidă → 400 (neschimbat)');
  r = await run([batt(1, 80), batt(2, 80)], { token: 'wrong' });
  check(r.res.status, 401, 'token greșit → 401 (neschimbat)');

  console.log(`\n${count} verificări trecute`);
})().catch(e => { console.error(e); process.exit(1); });
