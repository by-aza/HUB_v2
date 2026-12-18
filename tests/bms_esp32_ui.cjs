/* Rând diagnostic ESP32 în dialogul „Baterii service” — Chrome local, Supabase simulat, fără scrieri în producție. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const shots = process.env.SHOT_DIR;
let count = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); count++; console.log('PASS ' + label); };

function mockSdk() {
  const id = '00000000-0000-4000-8000-000000000001';
  const fx = window.fixture = { espCalls: 0, espInFlight: 0, espMaxInFlight: 0, espDelay: 0, espError: false, espRow: null, bmsCalls: 0 };
  const bat = (n, soc) => ({ id: n, soc, voltage: 52.1, current: 3, power: 150, temperature: 24, remaining_capacity: 80, cell_delta: 0.01, online: true, updated_at: new Date().toISOString() });
  class Query {
    constructor(t) { this.t = t; }
    select() { return this; } eq() { return this; } in() { return this; } order() { return this; } limit() { return this; } neq() { return this; } or() { return this; } gte() { return this; }
    single() { this.one = true; return this; } maybeSingle() { this.one = true; return this; }
    async run() {
      if (this.t === 'auth_profiles') return { data: { nume: 'A', prenume: 'B', porecla: 'admin-test', rol_id: 1, permissions: {}, auth_roles: { numire_rol: 'Admin' } }, error: null };
      if (this.t === 'bms_status') { fx.bmsCalls++; return { data: [bat(1, 80), bat(2, 40)], error: null }; }
      if (this.t === 'esp32_status') {
        fx.espCalls++; fx.espInFlight++; fx.espMaxInFlight = Math.max(fx.espMaxInFlight, fx.espInFlight);
        if (fx.espDelay) await new Promise(r => setTimeout(r, fx.espDelay));
        fx.espInFlight--;
        return fx.espError ? { data: null, error: { message: 'denied' } } : { data: fx.espRow ? structuredClone(fx.espRow) : null, error: null };
      }
      return { data: this.one ? null : [], error: null, count: 0 };
    }
    then(a, b) { return this.run().then(a, b); }
  }
  const client = { from: t => new Query(t), auth: {
    getSession: async () => ({ data: { session: { user: { id, email: 'a@x.test' } } }, error: null }),
    getUser: async () => ({ data: { user: { id } }, error: null }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => ({}) },
    rpc: async () => ({ data: null, error: null }),
    channel: () => { const c = { on: () => c, subscribe: () => c, unsubscribe() {} }; return c; }, removeChannel() {} };
  window.supabase = { createClient: () => client };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await context.addInitScript(mockSdk);
    await context.route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.hostname !== 'hub.test') {
        /* Tailwind/Lucide reale din CDN, pentru a verifica layoutul; restul extern se blochează. */
        if (/tailwindcss|unpkg\.com\/lucide/.test(u.href)) return route.continue();
        if (u.hostname.includes('supabase')) return route.fulfill({ body: 'window.supabase=window.supabase;', contentType: 'application/javascript' });
        return route.fulfill({ body: '', contentType: u.pathname.endsWith('.css') ? 'text/css' : 'application/javascript' });
      }
      const file = path.resolve(root, '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname));
      assert.ok(file.startsWith(root + path.sep));
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404, body: '' });
      const ext = path.extname(file);
      await route.fulfill({ body: fs.readFileSync(file), contentType: ext === '.html' ? 'text/html' : ext === '.css' ? 'text/css' : 'application/javascript' });
    });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto('https://hub.test/index.html?hub=1');
    await page.waitForFunction(() => document.querySelector('#batteryLevels')?.textContent.includes('80%'));
    const fresh = (secAgo, extra = {}) => ({ temperature: 65, rssi: -66, uptime_seconds: 7500, ip: '192.168.1.152', updated_at: new Date(Date.now() - secAgo * 1000).toISOString(), ...extra });
    const txt = id => page.evaluate(i => document.getElementById(i).textContent, id);
    const esp = async () => page.evaluate(() => ['espOnline', 'espRssi', 'espTemp', 'espUptime', 'espIp'].map(i => document.getElementById(i).textContent.replace(/\u00a0/g, ' ')));

    check(await page.evaluate(() => fixture.espCalls), 0, 'nicio cerere ESP32 înainte de deschiderea dialogului');
    await page.evaluate(() => { fixture.espRow = { temperature: 65, rssi: -66, uptime_seconds: 7500, ip: '192.168.1.152', updated_at: new Date(Date.now() - 30000).toISOString() }; });
    await page.click('#batteryCard');
    await page.waitForFunction(() => document.getElementById('espOnline').textContent === 'Online');
    check(await esp(), ['Online', '-66 dBm', '65 °C', '2 h 5 min', '192.168.1.152'], 'ESP32 Online cu toate valorile');
    check(await page.evaluate(() => fixture.espCalls), 1, 'o cerere la deschiderea dialogului');
    check(await page.evaluate(() => { const r = document.getElementById('espStatus'), b = document.getElementById('batteryReadings'); return !!(r.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) && r.closest('dialog') === b.closest('dialog'); }), true, 'rândul este în dialog, deasupra cardurilor');
    check(await page.evaluate(() => document.querySelectorAll('#batteryReadings > section').length), 2, 'cardurile bateriilor rămân două');
    check(await page.evaluate(() => document.querySelectorAll('#espStatus svg').length), 5, 'pictogramele Lucide sunt randate');
    if (shots) await page.screenshot({ path: path.join(shots, 'desktop.png') });
    const desktopH = await page.evaluate(() => document.getElementById('espStatus').getBoundingClientRect().height);
    check(desktopH < 70, true, 'desktop: rând compact (' + Math.round(desktopH) + 'px)');

    /* reîmprospătare la 120 s, fără suprapunere */
    await page.evaluate(() => { fixture.espDelay = 0; fixture.espRow = { ...fixture.espRow, rssi: -80, updated_at: new Date().toISOString() }; });
    await page.waitForTimeout(100);
    check(await page.evaluate(() => fixture.espCalls), 1, 'fără cerere suplimentară înainte de 120 s');

    /* mobil */
    await page.setViewportSize({ width: 360, height: 700 });
    await page.waitForTimeout(200);
    const m = await page.evaluate(() => { const r = document.getElementById('espStatus'), rc = r.getBoundingClientRect(), d = document.getElementById('batteryDetails').getBoundingClientRect();
      return { overflow: r.scrollWidth > r.clientWidth + 1, inside: rc.left >= d.left && rc.right <= d.right, h: Math.round(rc.height), bodyOverflow: document.documentElement.scrollWidth > innerWidth }; });
    check([m.overflow, m.inside, m.bodyOverflow], [false, true, false], 'mobil 360px: fără depășire orizontală (' + m.h + 'px înălțime)');
    if (shots) await page.screenshot({ path: path.join(shots, 'mobile.png') });
    await page.setViewportSize({ width: 1440, height: 900 });

    /* stale, null, eroare, suprapunere — cu ceas controlat */
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espRow = { temperature: 50, rssi: -50, uptime_seconds: 10, ip: '10.0.0.5', updated_at: new Date(Date.now() - 400000).toISOString() }; });
    await page.click('#batteryCard');
    await page.waitForFunction(() => document.getElementById('espOnline').textContent === 'Offline');
    check(await esp(), ['Offline', '—', '—', '—', '—'], 'date vechi de peste 5 min: Offline, valori ascunse');
    check(await page.evaluate(() => document.getElementById('batteryReadings').textContent.includes('Online') && document.getElementById('batteryLevels').textContent.includes('80%')), true, 'bateriile rămân online independent de ESP32');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espRow = { temperature: null, rssi: null, uptime_seconds: null, ip: null, updated_at: new Date().toISOString() }; });
    await page.click('#batteryCard');
    await page.waitForFunction(() => document.getElementById('espOnline').textContent === 'Online');
    check(await esp(), ['Online', '—', '—', '—', '—'], 'valori null: Online, liniuțe');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espRow = null; });
    await page.click('#batteryCard');
    await page.waitForFunction(() => document.getElementById('espOnline').textContent === 'Fără date');
    check((await esp())[0], 'Fără date', 'fără rând: „Fără date”');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espError = true; });
    await page.click('#batteryCard');
    await page.waitForFunction(() => document.getElementById('espOnline').textContent === 'Indisponibil');
    check(await page.evaluate(() => document.querySelectorAll('#batteryReadings > section').length), 2, 'eroare ESP32: cardurile bateriilor neafectate');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espError = false; fixture.espRow = null; });

    /* ceas simulat: interval de 120 s, vizibilitate, închidere, cereri suprapuse */
    await page.clock.install();
    await page.evaluate(() => { fixture.espCalls = 0; fixture.espDelay = 200000; fixture.espMaxInFlight = 0; });
    await page.click('#batteryCard');
    await page.clock.runFor(400);
    check(await page.evaluate(() => fixture.espCalls), 1, 'ceas: o cerere la deschidere');
    await page.clock.runFor(150000);
    check(await page.evaluate(() => [fixture.espCalls, fixture.espMaxInFlight]), [1, 1], 'cerere lentă (tick la 120 s): nicio cerere suprapusă');
    await page.clock.runFor(100000);
    await page.evaluate(() => { fixture.espDelay = 0; fixture.espCalls = 0; });
    await page.clock.runFor(250000);
    check(await page.evaluate(() => fixture.espCalls >= 1), true, 'după eliberare, cererea periodică la 120 s continuă');
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.evaluate(() => { fixture.espCalls = 0; });
    await page.clock.runFor(360000);
    check(await page.evaluate(() => fixture.espCalls), 0, 'pagină ascunsă: fără cereri');
    await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }));
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.clock.runFor(50);
    check(await page.evaluate(() => fixture.espCalls), 1, 'revenire în filă: reîmprospătare imediată');
    await page.keyboard.press('Escape');
    await page.evaluate(() => { fixture.espCalls = 0; });
    await page.clock.runFor(360000);
    check(await page.evaluate(() => fixture.espCalls), 0, 'dialog închis: fără cereri');
    check(errors, [], 'fără erori JavaScript în pagină');
    console.log(`\n${count} verificări trecute`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
