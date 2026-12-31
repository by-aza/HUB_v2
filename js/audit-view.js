// Afișarea și regăsirea evenimentelor din Audit Log (Admin). Numai citire: nu modifică înregistrările.
(function (root) {
    /* evenimentul tehnic ascuns implicit: linii rescrise la salvarea Devizului Final */
    const TECHNICAL_ACTION = 'df_source_line_removed';

    /* module: eticheta afișată și toate denumirile stocate, inclusiv cele istorice */
    const MODULES = [
        ['Autentificare', ['Autentificare']],
        ['Avansuri', ['Avansuri']],
        ['AWB', ['AWB']],
        ['Cereri de plată', ['Cereri de plată']],
        ['Piese SH', ['Comenzi Piese SH', 'HUB Admin - Piese SH']],
        ['Constatări', ['Constatări', 'Constatari']],
        ['Consumabile', ['Consumabile']],
        ['Detailing', ['Detailing']],
        ['Deviz Estimativ', ['Deviz Estimativ']],
        ['Deviz Final', ['Deviz Final']],
        ['Evidență Facturi & Piese', ['Evidență Facturi & Piese']],
        ['Flotă', ['Flotă']],
        ['Gestionare Utilizatori', ['Gestionare Utilizatori']]
    ];

    /* acțiuni: eticheta română, valorile stocate și tonul culorii */
    const ACTIONS = [
        ['Creare', ['CREATE'], 'ok'],
        ['Modificare', ['UPDATE'], 'change'],
        ['Ștergere', ['DELETE'], 'delete'],
        ['Schimbare status', ['STATUS', 'STATUS_CHANGE', 'STATUS_RESET', 'DEPARTMENT_STATUS'], 'change'],
        ['Repartizare', ['ASSIGNMENT_CHANGE'], 'change'],
        ['Salvare secțiune', ['DEPARTMENT_SAVE'], 'change'],
        ['Finalizare', ['CAR_DONE', 'DEPARTMENT_DONE'], 'ok'],
        ['Redeschidere', ['DEPARTMENT_REOPEN'], 'change'],
        ['Reactivare', ['REACTIVATE'], 'ok'],
        ['Arhivare', ['ARCHIVE'], 'change'],
        ['Autentificare', ['login', 'LOGIN'], 'neutral'],
        ['Delogare', ['logout', 'LOGOUT'], 'neutral'],
        ['Resetare parolă', ['RESET_PASSWORD'], 'neutral'],
        ['Printare', ['PRINT'], 'neutral'],
        ['Export', ['EXPORT'], 'neutral'],
        ['Piese Deviz Final', ['save_df'], 'change'],
        ['Salvare factură', ['save_invoice'], 'change'],
        ['Ștergere factură', ['delete_invoice'], 'delete'],
        ['Salvare furnizor', ['save_supplier'], 'change'],
        ['Alocare piese', ['save_allocations'], 'change'],
        ['Eliberare cantitate', ['release_quantity'], 'change'],
        ['Retur / transfer', ['register_movement'], 'neutral'],
        ['Asociere cu Deviz Final', ['associate_df'], 'change'],
        ['Legare istorică', ['legacy_df_link'], 'change'],
        ['Schimbare coeficient', ['default_key_change', 'set_default'], 'change'],
        ['Linie DF rescrisă (tehnic)', [TECHNICAL_ACTION], 'neutral']
    ];

    const actionByValue = new Map(ACTIONS.flatMap((item) => item[1].map((value) => [value, item])));
    const moduleByValue = new Map(MODULES.flatMap(([label, values]) => values.map((value) => [value, label])));

    const moduleLabel = (value) => moduleByValue.get(value) || value || '—';
    const actionLabel = (value) => actionByValue.get(value)?.[0] || value || '—';
    const moduleValues = (label) => MODULES.find((item) => item[0] === label)?.[1] || [label];
    const actionValues = (label) => ACTIONS.find((item) => item[0] === label)?.[1] || [label];

    /* culoarea acțiunii: erori și AI au prioritate față de tipul operației */
    function actionTone(modul, actiune) {
        if (/error|fail|eroare/i.test(actiune || '')) return 'error';
        if (/(^|[^a-z])AI([^a-z]|$)/i.test(`${modul || ''} ${actiune || ''}`.replace(/_/g, ' '))) return 'ai';
        return actionByValue.get(actiune)?.[2] || 'neutral';
    }

    const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
    const list = (value) => (Array.isArray(value) ? value.filter(isObject) : []);
    const text = (value) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '');
    const num = (value) => (value !== null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
    const qty = (value) => (num(value) === null ? '' : num(value).toLocaleString('ro-RO', { maximumFractionDigits: 3 }));
    const money = (value) => (num(value) === null ? '' : `${num(value).toLocaleString('ro-RO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} RON`);
    const lines = (count) => `${count} ${Number(count) === 1 ? 'linie' : 'linii'}`;
    const join = (parts) => parts.filter(Boolean).join(' · ');
    const field = (label, value) => (value ? `${label} ${value}` : '');
    const plates = (items) => [...new Set(items.map((item) => text(item.nr_inmatriculare_original || item.nr_inmatriculare)).filter(Boolean))].slice(0, 3).join(', ');
    const sumQty = (items) => (items.length && items.every((item) => num(item.cantitate) !== null)
        ? qty(items.reduce((total, item) => total + num(item.cantitate), 0)) : '');

    /* cel mult `max` elemente în rând; detaliile afișează lista completă */
    const some = (items, max) => (items.length > max ? `${items.slice(0, max).join(', ')} +${items.length - max}` : items.join(', '));
    const limit = (ctx) => (ctx.full ? Infinity : 2);
    const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

    /* valoarea facturii din pozițiile salvate, rotunjită pe linie ca în registru; fără date complete nu se afișează */
    function invoiceTotals(items) {
        if (!items.length) return null;
        let net = 0, vat = 0;
        for (const line of items) {
            const count = num(line.cantitate), price = num(line.pret_achizitie_net), rate = num(line.tva_proc);
            if (count === null || price === null || rate === null) return null;
            net += round2(price * count);
            vat += round2((price * count * rate) / 100);
        }
        return { net: round2(net), gross: round2(net + vat) };
    }
    const totalsText = (totals) => (totals ? `${money(totals.net)} fără TVA (${money(totals.gross)} cu TVA)` : '');

    /* piesa și factura unei linii, citite din registrul actual și marcate ca atare */
    function partText(ctx, lineId) {
        const line = ctx.lines?.get(String(lineId || ''));
        if (!line?.name) return '';
        return `${line.name}${line.invoice ? `, factura ${line.invoice}` : ''} (actual)`;
    }
    const lineOfAllocation = (ctx, allocationId) => ctx.allocations?.get(String(allocationId || ''))?.line;

    function savedInvoice(data) {
        const invoice = data.after?.invoice || {}, previous = data.before?.invoice;
        const items = list(data.after?.lines), oldItems = list(data.before?.lines);
        const plateList = [...new Set(list(data.request?.lines).map((line) => text(line.nr_inmatriculare)).filter(Boolean))];
        const total = invoiceTotals(items);
        if (data.before === null) {
            return join([field('Factură nouă', text(invoice.numar)), text(invoice.furnizor_denumire_originala), text(invoice.data_factura),
                items.length ? lines(items.length) : '', totalsText(total), some(plateList, 3)]);
        }
        if (!isObject(previous)) {
            return join([field('Factura', text(invoice.numar)), text(invoice.furnizor_denumire_originala), text(invoice.data_factura), items.length ? lines(items.length) : '', totalsText(total)]);
        }
        /* modificare: numai diferențele dintre starea dinainte și cea de după */
        const changes = [];
        const renamed = (label, from, to) => { if (text(from) !== text(to)) changes.push(`${label} ${text(from) || '—'} → ${text(to) || '—'}`); };
        renamed('număr', previous.numar, invoice.numar);
        renamed('furnizor', previous.furnizor_denumire_originala, invoice.furnizor_denumire_originala);
        renamed('data', previous.data_factura, invoice.data_factura);
        renamed('status', previous.status_document, invoice.status_document);
        if (Array.isArray(data.before.lines) && Array.isArray(data.after?.lines)) {
            const byId = new Map(oldItems.map((line) => [line.id, line]));
            const added = items.filter((line) => !byId.has(line.id)).length;
            const removed = oldItems.filter((line) => !items.some((item) => item.id === line.id)).length;
            const edited = items.filter((line) => byId.has(line.id) && ['denumire', 'cod_piesa', 'cantitate', 'pret_achizitie_net', 'tva_proc', 'coeficient_df', 'observatii']
                .some((key) => text(line[key]) !== text(byId.get(line.id)[key]))).length;
            if (added) changes.push(`adăugate: ${lines(added)}`);
            if (removed) changes.push(`eliminate: ${lines(removed)}`);
            if (edited) changes.push(`modificate: ${lines(edited)}`);
        }
        const before = invoiceTotals(oldItems);
        const amount = before && total && (before.net !== total.net || before.gross !== total.gross)
            ? `total ${money(before.net)} → ${money(total.net)} fără TVA (${money(total.gross)} cu TVA)` : totalsText(total);
        return join([`Factură modificată ${text(invoice.numar)}`.trim(), text(invoice.furnizor_denumire_originala), ...changes, amount]);
    }

    /* numai numele câmpurilor schimbate: valorile de contact și IBAN rămân în detalii */
    const SUPPLIER_FIELDS = [['cui', 'CUI'], ['adresa', 'adresă'], ['oras', 'oraș'], ['registru_comert', 'registrul comerțului'],
        ['persoana_contact', 'persoană de contact'], ['telefon', 'telefon'], ['email', 'e-mail'], ['observatii', 'observații'], ['activ', 'stare activ']];
    function savedSupplier(data) {
        const supplier = data.after?.supplier || {}, previous = data.before?.supplier;
        const name = text(supplier.denumire);
        if (!name) return '';
        if (data.before === null) return `Furnizor nou: ${name}`;
        if (!isObject(previous)) return `Furnizor ${name}`;
        const changed = SUPPLIER_FIELDS.filter(([key]) => String(previous[key] ?? '') !== String(supplier[key] ?? '')).map(([, label]) => label);
        if (text(previous.denumire) !== name) changed.unshift(`denumire (${text(previous.denumire)} → ${name})`);
        const accounts = (value) => JSON.stringify(list(value).map((item) => [item.iban, item.banca]).sort());
        if (Array.isArray(data.before.accounts) && accounts(data.before.accounts) !== accounts(data.after.accounts)) changed.push('conturi bancare');
        return `Furnizor ${name} modificat${changed.length ? `: ${changed.join(', ')}` : ''}`;
    }

    /* atribuire nouă sau reatribuire, după starea anterioară a aceleiași alocări */
    function savedAllocations(data, row, ctx) {
        const items = list(data.request?.items);
        if (!items.length) return '';
        const previous = new Map(list(data.before).map((item) => [item.id, item]));
        const parts = items.map((item) => {
            const old = previous.get(item.id);
            const part = partText(ctx, item.linie_id);
            const plate = text(item.nr_inmatriculare), oldPlate = text(old?.nr_inmatriculare_original);
            const amount = old && num(old.cantitate) !== num(item.cantitate) ? `${qty(old.cantitate)} → ${qty(item.cantitate)}` : qty(item.cantitate);
            const where = old && oldPlate && oldPlate !== plate ? `${oldPlate} → ${plate}` : plate;
            return `${old ? 'Reatribuit' : 'Atribuit'} ${join([`${amount}${part ? ` × ${part}` : ' buc.'}`, where])}`;
        });
        return some(parts, limit(ctx));
    }

    /* piesele intrate și ieșite din Deviz Final: comparația cantităților pe alocare, ca în funcția de salvare */
    function importedParts(data) {
        if (!Array.isArray(data.before) || !Array.isArray(data.after)) return { added: [], removed: [] };
        const totals = new Map();
        const collect = (items, sign) => {
            for (const line of list(items)) {
                const key = text(line.ep_alocare_id), count = num(line.cantitate);
                if (!key || count === null) continue;
                const entry = totals.get(key) || { delta: 0, line };
                entry.delta += sign * count;
                totals.set(key, entry);
            }
        };
        collect(data.before, -1);
        collect(data.after, 1);
        const describe = ({ delta, line }) => {
            const name = text(line.ep_snapshot?.name) || text(line.denumire);
            const invoice = text(line.ep_snapshot?.invoice_number);
            return `${qty(Math.abs(delta))} × ${name || 'piesă'}${invoice ? ` (factura ${invoice})` : ''}`;
        };
        const changed = [...totals.values()].filter((entry) => Math.abs(entry.delta) > 1e-9);
        return { added: changed.filter((entry) => entry.delta > 0).map(describe), removed: changed.filter((entry) => entry.delta < 0).map(describe) };
    }

    function devizTotals(data) {
        const result = data.result || {};
        return join([field('total', money(result.total_general)), num(result.total_avans) ? field('avans', money(result.total_avans)) : '',
            Array.isArray(data.request?.lines) ? lines(data.request.lines.length) : '']);
    }

    /* rezumate din evenimentul original; numai ce lipsește este completat din registrul actual */
    const SUMMARIES = {
        save_df(data, row, ctx) {
            const header = data.request?.header || {}, result = data.result || {};
            const { added, removed } = importedParts(data);
            const car = join([field('Deviz Final', text(result.id_deviz_final)), text(header.nr_inmatriculare || header.auto)]);
            if (row.view?.kind === 'deviz') return join([car, devizTotals(data)]);
            const parts = join([added.length ? `importate: ${some(added, limit(ctx))}` : '', removed.length ? `scoase: ${some(removed, limit(ctx))}` : '']);
            return join([car, parts || devizTotals(data)]);
        },
        save_invoice: savedInvoice,
        delete_invoice(data) {
            const invoice = data.before?.invoice || {};
            const removed = list(data.before?.removed_lines).map((item) => item.line).filter(isObject);
            return join([field('Factură ștearsă', text(invoice.numar)), text(invoice.furnizor_denumire_originala),
                num(data.result?.deleted_lines) === null ? '' : lines(data.result.deleted_lines), totalsText(invoiceTotals(removed))]);
        },
        save_supplier: savedSupplier,
        save_allocations: savedAllocations,
        release_quantity(data, row, ctx) {
            const allocation = data.before?.allocation || {}, transfer = data.before?.transfer;
            const source = transfer?.id ? transfer : allocation;
            return join([`${transfer?.id ? 'Transfer anulat' : 'Eliberare'}: ${join([field('cantitate', qty(data.result?.released_qty)), partText(ctx, source.linie_id)])}`,
                plates([allocation])]);
        },
        register_movement(data, row, ctx) {
            const after = data.after || {};
            const kind = row.entitate === 'ep_retururi' ? 'Retur' : row.entitate === 'ep_transferuri_magazie' ? 'Transfer în magazie' : 'Mișcare';
            const current = ctx.allocations?.get(String(after.alocare_id || ''))?.plate;
            return join([`${kind}: ${join([field('cantitate', qty(after.cantitate)), partText(ctx, after.linie_id)])}`,
                current ? `${current} (actual)` : '', field('referință', text(after.referinta)), text(after.motiv)]);
        },
        associate_df(data, row, ctx) {
            const items = list(data.request?.items);
            const parts = items.map((item) => {
                const part = partText(ctx, lineOfAllocation(ctx, item.alocare_id));
                return part ? `${qty(item.cantitate)} × ${part}` : '';
            }).filter(Boolean);
            return join([field('Deviz Final', text(data.result?.df_id ?? data.request?.df_id)),
                items.length ? `asociate: ${parts.length === items.length ? some(parts, limit(ctx)) : join([`${items.length} ${items.length === 1 ? 'piesă' : 'piese'}`, field('cantitate', sumQty(items))])}` : '',
                plates(list(data.result?.associations))]);
        },
        legacy_df_link(data) {
            return join([field('Deviz Final', text(data.df_id)), field('factura', text(data.invoice_number)), field('cod', text(data.code)), field('cantitate', qty(data.qty))]);
        },
        default_key_change(data) {
            const before = text(data.before?.coeficient_df), after = text(data.after?.coeficient_df);
            return after ? `Coeficient implicit DF: ${before ? `${before} → ` : ''}${after}` : '';
        },
        set_default(data, row) {
            return SUMMARIES.default_key_change(data, row);
        },
        [TECHNICAL_ACTION](data) {
            const line = data.before || {};
            if (!text(line.denumire)) return '';
            return join([field('Deviz Final', text(line.id_deviz_final)), 'linie internă rescrisă, nu o ștergere confirmată', text(line.denumire),
                field('cantitate', qty(line.cantitate)), field('factura', text(line.ep_snapshot?.invoice_number))]);
        }
    };

    function parsePayload(row) {
        const source = String(row?.descriere ?? '');
        if (!/^\s*\{/.test(source)) return null;
        try {
            const data = JSON.parse(source);
            return isObject(data) ? data : null;
        } catch {
            return null;
        }
    }

    /* identificatorii pentru care piesa și factura trebuie citite, grupat, din registrul actual */
    function epReferences(rows) {
        const lineIds = new Set(), allocationIds = new Set();
        const add = (set, value) => { if (/^[0-9a-f-]{36}$/i.test(String(value || ''))) set.add(String(value)); };
        for (const row of rows) {
            if (!['save_allocations', 'release_quantity', 'register_movement', 'associate_df'].includes(row?.actiune)) continue;
            const data = parsePayload(row);
            if (!data) continue;
            if (row.actiune === 'save_allocations') list(data.request?.items).forEach((item) => add(lineIds, item.linie_id));
            if (row.actiune === 'release_quantity') add(lineIds, data.before?.transfer?.linie_id || data.before?.allocation?.linie_id);
            if (row.actiune === 'register_movement') { add(lineIds, data.after?.linie_id); add(allocationIds, data.after?.alocare_id); }
            if (row.actiune === 'associate_df') list(data.request?.items).forEach((item) => add(allocationIds, item.alocare_id));
        }
        return { lineIds: [...lineIds], allocationIds: [...allocationIds] };
    }

    /* textul din coloana Descriere; `ctx` = {lines, allocations, full}; conținutul original rămâne în detalii */
    function summarize(row, ctx = {}) {
        const raw = row?.descriere;
        if (raw === null || raw === undefined || raw === '') return '—';
        const source = String(raw);
        if (!/^\s*[\[{]/.test(source)) return source;
        let data;
        try {
            data = JSON.parse(source);
        } catch {
            return 'Conținut tehnic care nu poate fi interpretat (vezi detalii)';
        }
        const builder = isObject(data) && Object.prototype.hasOwnProperty.call(SUMMARIES, row.actiune) ? SUMMARIES[row.actiune] : null;
        let result = '';
        try {
            result = builder ? builder(data, row, ctx) : '';
        } catch {
            result = ''; // structură neașteptată: fără informații presupuse
        }
        return result || 'Date tehnice fără rezumat (vezi detalii)';
    }

    /* formatare lizibilă pentru detalii; conținutul invalid rămâne neschimbat */
    function prettyPayload(raw) {
        const source = raw === null || raw === undefined ? '' : String(raw);
        if (!/^\s*[\[{]/.test(source)) return source;
        try {
            return JSON.stringify(JSON.parse(source), null, 2);
        } catch {
            return source;
        }
    }

    /* valoare citată pentru filtrele compuse PostgREST */
    const quote = (value) => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    const plain = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

    /* expresie pentru căutare pe server, fără diferență între litere cu și fără diacritice */
    function searchPattern(term) {
        const classes = { a: '[aăâ]', i: '[iî]', s: '[sșş]', t: '[tțţ]' };
        return Array.from(plain(term), (char) => {
            if (classes[char]) return classes[char];
            if (/\s|_|-/.test(char)) return '[ _-]';
            return /[.*+?^${}()|[\]\\]/.test(char) ? `\\${char}` : char;
        }).join('');
    }

    const isConstatare = (row) => row?.entitate === 'constatare' && /^\d+$/.test(String(row.entitate_id ?? ''));

    /* formatul evenimentelor noi: „NUMĂR · constatare #id · text”, numărul fiind cel de la momentul operației */
    function capturedConstatare(row) {
        const match = String(row?.descriere ?? '').match(/^(?:([^·]{1,24}?) · )?constatare #(\d+) · ([\s\S]*)$/);
        if (!match || match[2] !== String(row.entitate_id)) return null;
        return { plate: match[1] || '', text: match[3] };
    }

    /* identificatorii pentru care numărul auto trebuie citit, într-o singură cerere, din fișa actuală */
    const constatareIdsToResolve = (rows) => [...new Set(rows.filter((row) => isConstatare(row) && !capturedConstatare(row)?.plate)
        .map((row) => String(row.entitate_id)))];

    /* `current` = Map(id -> număr din fișa actuală); `source` deosebește proveniența numărului */
    function constatareParts(row, current = new Map()) {
        if (!isConstatare(row)) return null;
        const captured = capturedConstatare(row);
        const id = String(row.entitate_id);
        const plate = captured?.plate || text(current.get(id));
        return { id, plate, source: captured?.plate ? 'event' : plate ? 'current' : null, text: captured ? captured.text : summarize(row) };
    }

    /* căutare după număr auto în fișele actuale: ignoră spațiile și cratimele */
    function platePattern(term) {
        const value = plain(term).replace(/[^a-z0-9]/g, '');
        return value.length >= 3 && /\d/.test(value) ? Array.from(value).join('[ -]*') : '';
    }

    /* aplică filtrele pe server; `profiles` = [{id, name, names[]}]; `constatareIds` = fișe găsite după număr */
    function applyFilters(query, filters, profiles = [], constatareIds = [], contentOnly = false) {
        if (filters.module) query = query.in('modul', moduleValues(filters.module));
        if (filters.action) query = query.in('actiune', actionValues(filters.action));
        if (!filters.technical && !actionValues(filters.action).includes(TECHNICAL_ACTION)) {
            query = query.or(`actiune.is.null,actiune.neq.${TECHNICAL_ACTION}`);
        }
        if (filters.userId) {
            const names = profiles.find((profile) => profile.id === filters.userId)?.names || [];
            const legacy = names.length ? `,and(user_id.is.null,user_name.in.(${names.map(quote).join(',')}))` : '';
            query = query.or(`user_id.eq.${filters.userId}${legacy}`);
        }
        if (filters.from) query = query.gte('created_at', new Date(`${filters.from}T00:00:00`).toISOString());
        if (filters.to) {
            const end = new Date(`${filters.to}T00:00:00`);
            end.setDate(end.getDate() + 1);
            query = query.lt('created_at', end.toISOString());
        }
        const term = plain(filters.search).slice(0, 80);
        if (term) {
            const pattern = quote(searchPattern(term));
            const columns = contentOnly ? ['descriere', 'user_name', 'entitate_id'] : ['descriere', 'modul', 'actiune', 'user_name', 'entitate_id'];
            const parts = columns.map((column) => `${column}.imatch.${pattern}`);
            const matching = (items) => items.filter(([label]) => plain(label).includes(term)).flatMap((item) => item[1]);
            const modules = contentOnly ? [] : matching(MODULES), actions = contentOnly ? [] : matching(ACTIONS);
            const users = profiles.filter((profile) => plain(profile.name).includes(term)).map((profile) => profile.id);
            if (modules.length) parts.push(`modul.in.(${modules.map(quote).join(',')})`);
            if (actions.length) parts.push(`actiune.in.(${actions.map(quote).join(',')})`);
            if (users.length) parts.push(`user_id.in.(${users.join(',')})`);
            const exact = term.match(/^(?:constatare\s*)?#\s*(\d+)$/)?.[1];
            const ids = [...new Set([...constatareIds.map(String), ...(exact ? [exact] : [])])];
            if (ids.length) parts.push(`and(entitate.eq.constatare,entitate_id.in.(${ids.map(quote).join(',')}))`);
            query = query.or(parts.join(','));
        }
        return query;
    }

    /*
     * Deviz Final: aceeași salvare apare ca `save_df` (baza de date, modul stocat Evidență Facturi & Piese)
     * și ca CREATE/UPDATE (browser). Clasificarea este numai de afișare:
     *   piese   – save_df cu cantități importate/scoase: rămâne în Evidență Facturi & Piese;
     *   deviz   – save_df fără piese schimbate: creare/modificare de Deviz Final;
     *   dublura – confirmarea din browser a unui rând „deviz”: ascunsă, vizibilă cu evenimentele tehnice.
     */
    const dfNumber = (value) => String(value ?? '').replace(/^DF-/i, '').replace(/^0+/, '');
    const EMPTY_PARTS = '{"after": [], "before": [],%';

    /* cheie de ordonare identică cu cea din baza de date: moment (cu microsecunde), apoi id */
    function sortKey(row) {
        const [, main, fraction = '', zone = ''] = String(row.created_at).match(/^(.*?)(?:\.(\d+))?(Z|[+-]\d\d(?::?\d\d)?)?$/) || [];
        const seconds = Date.parse(`${main}${zone}`) / 1000;
        return `${String(seconds).padStart(12, '0')}.${fraction.padEnd(6, '0')}|${row.id}`;
    }

    /* confirmarea din browser: primul eveniment al aceluiași utilizator și deviz, până la salvarea următoare (max. 60 s) */
    function pairDevizEvents(saves, browser) {
        const key = (row) => `${row.user_id}|${dfNumber(row.entitate_id)}`;
        const time = (row) => Date.parse(row.created_at);
        const group = (rows) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) || []), row]), new Map());
        const pairs = new Map(), byKey = group([...browser].sort((a, b) => time(a) - time(b)));
        for (const [name, list_] of group(saves)) {
            list_.sort((a, b) => time(a) - time(b));
            const candidates = byKey.get(name) || [];
            list_.forEach((save, index) => {
                const end = Math.min(time(save) + 60000, list_[index + 1] ? time(list_[index + 1]) : Infinity);
                const match = candidates.find((event) => time(event) >= time(save) && time(event) < end);
                if (match) pairs.set(save.id, match);
            });
        }
        return pairs;
    }

    /* `facts` = Map(id -> {parts, isNew, readable}) din conținutul salvărilor */
    function classifyDeviz(saves, browser, facts) {
        const pairs = pairDevizEvents(saves, browser);
        const classes = new Map(browser.map((event) => [event.id, { kind: 'browser', module: 'Deviz Final', action: actionLabel(event.actiune) }]));
        for (const save of saves) {
            const fact = facts.get(save.id) || {}, pair = pairs.get(save.id);
            if (fact.readable === false || fact.parts) {
                const module = 'Evidență Facturi & Piese';
                classes.set(save.id, { kind: fact.parts ? 'piese' : 'necunoscut', module, action: fact.parts ? 'Piese Deviz Final' : 'Salvare Deviz Final', pairId: pair?.id });
                if (pair) Object.assign(classes.get(pair.id), { saveId: save.id });
                continue;
            }
            const action = actionLabel(pair ? pair.actiune : fact.isNew ? 'CREATE' : 'UPDATE');
            classes.set(save.id, { kind: 'deviz', module: 'Deviz Final', action, pairId: pair?.id });
            if (pair) Object.assign(classes.get(pair.id), { kind: 'dublura', saveId: save.id });
        }
        return classes;
    }

    function factsFromPayload(row) {
        const data = parsePayload(row);
        if (!data || !Array.isArray(data.before) || !Array.isArray(data.after)) return { readable: false };
        const { added, removed } = importedParts(data);
        return { parts: added.length + removed.length > 0, isNew: data.request?.df === null };
    }

    const logs = (client, columns, options) => client.from('audit_logs').select(columns, options);
    const ordered = (query) => query.order('created_at', { ascending: false }).order('id', { ascending: false });
    async function run(query) {
        const { data, error, count } = await query;
        if (error) throw error;
        return { data: data || [], count };
    }
    /* toate rândurile unei interogări, în pachete de 1000 */
    async function fetchAll(build, from = 0, to = Infinity) {
        const rows = [];
        for (let start = from; start < to; start += 1000) {
            const size = Math.min(1000, to - start);
            const { data } = await run(ordered(build()).range(start, start + size - 1));
            rows.push(...data);
            if (data.length < size) break;
        }
        return rows;
    }
    const chunks = (items) => Array.from({ length: Math.ceil(items.length / 100) }, (_, i) => items.slice(i * 100, i * 100 + 100));
    const devizRows = `actiune.eq.save_df,and(modul.eq."Deviz Final",actiune.in.(CREATE,UPDATE))`;

    /* `cache` păstrează faptele salvărilor: evenimentele nu se modifică după scriere */
    async function loadDevizClasses(client, cache) {
        const columns = 'id, created_at, user_id, entitate_id, actiune';
        const [saves, browser] = await Promise.all([
            fetchAll(() => logs(client, columns).eq('actiune', 'save_df')),
            fetchAll(() => logs(client, columns).eq('modul', 'Deviz Final').in('actiune', ['CREATE', 'UPDATE']))
        ]);
        /* conținutul se descarcă numai pentru salvările cu stări nevide; celelalte sigur nu schimbă piese */
        for (const ids of chunks(saves.map((row) => row.id).filter((id) => !cache.has(id)))) {
            const { data } = await run(logs(client, 'id, actiune, descriere').in('id', ids).not('descriere', 'like', EMPTY_PARTS));
            data.forEach((row) => cache.set(row.id, factsFromPayload(row)));
            ids.filter((id) => !cache.has(id)).forEach((id) => cache.set(id, { parts: false, isNew: null }));
        }
        /* fără confirmare din browser, tipul (creare/modificare) se citește din cererea salvată */
        const pairs = pairDevizEvents(saves, browser);
        for (const ids of chunks(saves.map((row) => row.id).filter((id) => !pairs.has(id) && cache.get(id).isNew === null))) {
            const { data } = await run(logs(client, 'id, actiune, descriere').in('id', ids));
            data.forEach((row) => cache.set(row.id, factsFromPayload(row)));
        }
        return classifyDeviz(saves, browser, cache);
    }

    /* o pagină din tot istoricul: evenimentele obișnuite paginate pe server, interclasate cu cele de Deviz Final */
    async function loadPage(client, { filters, profiles = [], constatareIds = [], page = 0, size = 50, anchor = null, cache = new Map() }) {
        if (!anchor) anchor = (await run(ordered(logs(client, 'created_at')).limit(1))).data[0]?.created_at || null;
        const upTo = (query) => (anchor ? query.lte('created_at', anchor) : query);
        const classes = await loadDevizClasses(client, cache);

        /* 1. evenimentele Deviz Final / salvări, filtrate după clasificarea afișată */
        let deviz = [];
        if (!filters.module || ['Deviz Final', 'Evidență Facturi & Piese'].includes(filters.module)) {
            const shared = { ...filters, module: '', action: '', technical: true };
            const base = await fetchAll(() => upTo(applyFilters(logs(client, 'id, created_at'), { ...shared, search: '' }, profiles).or(devizRows)));
            const term = plain(filters.search).slice(0, 80);
            const found = term ? new Set((await fetchAll(() => upTo(applyFilters(logs(client, 'id, created_at'), shared, profiles, constatareIds, true).or(devizRows)))).map((row) => row.id)) : null;
            const matches = (id) => {
                if (!found) return true;
                const item = classes.get(id);
                return found.has(id) || plain(item.module).includes(term) || plain(item.action).includes(term)
                    || (item.kind === 'deviz' && found.has(item.pairId));
            };
            deviz = base.filter((row) => {
                const item = classes.get(row.id);
                return item && (filters.technical || item.kind !== 'dublura')
                    && (!filters.module || item.module === filters.module)
                    && (!filters.action || item.action === filters.action)
                    && matches(row.id);
            }).map((row) => ({ id: row.id, key: sortKey(row) })).sort((a, b) => (a.key < b.key ? 1 : -1));
        }

        /* 2. restul evenimentelor, filtrate integral pe server */
        const others = (columns, options) => upTo(applyFilters(logs(client, columns, options), filters, profiles, constatareIds))
            .or('actiune.is.null,actiune.neq.save_df')
            .or('modul.is.null,modul.neq."Deviz Final",actiune.is.null,actiune.not.in.(CREATE,UPDATE)');
        const count = (await run(others('id', { count: 'exact', head: true }))).count || 0;

        /* 3. fereastra paginii în lista interclasată */
        const offset = page * size;
        const start = Math.max(0, offset - deviz.length);
        const window_ = (await fetchAll(() => others('id, created_at'), start, Math.min(count, offset + size))).map((row) => ({ id: row.id, key: sortKey(row) }));
        const newer = start && window_.length ? deviz.filter((item) => item.key > window_[0].key).length : 0;
        const merged = [...window_, ...deviz.slice(newer)].sort((a, b) => (a.key < b.key ? 1 : -1));
        const skip = offset - start - newer;
        const ids = start && !window_.length ? [] : merged.slice(skip, skip + size).map((item) => item.id);

        const full = new Map();
        for (const part of chunks(ids)) (await run(logs(client, '*').in('id', part))).data.forEach((row) => full.set(row.id, row));
        const rows = ids.map((id) => full.get(id)).filter(Boolean).map((row) => (classes.has(row.id) ? { ...row, view: classes.get(row.id) } : row));

        /* evenimentul din browser lângă o salvare cu piese primește numărul auto și totalurile salvării */
        const related = rows.filter((row) => row.view?.saveId || (row.view?.kind === 'deviz' && row.view.pairId))
            .map((row) => row.view.saveId || row.view.pairId);
        const extra = new Map();
        for (const part of chunks(related)) (await run(logs(client, '*').in('id', part))).data.forEach((row) => extra.set(row.id, row));
        rows.forEach((row) => {
            const other = row.view && extra.get(row.view.saveId || row.view.pairId);
            if (other) row.view = { ...row.view, related: other };
        });
        return { rows, total: count + deviz.length, anchor };
    }

    /* descrierea afișată, ținând cont de clasificarea Deviz Final */
    function describe(row, ctx = {}) {
        const view = row.view;
        if (view?.kind === 'dublura') return `${summarize(row, ctx)} · confirmare din browser a aceleiași salvări`;
        if (view?.kind === 'browser' && view.related) {
            const data = parsePayload(view.related), header = data?.request?.header || {};
            return join([summarize(row, ctx), text(header.nr_inmatriculare || header.auto), data ? devizTotals(data) : '']);
        }
        return summarize(row, ctx);
    }

    const api = { loadPage, describe, classifyDeviz, pairDevizEvents, TECHNICAL_ACTION, MODULES, ACTIONS, moduleLabel, actionLabel, actionTone, summarize, prettyPayload, searchPattern, platePattern,
        constatareIdsToResolve, constatareParts, epReferences, applyFilters };
    root.HubAuditView = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
