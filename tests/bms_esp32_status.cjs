/* ESP32 diagnostics — migrare pe PostgreSQL (PGlite) + handler bms-update cu fetch simulat; nu atinge Supabase. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };

/* Încarcă handlerul real bms-update (TS → JS) cu Deno, EdgeRuntime și fetch simulate. */
async function loadHandler(fetchImpl, pending, clock = Date) {
  const src = fs.readFileSync(path.join(root, 'supabase/functions/bms-update/index.ts'), 'utf8');
  const js = esbuild.transformSync(src, { loader: 'ts', format: 'cjs' }).code;
  let handler;
  const env = { BMS_DEVICE_TOKEN: 'x'.repeat(40), SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'svc', TELEGRAM_BOT_TOKEN: 't', TELEGRAM_CHAT_ID: '1' };
  const Deno = { env: { get: k => env[k] }, serve: h => { handler = h; } };
  new Function('Deno', 'EdgeRuntime', 'fetch', 'exports', 'module', 'require', 'Date', 'crypto', js)(
    Deno, { waitUntil: p => pending.push(p) }, fetchImpl, {}, {}, require, clock, webcrypto);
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

  /* System Log: migrarea reală într-o bază temporară, cu jobul pg_cron înregistrat într-un stub. */
  await db.exec(`
    create schema cron;
    create table cron.job (jobid bigint generated always as identity, jobname text, schedule text, command text, username text default current_user);
    create function cron.schedule(text,text,text) returns bigint language sql as
      'insert into cron.job (jobname,schedule,command) values ($1,$2,$3) returning jobid';
    create function cron.unschedule(bigint) returns boolean language sql as
      'with removed as (delete from cron.job where jobid=$1 returning jobid) select exists (select 1 from removed)';
  `);
  const migration = '20261229091105_bms_system_log';
  await db.exec(fs.readFileSync(path.join(root, 'supabase/migrations', migration + '.sql'), 'utf8'));
  const seconds = (d, h, m, s) => d * 86400 + h * 3600 + m * 60 + s;
  const first = [
    [seconds(172, 2, 8, 14), 0x64], [seconds(172, 2, 9, 35), 0x12], [seconds(172, 2, 9, 42), 0x64],
  ];
  const second = [[seconds(497, 8, 33, 58), 0x23], [seconds(497, 8, 34, 58), 0x24]];
  const importSql = 'select public.bms_import_logbook($1,$2,$3)';
  const writeLog = (battery, count, entries) => as('service_role', () => db.query(importSql, [battery, count, JSON.stringify(entries)]));
  const readLog = (battery, offset = 0) => as('authenticated', async () => {
    const result = await db.query('select public.bms_read_logbook($1,$2) as logbook', [battery, offset]);
    return result.rows[0].logbook;
  });
  check(await fails('anon', 'select public.bms_read_logbook(1)'), true, 'jurnal fără acces anonim');
  check(await fails('authenticated', "select public.bms_import_logbook(1, 0, '[]')"), true, 'clientul nu poate importa jurnale');
  check(await fails('authenticated', 'select * from bms_log_internal.seen'), true, 'amprente inaccesibile clientului');
  check(await fails('authenticated', 'delete from public.bms_log_events'), true, 'clientul nu poate șterge evenimente');
  check(await readLog(1), { last_synced_at: null, events: [], has_more: false }, 'lipsa răspunsului păstrează jurnalul nesincronizat');
  await writeLog(1, 7418, [...first, first[0]]);
  const initial = await readLog(1);
  check(initial.events.map(e => [e.elapsed_seconds, e.event_code, e.occurrences]),
    [[...first[2], 2], [...first[1], 1], [...first[0], 2]], 'exemple reale: timestampuri distincte, coduri și repetiții');
  check(new Date(initial.last_synced_at).getTime() <= Date.now() &&
    initial.events.every(e => e.first_observed_at === initial.last_synced_at), true, 'observare și sincronizare din ceasul bazei');
  await writeLog(1, 7419, [...first].reverse());
  const duplicate = await readLog(1);
  check(duplicate.events, initial.events, 'schimbarea ordinii și contorului nu dublează importul');
  check(duplicate.last_synced_at > initial.last_synced_at, true, 'răspuns valid duplicat actualizează sincronizarea');
  check((await readLog(2)).last_synced_at, null, 'răspunsul BMS 1 nu marchează bateria 2 sincronizată');
  await writeLog(2, 0, []);
  const empty = await readLog(2);
  check([Boolean(empty.last_synced_at), empty.events.length], [true, 0], 'răspuns confirmat gol distinct de timeout');
  for (const [count, batch] of [[103, []], [1, [first[0], first[1]]], [1, [[0, 0]]], [1, [[-1, 1]]],
    [1, [[1.5, 1]]], [1, [[1, 256]]], [1, [[4294967296, 1]]], [1, [['1', 1]]], [1, [null]], [1, [1]]]) {
    await assert.rejects(() => writeLog(2, count, batch));
  }
  check(await readLog(2), empty, 'loturile invalide nu avansează sincronizarea');
  await writeLog(2, 103, [...second, first[0]]);
  check((await readLog(2)).events.map(e => [e.elapsed_seconds, e.event_code]), [...[...second].reverse(), first[0]],
    'același timestamp și cod se păstrează independent pe cele două BMS-uri');

  const expiredAt = "statement_timestamp() - interval '168 hours'";
  await db.exec(`update public.bms_log_events set first_observed_at = ${expiredAt} where battery_id=1 and event_code=100`);
  check((await readLog(1)).events.length, 1, 'RLS/RPC ascund evenimentele la expirare înainte de cron');
  const job = (await db.query('select * from cron.job')).rows[0];
  check([job.jobname, job.schedule], ['hub-bms-log-retention', '17 * * * *'], 'job de retenție orar');
  await db.exec(job.command);
  check((await db.query('select count(*)::int as n from public.bms_log_events where battery_id=1')).rows[0].n, 1, 'cleanup șterge evenimentele expirate');
  await writeLog(1, 7418, first);
  check((await readLog(1)).events.length, 1, 'evenimentele șterse nu se reimportă');
  await writeLog(1, 3, [[0, 1], [4, 0x64], first[0]]);
  check((await readLog(1)).events.map(e => [e.elapsed_seconds, e.event_code]), [[4, 0x64], [0, 1], first[1]],
    'resetarea timestampului: evenimente noi la valori mici, coliziunea veche rămâne suprimată');
  const maxBatch = Array.from({ length: 50 }, (_, i) => [4294967295 - i, 0xFF]);
  await assert.rejects(() => writeLog(2, 103, [...maxBatch, [100, 1]]));
  await writeLog(2, 103, maxBatch);
  await writeLog(2, 153, maxBatch.map(([ts, code]) => [ts - 50, code]));
  const newest = await readLog(2), older = await readLog(2, 100);
  check([newest.events.length, newest.has_more, newest.events[0].occurrences, older.events.length, older.has_more], [100, true, 100, 3, false],
    'cadre mari, paginare și repetiții calculate peste toate paginile');

  /* Cereri HTTPS reale către handlerul local, transportul Supabase și Telegram simulat. */
  const logCalls = [], logTasks = [];
  class GeneratorWindow extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-12-28T14:15:00Z'])); }
  }
  const logHandler = await loadHandler(async (url, init) => {
    const body = JSON.parse(init.body);
    logCalls.push({ url, body });
    if (url.endsWith('bms_import_logbook')) {
      if (body.p_battery_id === 2) throw new Error('timeout');
      await writeLog(body.p_battery_id, body.p_reported_count, body.p_entries);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('bms_claim_alerts')) return Response.json(body.p_soc < 50 ? [{ threshold: 50, soc: body.p_soc, claim_id: 'a1' }] : []);
    if (url.endsWith('bms_claim_generator')) return Response.json('g1');
    return Response.json({ ok: true });
  }, logTasks, GeneratorWindow);
  const envelope = { logbooks: [{ id: 1, reported_count: 7418, entries: first }, { id: 2, reported_count: 103, entries: second }] };
  check((await post(logHandler, envelope, 'wrong')).status, 401, 'jurnalul refolosește tokenul existent');
  check((await post(logHandler, { logbooks: [envelope.logbooks[0], envelope.logbooks[0]] })).status, 400, 'ID-uri duplicate în cerere respinse');
  check(logCalls.length, 0, 'autentificare și validare înainte de scriere');
  let logResponse = await post(logHandler, envelope);
  check([logResponse.status, await logResponse.json(), logCalls.length], [502, { ok: false, synced: [1] }, 2], 'timeout BMS 2 izolat; jurnalul nu scrie telemetrie sau alerte');
  logResponse = await post(logHandler, { logbooks: [{ id: 1, reported_count: 4294967295, entries: maxBatch }] });
  check([logResponse.status, await logResponse.json()], [200, { ok: true, synced: [1] }], 'cadru maxim și răspuns lipsă pentru una dintre baterii');
  logResponse = await post(logHandler, [{ ...batt(1, 30), current: -3, esp }, batt(2, 80)]);
  await Promise.all(logTasks);
  const endpoint = suffix => logCalls.some(({ url }) => url.endsWith(suffix));
  check([logResponse.status, endpoint('bms_status?on_conflict=id'), endpoint('esp32_status?on_conflict=id'),
    endpoint('bms_finish_alert'), endpoint('bms_finish_generator'), logCalls.filter(c => c.url.includes('telegram')).length],
    [200, true, true, true, true, 3], 'după eșecul jurnalului: telemetrie, diagnostic, alertă SOC și cele două alerte generator');
  await db.exec(fs.readFileSync(path.join(root, 'supabase/rollback', migration + '.rollback.sql'), 'utf8'));
  check((await db.query('select count(*)::int as n from cron.job')).rows[0].n, 0, 'rollback dezactivează jobul');
  await db.close();
  console.log(`\n${count} verificări trecute`);
})().catch(e => { console.error(e); process.exit(1); });
