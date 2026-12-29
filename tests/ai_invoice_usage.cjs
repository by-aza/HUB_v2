/* api/invoice-extract: setări și consum, cu fetch simulat (fără apeluri live Gemini/Supabase). */
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

Object.assign(process.env, {
  SUPABASE_URL: 'https://test.supabase.co', SUPABASE_ANON_KEY: 'anon', GEMINI_API_KEY: 'g-key',
  SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_test', VERCEL_ENV: 'preview'
});
delete process.env.GEMINI_MODEL;
const USER = '00000000-0000-4000-8000-00000000000b';
const field = (names) => Object.fromEntries(names.map((name) => [name, null]));
const extraction = {
  isInvoice: true, complete: true, visibleLineCount: 1, uncertainFields: [],
  header: { invoiceNumber: 'F1', invoiceDate: '2026-12-01', currency: 'RON' }, supplier: field(['name', 'taxId']),
  lines: [{ description: 'Filtru', partCode: '001', quantity: '1', vatRate: '21', netUnitPriceAfterDiscount: '10' }],
  printedTotals: field(['net', 'vat', 'gross'])
};
const ok = (usageMetadata) => () => Response.json({ usageMetadata,
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(extraction) }] } }] });

let calls, gemini, started, finishStatus;
global.fetch = async (url, options = {}) => {
  url = String(url);
  const body = options.body ? JSON.parse(options.body) : null;
  calls.push({ url, body, headers: options.headers });
  if (url.includes('/auth/v1/user')) return Response.json({ id: USER });
  if (url.includes('auth_profiles')) return Response.json([{ id: USER, rol_id: 3, permissions: { evidenta_piese: true } }]);
  if (url.endsWith('/ai_usage_start')) return started();
  if (url.endsWith('/ai_usage_finish')) return new Response(null, { status: finishStatus });
  return gemini();
};

(async () => {
  const handler = (await import(pathToFileURL(path.resolve(__dirname, '../api/invoice-extract.mjs')))).default;
  const run = async ({ instructions = '', provider = ok({ promptTokenCount: 100, candidatesTokenCount: 20, totalTokenCount: 120 }),
    start, finish = 204 } = {}) => {
    calls = []; gemini = provider; finishStatus = finish;
    started = start ?? (() => Response.json({ enabled: true, usageId: 'u1', provider: 'gemini', model: 'gemini-3.1-flash-lite', instructions }));
    const form = new FormData();
    form.append('image', new Blob([Buffer.from('ffd8ff00ffd9', 'hex')], { type: 'image/jpeg' }), 'a.jpg');
    const response = await handler.fetch(new Request('https://hub.test/api/invoice-extract', {
      method: 'POST', headers: { authorization: 'Bearer a.b.c' }, body: form }));
    return { status: response.status, data: await response.json(),
      gemini: calls.filter((c) => c.url.includes('generativelanguage')),
      finish: calls.find((c) => c.url.endsWith('/ai_usage_finish'))?.body };
  };
  const tokens = (f) => [f.p_status, f.p_input_tokens, f.p_output_tokens, f.p_thinking_tokens];

  let r = await run();
  assert.equal(r.status, 200);
  assert.deepEqual(tokens(r.finish), ['success', 100, 20, 0]);
  assert.equal(r.gemini[0].body.systemInstruction.parts.length, 1);
  const rpc = calls.find((c) => c.url.endsWith('/ai_usage_start'));
  assert.deepEqual([rpc.body.p_user_id, rpc.body.p_environment, rpc.headers.apikey, rpc.headers.Authorization], [USER, 'preview', 'sb_secret_test', undefined]);
  assert.ok(!JSON.stringify([rpc.body, r.finish]).match(/Filtru|F1|a\.b\.c|g-key/));
  console.log('PASS succes: consum înregistrat fără date de factură sau chei');

  r = await run({ instructions: 'Notă' });
  assert.equal(r.gemini[0].body.systemInstruction.parts.length, 2);
  assert.match(r.gemini[0].body.systemInstruction.parts[0].text, /Extract only printed/);
  console.log('PASS instrucțiunile obligatorii rămân, cele suplimentare se adaugă');

  r = await run({ provider: () => new Response('{}', { status: 429 }) });
  assert.equal(r.status, 429);
  assert.deepEqual(tokens(r.finish), ['error', null, null, null]);
  assert.equal(r.finish.p_error_code, 'GEMINI_QUOTA');
  r = await run({ provider: () => { throw new Error('net'); } });
  assert.deepEqual(tokens(r.finish), ['error', null, null, null]);
  r = await run({ provider: () => Response.json({ usageMetadata: { promptTokenCount: 50, totalTokenCount: 90 }, candidates: [] }) });
  assert.deepEqual(tokens(r.finish), ['error', 50, null, null]);
  console.log('PASS erori înregistrate, consum necunoscut distinct de zero');

  r = await run({ start: () => Response.json({ enabled: false }) });
  assert.deepEqual([r.status, r.data.error.code, r.gemini.length], [403, 'AI_DISABLED', 0]);
  r = await run({ start: () => new Response('{}', { status: 500 }) });
  assert.deepEqual([r.status, r.gemini.length], [503, 0]);
  console.log('PASS dezactivat sau fără înregistrare: niciun apel la furnizor');

  r = await run({ finish: 500 });
  assert.equal(r.status, 200);
  console.log('PASS eșecul închiderii nu pierde factura citită');

  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  r = await run();
  assert.deepEqual([r.status, r.data.error.code, r.gemini.length], [503, 'NOT_CONFIGURED', 0]);
  console.log('PASS cheia server lipsă blochează citirea');
})().catch((error) => { console.error(error); process.exit(1); });
