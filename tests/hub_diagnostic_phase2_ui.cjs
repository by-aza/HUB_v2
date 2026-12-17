/* Diagnostic HUB faza 2 — Deviz Final și Constatări v2 în Chrome local; Supabase simulat, fără rețea sau incidente reale. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { createPage } = require('./ep_df_ux.cjs');
const root = path.resolve(__dirname, '..');
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };
const diag = p => p.evaluate(() => fixture.rpcCalls.filter(c => c.name === 'hub_diag_report').map(c => c.args));

/* ---- simulare Constatări v2: apelurile RPC sunt raportate prin console, ca să supraviețuiască redirecturilor ---- */
function mockConstatari() {
  window.fixture = { constatariError: null, profileError: null, rpcFail: false };
  window.lucide = { createIcons() {} };
  const user = { id: '00000000-0000-4000-8000-000000000001', email: 'a@x.test' };
  class Query {
    constructor(t) { this.t = t; this.one = false; this.write = false; }
    select() { return this; } eq() { return this; } order() { return this; } in() { return this; } neq() { return this; } limit() { return this; } gte() { return this; } not() { return this; } is() { return this; } or() { return this; }
    single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
    insert() { this.write = true; return this; } update() { this.write = true; return this; } upsert() { this.write = true; return this; } delete() { this.write = true; return this; }
    async run() {
      const f = window.fixture;
      if (this.t === 'auth_profiles') return f.profileError ? { data: null, error: f.profileError } : { data: { rol_id: 1, permissions: {} }, error: null };
      if (this.t === 'constatari' && f.constatariError) return { data: null, error: f.constatariError };
      return { data: this.one ? null : [], error: null };
    }
    then(a, b) { return this.run().then(a, b); }
  }
  const client = { from: t => new Query(t), auth: { getSession: async () => ({ data: { session: { user } }, error: null }), getUser: async () => ({ data: { user }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    rpc: async (name, args) => { console.log('RPC ' + JSON.stringify({ name, args })); if (window.fixture.rpcFail && name === 'hub_diag_report') throw new Error('rețea'); return { data: [], error: null }; },
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() {} }), removeChannel() {} };
  window.supabase = { createClient: () => client };
}
async function constatariPage(browser, { slow = false, setup } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(mockConstatari);
  if (slow) await context.addInitScript(() => { const o = performance.now.bind(performance); performance.now = () => o() + 6000; });
  if (setup) await context.addInitScript(setup);
  await context.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'hub.test') return route.fulfill({ body: '', contentType: 'application/javascript' });
    const file = path.resolve(root, '.' + decodeURIComponent(u.pathname));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: '' });
    const ext = path.extname(file);
    await route.fulfill({ body: fs.readFileSync(file), contentType: ext === '.html' ? 'text/html' : ext === '.css' ? 'text/css' : 'application/javascript' });
  });
  const page = await context.newPage(), rpc = [], errors = [];
  page.on('console', m => { if (m.text().startsWith('RPC ')) { const c = JSON.parse(m.text().slice(4)); if (c.name === 'hub_diag_report') rpc.push(c.args); } });
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto('https://hub.test/modules/formulare/constatari_v2.html');
  return { page, rpc, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    /* ---------- Deviz Final ---------- */
    const { page: p, errors } = await createPage(browser, 'modules/devize/deviz_final.html');
    await p.waitForFunction(() => window.devizData && !document.querySelector('main').inert);
    check(await p.evaluate(() => typeof HubDiag.report), 'function', 'DF încarcă clientul de diagnostic');
    check(await diag(p), [], 'încărcare rapidă: fără raport de încărcare lentă');
    await p.locator('#input-nr-inmatriculare-deviz-final').fill('CT44ELD'); await p.locator('#input-nr-inmatriculare-deviz-final').press('Enter');
    await p.evaluate(() => switchTab('tab-piese-materiale'));
    await p.locator('#btn-importa-facturi').click(); await p.locator('.ep-df-qty').first().waitFor();
    await p.locator('.ep-df-select').nth(1).check(); await p.locator('#ep-df-confirm').click();
    const target = await p.evaluate(() => [...document.querySelectorAll('#piese-rows-body tr')].map(r => r.epImport?.id).find(Boolean));
    await p.evaluate(() => switchTab('tab-antet'));
    const save = async () => { await p.locator('#btn-salveaza-deviz').click(); await p.waitForTimeout(250); };
    const status = () => p.evaluate(() => document.getElementById('save-status').textContent);

    /* EPQ01 */
    await p.evaluate(t => { fixture.saveError = { code: 'EPQ01', message: 'mesaj db', details: JSON.stringify({ ep_import_id: t, ep_alocare_id: 'AL-1', name: 'KIT BURDUF AXA MOTOR', invoice_number: 'RO8126021279', requested: 2, available: 1 }) }; }, target);
    await save();
    let sent = await diag(p);
    check(sent.length, 1, 'EPQ01 produce un singur raport');
    check([sent[0].p_modul, sent[0].p_operatie, sent[0].p_severitate], ['Deviz Final', 'salvare_deviz_final', 'low'], 'EPQ01: modul, operație, severitate low');
    check(sent[0].p_detalii, { code: 'EPQ01', message: 'mesaj db', ep_import_id: target, ep_alocare_id: 'AL-1', part_name: 'KIT BURDUF AXA MOTOR', invoice_number: 'RO8126021279', requested: 2, available: 1, ...(sent[0].p_detalii.deviz_id ? { deviz_id: sent[0].p_detalii.deviz_id } : {}) }, 'EPQ01: identificatori și cantități');
    check(/CT44ELD|18\.513|Furnizor|pret_unitar|p_lines|Piesă factură/.test(JSON.stringify(sent[0])), false, 'raportul nu conține plăcuță, prețuri sau payload');
    check(await status(), 'Cantitatea importată depășește disponibilul actual: KIT BURDUF AXA MOTOR — cerut 2, disponibil 1 (factura RO8126021279).', 'mesajul EPQ01 original este păstrat');
    check(await p.evaluate(() => [devizData.activeTab, document.querySelector('#piese-rows-body tr[data-ep-qty-error]')?.epImport?.id]), ['tab-piese-materiale', target], 'EPQ01: tab Piese și rând evidențiat');
    check(await p.evaluate(() => parseFloat(getComputedStyle(document.getElementById('save-status')).fontSize) >= 16), true, 'mesajul de eroare este mărit (>=16px)');
    await p.setViewportSize({ width: 390, height: 844 });
    check(await p.evaluate(() => { const r = document.getElementById('save-status').getBoundingClientRect(); return r.right <= innerWidth + 1 && r.width > 100; }), true, 'mesajul încape pe mobil');
    await p.setViewportSize({ width: 1440, height: 1000 });

    /* erori neașteptate și de business */
    const failWith = async err => { await p.evaluate(e => { fixture.saveError = e; }, err); await p.evaluate(() => switchTab('tab-antet')); await save(); return (await diag(p)).pop(); };
    let r = await failWith({ code: 'XX000', message: 'intern' });
    check([r.p_severitate, r.p_detalii.code], ['high', 'XX000'], 'eroare critică: high');
    r = await failWith({ code: '57014', message: 'timeout' });
    check(r.p_severitate, 'medium', 'eroare neașteptată cu cod: medium');
    r = await failWith({ code: 'P0001', message: 'Devizul a fost modificat între timp.' });
    check(r.p_severitate, 'low', 'eroare de business P0001: low');
    await p.evaluate(() => { fixture.saveError = null; [...document.querySelectorAll('#piese-rows-body tr')].find(x => x.epImport).epSellingPrice = ''; });
    await save();
    r = (await diag(p)).pop();
    check([r.p_severitate, r.p_rezumat.startsWith('Validare la salvare')], ['low', true], 'validare locală: low');
    check((await diag(p)).length, 5, 'un singur raport per eșec (fără dubluri din catch-uri imbricate)');

    /* diagnosticul nu blochează salvarea/mesajul */
    await p.evaluate(() => { [...document.querySelectorAll('#piese-rows-body tr')].find(x => x.epImport).epSellingPrice = '10'; HubDiag.report = () => { throw new Error('diag stricat'); }; fixture.saveError = { code: '57014', message: 'altă eroare' }; });
    await save();
    check(await status(), 'altă eroare', 'client de diagnostic defect: mesajul și fluxul rămân normale');
    await p.evaluate(() => { fixture.saveError = null; });
    await save();
    check(await p.evaluate(() => fixture.savedArgs !== null && document.getElementById('save-status').textContent), 'Deviz Salvat!', 'salvarea reușește chiar cu diagnostic defect');
    check(await p.evaluate(() => !document.querySelector('[data-ep-qty-error]')), true, 'evidențierea dispare după salvarea reușită');
    check(errors, [], 'zero erori JavaScript în Deviz Final');

    /* încărcare lentă: bootstrap repetat cu ceas deplasat peste prag */
    const { page: s } = await createPage(browser, 'modules/devize/deviz_final.html');
    await s.waitForFunction(() => window.devizData && !document.querySelector('main').inert);
    await s.evaluate(() => { const o = performance.now.bind(performance); performance.now = () => o() + 6000; });
    await s.evaluate(() => bootstrapDevizFinalPage());
    await s.waitForFunction(() => fixture.rpcCalls.some(c => c.name === 'hub_diag_report'));
    r = (await diag(s))[0];
    check([r.p_operatie, r.p_severitate, r.p_detalii.durata_ms >= 5000], ['incarcare_modul', 'low', true], 'DF: încărcare lentă raportată după ce datele sunt gata');

    /* eroare fără cod (transport): medium; mesajul vizibil existent „Răspuns incert” rămâne */
    await s.evaluate(() => { fixture.saveError = { message: 'Failed to fetch' }; switchTab('tab-antet'); });
    await s.locator('#btn-salveaza-deviz').click(); await s.waitForTimeout(300);
    r = (await diag(s)).pop();
    check([r.p_severitate, r.p_detalii.code], ['medium', undefined], 'eroare fără cod: medium');
    check(await s.evaluate(() => document.getElementById('save-status').textContent.startsWith('Răspuns incert')), true, 'mesajul vizibil „Răspuns incert” rămâne neschimbat');

    /* ---------- Constatări v2 ---------- */
    let c = await constatariPage(browser);
    await c.page.waitForFunction(() => typeof HubDiag === 'object' && typeof loadCars === 'function'); await c.page.waitForTimeout(300);
    check(c.rpc, [], 'Constatări: încărcare rapidă fără raport');
    check(await c.page.evaluate(() => /constatari_v2\.js/.test(document.documentElement.innerHTML) && typeof window.HubDiag.markReady), 'function', 'Constatări încarcă clientul de diagnostic');
    await c.page.context().close();

    c = await constatariPage(browser, { slow: true });
    await c.page.waitForFunction(() => typeof loadCars === 'function'); await c.page.waitForTimeout(500);
    check([c.rpc[0]?.p_operatie, c.rpc[0]?.p_severitate, c.rpc[0]?.p_detalii.durata_ms >= 5000], ['incarcare_initiala', 'low', true], 'Constatări: încărcarea inițială lentă este raportată');
    await c.page.evaluate(() => loadCars(null, { preserveActiveInput: true })); await c.page.waitForTimeout(300);
    check(c.rpc.length, 1, 'refresh-urile automate nu se raportează ca încărcare inițială');
    await c.page.context().close();

    c = await constatariPage(browser, { setup: () => { fixture.constatariError = { code: '42501', message: 'permission denied' }; } });
    await c.page.waitForFunction(() => typeof loadCars === 'function'); await c.page.waitForTimeout(500);
    check(c.rpc.map(x => [x.p_operatie, x.p_severitate]), [['incarcare_date', 'medium']], 'Constatări: eșecul încărcării este raportat (fără raport de încărcare lentă)');
    check(c.rpc[0].p_detalii, { code: '42501', message: 'permission denied' }, 'Constatări: doar cod și mesaj');
    check(await c.page.evaluate(() => document.body.innerText.includes('Eroare la încărcarea constatărilor')), true, 'mesajul vizibil rămâne neschimbat');
    await c.page.context().close();

    c = await constatariPage(browser, { setup: () => { fixture.constatariError = { code: '42501', message: 'x' }; fixture.rpcFail = true; } });
    await c.page.waitForFunction(() => typeof loadCars === 'function'); await c.page.waitForTimeout(500);
    check([await c.page.evaluate(() => document.body.innerText.includes('Eroare la încărcarea constatărilor')), c.errors], [true, []], 'Constatări: RPC de diagnostic eșuat nu afectează pagina');
    await c.page.context().close();

    c = await constatariPage(browser, { setup: () => { fixture.profileError = { code: 'PGRST116', message: 'profil lipsă' }; } });
    await c.page.waitForURL(/index\.html/).catch(() => {}); await c.page.waitForTimeout(200);
    check(c.rpc.map(x => x.p_operatie), ['initializare'], 'Constatări: eșecul inițializării este raportat înainte de redirect');
    await c.page.context().close();

    /* helper-ul trimite numai cod/mesaj; în codul sursă, cele 5 puncte de salvare îl apelează */
    c = await constatariPage(browser);
    await c.page.waitForFunction(() => typeof reportConstatariDiagnostic === 'function'); await c.page.waitForTimeout(200);
    await c.page.evaluate(() => {
      reportConstatariDiagnostic('salvare_constatare', { code: '23505', message: 'duplicate key', details: 'Key (nr_inmatriculare)=(B123ABC)', vin: 'WVW123', form: { nume: 'Ion' } }, 'medium', 'Salvarea constatării a eșuat');
      reportConstatariDiagnostic('salvare_departament', new Error('Client Ion B123ABC'), 'medium', 'Salvarea departamentului a eșuat');
    });
    await c.page.waitForTimeout(200);
    check(c.rpc.map(x => x.p_detalii), [{ code: '23505', message: 'duplicate key' }, {}], 'date sensibile și obiectele de eroare complete nu sunt trimise');
    const src = fs.readFileSync(path.join(root, 'js/constatari_v2.js'), 'utf8');
    check(['salvare_constatare', 'salvare_departament', 'creare_fisa', 'salvare_deviz_final', 'sincronizare_repartizari', 'incarcare_date', 'initializare'].every(op => src.includes(`reportConstatariDiagnostic("${op}"`)), true, 'punctele de raportare sunt prezente în sursă');
    console.log(`TOTAL ${count} PASS — Chrome local, Supabase simulat`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
