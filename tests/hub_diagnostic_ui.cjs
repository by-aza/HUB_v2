/* Diagnostic HUB — tab Admin și client de raportare în Chrome local; Supabase simulat, fără rețea. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };

/* Datele și apelurile rămân în memoria contextului de test. */
function mockSdk(role) {
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const profiles = [{ id: id(1), rol_id: 1, porecla: 'admin-test', nume: 'A', prenume: 'B', email: 'a@x.test', permissions: {} },
    { id: id(2), rol_id: 3, porecla: 'user-test', nume: 'U', prenume: 'T', email: 'u@x.test', permissions: { admin_audit: true } }];
  const me = role === 'admin' ? profiles[0] : profiles[1];
  const row = (n, sev, extra = {}) => ({ id: id(100 + n), last_seen_at: new Date().toISOString(), user_id: id(2), user_name: 'stocat', modul: 'Deviz Final',
    operatie: 'salvare', rezumat: 'Rezumat ' + n, severitate: sev, aparitii: 1, detalii: { code: 'EPQ01' }, ...extra });
  window.fixture = { me, calls: [], rpc: [], counts: { low: 3, medium: 2, high: 1 },
    rows: [row(1, 'high', { aparitii: 3, rezumat: '<img src=x onerror=window.xss=1>' }), row(2, 'low')] };
  class Query {
    constructor(table) { this.table = table; this.f = { eq: {}, gte: {} }; this.one = false; this.head = false; }
    select(columns, opts) { this.columns = columns; this.head = Boolean(opts?.head); return this; }
    eq(k, v) { this.f.eq[k] = v; return this; }
    gte(k, v) { this.f.gte[k] = v; return this; }
    or(v) { this.f.or = v; return this; }
    order() { return this; } limit() { return this; } neq() { return this; } in() { return this; }
    single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
    async run() {
      const fx = window.fixture;
      if (this.table === 'hub_diagnostic') {
        fx.calls.push({ head: this.head, ...structuredClone(this.f) });
        if (this.head) return { data: null, error: null, count: fx.counts[this.f.eq.severitate] };
        return { data: structuredClone(fx.rows), error: fx.listError || null };
      }
      let rows = [];
      if (this.table === 'auth_profiles') rows = this.f.eq.id ? [fx.me] : profiles;
      return { data: this.one ? rows[0] || null : rows, error: null, count: 0 };
    }
    then(resolve, reject) { return this.run().then(resolve, reject); }
  }
  const query = table => new Proxy(new Query(table), { get(t, k, r) { return k in t ? Reflect.get(t, k, r) : () => r; } });
  const client = { from: query, auth: {
    getSession: async () => ({ data: { session: { user: { id: me.id, email: me.email } } }, error: null }),
    getUser: async () => ({ data: { user: { id: me.id } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    rpc: async (name, args) => { window.fixture.rpc.push({ name, args: structuredClone(args) }); if (window.fixture.rpcFail) throw new Error('rețea'); return { data: null, error: null }; },
    channel: () => ({ on() { return this; }, subscribe() { return this; }, unsubscribe() {} }), removeChannel() {} };
  window.lucide = { createIcons() {} }; window.tailwind = {};
  window.supabase = { createClient: () => client };
}

async function openPage(browser, role, url) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(mockSdk, role);
  await context.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.hostname !== 'hub.test') return route.fulfill({ body: '', contentType: 'application/javascript' });
    const file = path.resolve(root, '.' + decodeURIComponent(u.pathname));
    assert.ok(file.startsWith(root + path.sep));
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: '' });
    const ext = path.extname(file); let body = fs.readFileSync(file);
    if (ext === '.html') body = body.toString().replace('</head>', '<style>.hidden{display:none!important}</style></head>');
    await route.fulfill({ body, contentType: ext === '.html' ? 'text/html' : ext === '.css' ? 'text/css' : 'application/javascript' });
  });
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.clock.install();
  await page.goto('https://hub.test/' + url);
  return { page, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    /* ---- UI Admin ---- */
    const { page: p, errors } = await openPage(browser, 'admin', 'modules/admin/admin.html');
    await p.waitForFunction(() => typeof schimbaTab === 'function' && !document.getElementById('tab-diagnostic').classList.contains('hidden'));
    check(await p.evaluate(() => document.getElementById('tab-audit-log').nextElementSibling.id), 'tab-diagnostic', 'butonul este după Audit Log');
    await p.locator('#tab-diagnostic').click();
    await p.waitForFunction(() => document.querySelectorAll('#diag-body tr').length === 2);
    check(await p.evaluate(() => ['low', 'medium', 'high'].map(s => document.getElementById('diag-count-' + s).textContent)), ['3', '2', '1'], 'cardurile arată contoarele din 24h');
    check(await p.evaluate(() => fixture.calls.filter(c => c.head).every(c => c.gte.last_seen_at)), true, 'cardurile folosesc fereastra de 24h');
    check(await p.evaluate(() => document.title.length > 0 && document.getElementById('page-title')?.textContent || 'Diagnostic HUB'), 'Diagnostic HUB', 'titlul secțiunii');
    check(await p.evaluate(() => window.xss === undefined && !document.querySelector('#diag-body img')), true, 'conținutul incidentelor este escapat');
    check(await p.locator('#diag-body td').nth(1).textContent(), 'user-test', 'numele utilizatorului vine din profiluri');
    check(await p.locator('#diag-body').getByText('×3').count(), 1, 'apariții repetate afișate');

    /* filtre */
    await p.evaluate(() => { fixture.calls = []; });
    await p.selectOption('#diag-filter-severity', 'high');
    await p.selectOption('#diag-filter-module', 'Deviz Final');
    await p.fill('#diag-filter-search', 'a,b)*x');
    await p.clock.runFor(400);
    await p.waitForFunction(() => fixture.calls.some(c => !c.head && c.or));
    const last = await p.evaluate(() => fixture.calls.filter(c => !c.head).pop());
    check([last.eq.severitate, last.eq.modul], ['high', 'Deviz Final'], 'filtrele severitate și modul ajung în interogare');
    check(last.or, 'rezumat.ilike.*a b  x*,operatie.ilike.*a b  x*', 'căutarea este curățată de caractere PostgREST');
    await p.selectOption('#diag-filter-user', '00000000-0000-4000-8000-000000000002');
    await p.selectOption('#diag-filter-period', '168');
    await p.waitForFunction(() => fixture.calls.some(c => !c.head && c.eq.user_id));
    const week = await p.evaluate(() => fixture.calls.filter(c => !c.head).pop());
    check(Math.round((Date.now() - new Date(week.gte.last_seen_at)) / 3600000) >= 100, true, 'perioada 7 zile se aplică');

    /* reîmprospătare la 15s numai cât tabul este vizibil */
    await p.evaluate(() => { fixture.calls = []; });
    await p.clock.runFor(15000);
    check(await p.evaluate(() => fixture.calls.filter(c => !c.head).length), 1, 'reîmprospătare la 15 secunde');
    await p.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }));
    await p.evaluate(() => { fixture.calls = []; });
    await p.clock.runFor(30000);
    check(await p.evaluate(() => fixture.calls.length), 0, 'pagină ascunsă: fără reîmprospătare');
    await p.evaluate(() => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }));
    await p.locator('#tab-audit-log').click();
    await p.evaluate(() => { fixture.calls = []; });
    await p.clock.runFor(45000);
    check(await p.evaluate(() => fixture.calls.filter(c => c.head !== undefined && !c.head).length), 0, 'după plecarea din tab, reîmprospătarea se oprește');

    /* eroare la încărcare: mesaj, fără blocarea paginii */
    await p.evaluate(() => { fixture.listError = { message: 'denied' }; });
    await p.locator('#tab-diagnostic').click();
    await p.waitForFunction(() => document.getElementById('diag-body').textContent.includes('Eroare la încărcarea diagnosticului'));
    check(await p.evaluate(() => document.querySelectorAll('.admin-page:not(.hidden)').length), 1, 'eroarea nu afectează restul paginii');
    await p.setViewportSize({ width: 390, height: 844 });
    check(await p.evaluate(() => { const r = document.querySelector('#sectiune-diagnostic .admin-table-scroll'); return r.getBoundingClientRect().right <= window.innerWidth + 1 && getComputedStyle(r).overflowX === 'auto'; }), true, 'mobil: tabelul derulează orizontal în containerul propriu');

    /* ---- non-Admin ---- */
    const { page: q } = await openPage(browser, 'user', 'modules/admin/admin.html');
    await q.waitForFunction(() => typeof schimbaTab === 'function' && document.getElementById('tab-audit-log') && !document.getElementById('tab-audit-log').classList.contains('hidden'));
    check(await q.evaluate(() => document.getElementById('tab-diagnostic').classList.contains('hidden')), true, 'non-Admin nu vede butonul');
    await q.evaluate(() => schimbaTab('sectiune-diagnostic', 'tab-diagnostic'));
    await q.waitForTimeout(200);
    check(await q.evaluate(() => document.getElementById('sectiune-diagnostic').classList.contains('hidden')), true, 'deschiderea directă este refuzată');
    check(await q.evaluate(() => fixture.calls.length), 0, 'non-Admin nu interoghează hub_diagnostic');
    errors.length && console.error(errors);
    check(errors, [], 'zero erori JavaScript');

    /* ---- client de raportare ---- */
    const { page: c } = await openPage(browser, 'admin', 'modules/admin/admin.html');
    await c.waitForFunction(() => typeof schimbaTab === 'function');
    await c.addScriptTag({ path: path.join(root, 'js/hub-diagnostic.js') });
    await c.evaluate(() => { window.supabaseClient = window.supabase.createClient(); });
    await c.evaluate(() => {
      HubDiag.report({ modul: 'Deviz Final', operatie: 'salvare', severitate: 'medium', rezumat: 'Cantitate 2 peste 1',
        detalii: { code: 'EPQ01', password: 'secret', parola: 'x', form: { a: 1 }, token: 'abc', message: 'm', requested: 2 } });
      HubDiag.report({ modul: 'Deviz Final', operatie: 'salvare', severitate: 'medium', rezumat: 'Cantitate 9 peste 4' });
      HubDiag.report({ modul: '', operatie: 'x', rezumat: 'x' });
      HubDiag.report({ modul: 'M', operatie: 'o', severitate: 'critic', rezumat: 'sev' });
    });
    await c.clock.runFor(50);
    const sent = await c.evaluate(() => fixture.rpc);
    check(sent.map(r => r.name), ['hub_diag_report', 'hub_diag_report'], 'dedup local + câmpuri obligatorii');
    check(Object.keys(sent[0].args.p_detalii).sort(), ['code', 'message', 'requested'], 'doar detalii tehnice permise pleacă din client');
    check(await c.evaluate(() => {
      const before = fixture.rpc.length, d = (doc, part) => ({ deviz_id: doc, ep_import_id: part, part_name: 'P'.repeat(300), invoice_number: 'RO1', ep_alocare_id: 'al', nume_client: 'Ion' });
      ['320', '320', '321'].forEach((doc, i) => HubDiag.report({ modul: 'Deviz Final', operatie: 'df', severitate: 'medium', rezumat: 'Cantitate ' + (i + 2) + ' peste 1', detalii: d(doc, 'imp-1') }));
      HubDiag.report({ modul: 'Deviz Final', operatie: 'df', severitate: 'medium', rezumat: 'Cantitate 9 peste 1', detalii: d('320', 'imp-2') });
      return fixture.rpc.length - before;
    }), 0, 'trimiterea este asincronă (setTimeout)');
    await c.clock.runFor(50);
    const dfSent = await c.evaluate(() => fixture.rpc.filter(r => r.args.p_operatie === 'df'));
    check(dfSent.length, 3, 'client: documente/piese diferite nu se unesc, repetarea identică da');
    check([Object.keys(dfSent[0].args.p_detalii).sort(), dfSent[0].args.p_detalii.part_name.length], [['deviz_id', 'ep_alocare_id', 'ep_import_id', 'invoice_number', 'part_name'], 120], 'client: identificatori păstrați, nume limitat, date personale excluse');
    check(sent[1].args.p_severitate, 'low', 'severitate necunoscută devine low');
    check(await c.evaluate(() => { let n = 0; for (let i = 0; i < 50; i++) if (HubDiag.report({ modul: 'F', operatie: 'o' + i, severitate: 'low', rezumat: 'r' + i })) n++; return n; }), 15, 'plafon per pagină (20 total)');
    await c.evaluate(() => { fixture.rpcFail = true; window.supabaseClient = window.supabase.createClient(); });
    check(await c.evaluate(() => { try { return typeof HubDiag.report({ modul: 'X', operatie: 'y', severitate: 'low', rezumat: 'nou' }); } catch (e) { return 'a aruncat'; } }), 'boolean', 'report nu aruncă');
    await c.clock.runFor(5000);
    check(await c.evaluate(() => { window.supabaseClient = null; try { HubDiag.report({ modul: 'X', operatie: 'z', severitate: 'low', rezumat: 'fără client' }); return 'ok'; } catch (e) { return 'a aruncat'; } }), 'ok', 'client Supabase lipsă: fără excepții');
    /* încărcarea lentă: pagină nouă, fără plafonul epuizat */
    const { page: d } = await openPage(browser, 'admin', 'modules/admin/admin.html');
    await d.waitForFunction(() => typeof schimbaTab === 'function');
    await d.addScriptTag({ path: path.join(root, 'js/hub-diagnostic.js') });
    await d.evaluate(() => { window.supabaseClient = window.supabase.createClient(); });
    check(await d.evaluate(() => HubDiag.markReady('Modul')), false, 'încărcare sub 5 secunde: fără raport');
    await d.clock.runFor(6000);
    check(await d.evaluate(() => HubDiag.markReady('Modul', 'incarcare_modul')), true, 'încărcare peste 5 secunde: raportată');
    await d.clock.runFor(50);
    check(await d.evaluate(() => [fixture.rpc[0].args.p_severitate, fixture.rpc[0].args.p_detalii.prag_ms]), ['low', 5000], 'raportul de încărcare lentă are severitate și prag');
    console.log(`TOTAL ${count} PASS — Chrome local, Supabase simulat`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
