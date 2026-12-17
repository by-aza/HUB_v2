/* Diagnostic HUB — client mic de raportare, nu blochează și nu aruncă niciodată în fluxul HUB. */
(function () {
    'use strict';

    /* limite client: serverul le aplică din nou (curățare, plafon, deduplicare) */
    const DEDUP_MS = 60000;      // același incident nu se retrimite mai des de 60 s
    const MAX_PER_PAGE = 20;     // plafon de evenimente trimise per încărcare de pagină
    const TIMEOUT_MS = 4000;     // abandonează raportul dacă rețeaua nu răspunde
    const SLOW_MS = 5000;        // prag inițial pentru încărcare lentă
    const SEVERITIES = ['low', 'medium', 'high'];
    /* singurele chei de detalii trimise; câmpurile formularelor nu sunt acceptate */
    const DETAIL_KEYS = ['code', 'message', 'hint', 'status', 'durata_ms', 'prag_ms', 'requested', 'available',
        'id', 'deviz_id', 'ep_import_id', 'ep_alocare_id', 'part_name', 'invoice_number'];
    /* limite pe cheie: identificatori 64, denumire piesă 120, număr factură 60, restul 300 */
    const DETAIL_MAX = { id: 64, deviz_id: 64, ep_import_id: 64, ep_alocare_id: 64, part_name: 120, invoice_number: 60 };
    /* identificatorii intră în cheia de deduplicare: documente/piese diferite nu se unesc */
    const IDENTITY_KEYS = ['id', 'deviz_id', 'ep_import_id', 'ep_alocare_id', 'part_name', 'invoice_number'];

    const recent = new Map();
    let sent = 0;

    function safeDetails(details) {
        const out = {};
        if (!details || typeof details !== 'object') return out;
        DETAIL_KEYS.forEach((key) => {
            const value = details[key];
            if (typeof value === 'string') out[key] = value.slice(0, DETAIL_MAX[key] || 300);
            else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
        });
        return out;
    }

    /* trimite un incident; întoarce imediat și ignoră orice eroare */
    function report(event) {
        try {
            const e = event || {};
            const severitate = SEVERITIES.includes(e.severitate) ? e.severitate : 'low';
            const modul = String(e.modul || '').slice(0, 60);
            const operatie = String(e.operatie || '').slice(0, 120);
            const rezumat = String(e.rezumat || '').slice(0, 300);
            if (!modul || !operatie || !rezumat) return false;

            const detalii = safeDetails(e.detalii);
            const key = [modul, operatie, rezumat.replace(/[0-9]+/g, '#')]
                .concat(IDENTITY_KEYS.map(function (k) { return detalii[k] === undefined ? '' : String(detalii[k]); })).join('|');
            const now = Date.now();
            if (recent.has(key) && now - recent.get(key) < DEDUP_MS) return false;
            if (sent >= MAX_PER_PAGE) return false;
            recent.set(key, now);
            sent += 1;

            const payload = {
                p_modul: modul, p_operatie: operatie, p_severitate: severitate,
                p_rezumat: rezumat, p_detalii: detalii
            };
            /* în afara fluxului curent: raportul nu întârzie acțiunea utilizatorului */
            setTimeout(function () {
                try {
                    /* unele pagini (ex. Constatări v2) definesc clientul ca const global din config.js, fără window.supabaseClient */
                    const client = window.supabaseClient || (typeof supabaseClient !== 'undefined' ? supabaseClient : null);
                    if (!client || typeof client.rpc !== 'function') return;
                    const timeout = new Promise(function (resolve) { setTimeout(resolve, TIMEOUT_MS); });
                    Promise.race([Promise.resolve(client.rpc('hub_diag_report', payload)), timeout])
                        .catch(function () { /* diagnosticul nu se raportează pe sine */ });
                } catch (_) { /* ignorat intenționat */ }
            }, 0);
            return true;
        } catch (_) {
            return false;
        }
    }

    /* raportează încărcarea lentă; durata se măsoară de la începutul navigării până la datele esențiale */
    function markReady(modul, operatie) {
        try {
            const elapsed = Math.round(performance.now());
            if (elapsed < SLOW_MS) return false;
            return report({
                modul: modul, operatie: operatie || 'incarcare_modul',
                severitate: elapsed >= 15000 ? 'medium' : 'low',
                rezumat: 'Încărcare lentă a modulului',
                detalii: { durata_ms: elapsed, prag_ms: SLOW_MS }
            });
        } catch (_) {
            return false;
        }
    }

    window.HubDiag = { report: report, markReady: markReady };
})();
