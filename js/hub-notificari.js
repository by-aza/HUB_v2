/* Notificări HUB: clopoțelul comun din Index și Deviz Final (numai utilizatorii de birou). */
(function () {
  'use strict';

  const POLL_MS = 30000; /* reverificare dacă Realtime nu livrează */
  const LIMIT = 30;      /* câte notificări apar în listă */
  /* calea spre Constatări v2, independentă de pagina care încarcă scriptul */
  const CONSTATARI_URL = new URL('../modules/formulare/constatari_v2.html', document.currentScript.src);
  /* departamentul din DB → [eticheta afișată, clasa de culoare] */
  const DEPTS = {
    Mecanica: ['Mecanică', 'mechanic'],
    Electrica: ['Electrică', 'electric'],
    Vopsitorie: ['Vopsitorie', 'paint'],
    'Tinichigerie/Pregatire': ['Pregătire', 'prep'],
    Detailing: ['Detailing', 'detailing']
  };
  const STATUS_CLASS = { 'În lucru': 'work', 'Așteptare piese': 'wait', 'Finalizat': 'done' };

  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  /* pictograma clopoțel pentru paginile care nu aduc una proprie */
  function bellIcon() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    Object.entries({ viewBox: '0 0 24 24', width: '18', height: '18', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })
      .forEach(([name, value]) => svg.setAttribute(name, value));
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0');
    svg.append(path);
    return svg;
  }

  async function mount({ client, button }) {
    if (!client || !button) return;

    /* acces: Admin sau permisiunea constatari (RLS aplică aceeași regulă în baza de date) */
    const { data: sessionData } = await client.auth.getSession();
    const userId = sessionData?.session?.user?.id;
    if (!userId) return;
    const { data: profile, error } = await client.from('auth_profiles').select('rol_id, permissions').eq('id', userId).single();
    if (error || !(Number(profile?.rol_id) === 1 || profile?.permissions?.constatari === true)) return;

    /* contorul de pe clopoțel și panoul listei */
    const badge = el('span', 'hn-badge');
    badge.hidden = true;
    const panel = el('div', 'hn-panel');
    panel.id = 'hubNotificariPanel';
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notificări atelier');
    const list = el('div', 'hn-list');
    panel.append(el('div', 'hn-title', 'Notificări atelier'), list);
    button.classList.add('hn-bell');
    if (!button.querySelector('svg, i')) button.append(bellIcon());
    button.append(badge);
    button.setAttribute('aria-controls', panel.id);
    button.setAttribute('aria-expanded', 'false');
    button.hidden = false;
    document.body.append(panel);

    let loaded = false; /* false până la prima încărcare reușită */
    let busy = false;
    let again = false;
    let stopped = false;

    function paintBadge(count) {
      /* inelul pulsează cât există necitite; clasa rămasă nu repornește animația la reverificare */
      button.classList.toggle('hn-pulse', count > 0);
      badge.hidden = !count;
      badge.textContent = count > 99 ? '99+' : String(count);
      button.setAttribute('aria-label', count ? `Notificări: ${count} necitite` : 'Notificări');
    }

    function message(text) { list.replaceChildren(el('div', 'hn-empty', text)); }

    async function markRead(row, item) {
      if (row.citit) return;
      const { error: readError } = await client.from('hub_notificari_citiri').insert({ notificare_id: row.id, user_id: userId });
      if (readError && readError.code !== '23505') { console.warn('Notificarea nu a putut fi marcată citită.', readError.message); return; }
      row.citit = true;
      item.classList.replace('hn-unread', 'hn-read');
      item.querySelector('.hn-dot')?.remove();
      refresh();
    }

    function render(rows) {
      if (!rows.length) { message('Nu există notificări.'); return; }
      const focused = document.activeElement?.closest?.('.hn-item')?.dataset.id;
      list.replaceChildren(...rows.map((row) => {
        /* link real în filă nouă: devizul deschis rămâne neatins */
        const item = el('a', 'hn-item ' + (row.citit ? 'hn-read' : 'hn-unread'));
        const url = new URL(CONSTATARI_URL);
        url.searchParams.set('constatare_id', row.constatare_id);
        url.searchParams.set('departament', row.departament);
        item.href = url.href;
        item.target = '_blank';
        item.rel = 'noopener';
        item.dataset.id = String(row.id);
        const head = el('div', 'hn-row');
        const plate = el('strong', null, row.nr_inmatriculare || 'Fără număr');
        /* indicatorul de necitit: punct vizual, cu text pentru cititoarele de ecran */
        if (!row.citit) {
          const dot = el('span', 'hn-dot');
          dot.setAttribute('role', 'img');
          dot.setAttribute('aria-label', 'Necitită');
          plate.prepend(dot);
        }
        head.append(plate, el('span', 'hn-status hn-' + STATUS_CLASS[row.status], row.status));
        const when = new Date(row.creat_la).toLocaleString('ro-RO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const [deptName, deptClass] = DEPTS[row.departament] || [row.departament, 'other'];
        const meta = el('div', 'hn-meta');
        meta.append(el('span', 'hn-dept hn-dept-' + deptClass, deptName), [row.model_masina, when].map((part) => part && ' · ' + part).join(''));
        item.append(head, meta);
        item.addEventListener('click', () => markRead(row, item));
        item.addEventListener('auxclick', (event) => { if (event.button === 1) markRead(row, item); });
        return item;
      }));
      if (focused) list.querySelector(`[data-id="${focused}"]`)?.focus();
    }

    /* preia lista și totalul necitit din VIEW-ul 'hub_notificari_feed' (ultima pe mașină și departament, fără mașinile închise) */
    async function refresh() {
      if (stopped) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const [recent, unread] = await Promise.all([
          /* ordinea se aplică înaintea limitei: necitite, apoi citite; în fiecare grup cele mai noi primele */
          client.from('hub_notificari_feed').select('*').order('citit', { ascending: true })
            .order('creat_la', { ascending: false }).order('id', { ascending: false }).limit(LIMIT),
          client.from('hub_notificari_feed').select('id', { count: 'exact' }).eq('citit', false).limit(1)
        ]);
        if (recent.error || unread.error) throw recent.error || unread.error;
        if (stopped) return;
        loaded = true;
        paintBadge(unread.count || 0);
        render(recent.data || []);
      } catch (loadError) {
        console.warn('Notificările HUB nu au putut fi încărcate.', loadError?.message);
        if (!loaded) message('Notificările nu sunt disponibile momentan.');
      } finally {
        busy = false;
        if (again) { again = false; refresh(); }
      }
    }

    function toggle(open) {
      panel.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      if (!open) return;
      place();
      refresh();
    }

    /* panoul se aliniază sub clopoțel, fără să iasă din ecran */
    function place() {
      const box = button.getBoundingClientRect();
      /* dacă sub clopoțel rămâne prea puțin loc, panoul urcă */
      const top = Math.max(8, Math.min(box.bottom + 8, window.innerHeight - 248));
      const width = document.documentElement.clientWidth;
      panel.style.top = `${top}px`;
      panel.style.maxHeight = `${Math.max(120, Math.min(520, window.innerHeight - top - 8))}px`;
      panel.style.right = `${Math.max(8, Math.min(width - box.right, width - panel.offsetWidth - 8))}px`;
    }

    window.addEventListener('resize', () => { if (!panel.hidden) place(); });
    message('Se încarcă...');
    button.addEventListener('click', () => toggle(panel.hidden));
    document.addEventListener('click', (event) => {
      if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target) && event.target.isConnected) toggle(false);
    });
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !panel.hidden) { toggle(false); button.focus(); } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

    /* conexiune Supabase Realtime + reverificare periodică */
    const channel = client.channel('hub-notificari')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'hub_notificari' }, () => refresh())
      .subscribe();
    const timer = setInterval(refresh, POLL_MS);

    /* la deconectare sau schimbare de cont nu rămân date pe ecran */
    client.auth.onAuthStateChange((event, session) => {
      if (stopped || (event !== 'SIGNED_OUT' && (!session || session.user.id === userId))) return;
      stopped = true;
      clearInterval(timer);
      setTimeout(() => client.removeChannel(channel), 0);
      panel.remove();
      button.hidden = true;
    });

    await refresh();
  }

  window.HubNotificari = { mount };
})();
