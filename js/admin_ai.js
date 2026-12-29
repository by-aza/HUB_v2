/* Admin → Setări AI. Accesul real este verificat în RPC-urile Supabase; interfața doar le apelează. */
(() => {
    const el = (id) => document.getElementById(`admin-ai-${id}`);
    const form = el('form');
    const priceForm = el('price-form');
    let overview = null; // ultimul răspuns 'ai_admin_overview'
    let busy = false;
    const PAGE_SIZE = { totals: 10, history: 20 }; // rânduri pe pagină
    const pages = { totals: 1, history: 1 };
    let scope = 'day'; // 'day' sau 'month'
    const section = document.getElementById('sectiune-ai');

    const errorText = (error) => ({
        '42501': 'Acces rezervat administratorilor HUB.',
        PT409: 'Setările s-au schimbat. Reîncarcă panoul pentru a vedea ultima versiune.',
        '23514': 'Verifică numele modelului, tarifele și lungimea instrucțiunilor.'
    })[error?.code] ?? 'Setările AI nu sunt disponibile momentan.';

    /* necunoscut (null) se afișează distinct de zero */
    const cost = (value) => value === null ? 'necunoscut' : `$${Number(value).toFixed(6)}`;
    const num = (value) => value === null ? 'necunoscut' : Number(value).toLocaleString('ro-RO');
    const emptyRow = {
        requests: 0, imported: 0, success: 0, errors: 0, pending: 0, unknown_usage: 0, unknown_cost: 0,
        input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cost_usd: 0
    };

    /* creează un element doar cu text, fără HTML din date */
    const node = (tag, className, text) => {
        const element = document.createElement(tag);
        element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    };

    /* card sumar: cost mare, apoi cereri și tokeni */
    const card = (title, row) => {
        const box = node('div', 'rounded-xl border border-violet-500/30 bg-violet-500/10 px-4 py-3');
        box.append(
            node('div', 'text-xs uppercase tracking-widest text-violet-300', title),
            node('div', 'mt-1 text-2xl font-extrabold text-slate-100', cost(row.cost_usd)),
            node('div', 'mt-1 text-xs text-slate-300', `${num(row.requests)} cereri · ${num(row.success)} reușite · ${num(row.errors)} erori · ${num(row.pending)} nefinalizate`),
            node('div', 'text-xs text-slate-400', `Intrare ${num(row.input_tokens)} · ieșire ${num(row.output_tokens)} · gândire ${num(row.thinking_tokens)}`)
        );
        if (row.imported) {
            box.append(node('div', 'text-xs text-sky-300', `Din care ${num(row.imported)} importate din Google AI Studio, fără status individual.`));
        }
        if (row.unknown_usage || row.unknown_cost) {
            box.append(node('div', 'text-xs text-amber-300', `Neincluse în totaluri: ${num(row.unknown_usage)} fără consum complet, ${num(row.unknown_cost)} fără cost.`));
        }
        return box;
    };

    /* paginare în browser peste datele deja primite din RPC */
    const renderPaged = (name, headers, rows, toCells) => {
        const count = Math.max(1, Math.ceil(rows.length / PAGE_SIZE[name]));
        pages[name] = Math.min(Math.max(pages[name], 1), count);
        const start = (pages[name] - 1) * PAGE_SIZE[name];
        renderTable(el(name), headers, rows.slice(start, start + PAGE_SIZE[name]).map(toCells));
        const [previous, label, next] = el(`${name}-pager`).children;
        previous.disabled = pages[name] === 1;
        next.disabled = pages[name] === count;
        label.textContent = `Pagina ${pages[name]} din ${count} · ${rows.length} rânduri`;
    };

    const renderTable = (table, headers, rows) => {
        const head = node('thead', 'sticky top-0 bg-slate-900 text-xs uppercase text-slate-400');
        const body = node('tbody', 'divide-y divide-slate-800/70');
        const line = (tag, values) => {
            const tr = node('tr', '');
            tr.append(...values.map((value, index) => node(tag, `px-3 py-2 ${index ? 'text-right' : 'text-left'}`, value)));
            return tr;
        };
        head.append(line('th', headers));
        body.append(...rows.map((row) => line('td', row)));
        if (!rows.length) body.append(line('td', ['Fără cereri înregistrate.']));
        table.replaceChildren(head, body);
    };

    const totalHeaders = ['Perioadă', 'Cereri', 'Importate', 'Erori', 'Intrare', 'Ieșire', 'Gândire', 'Cost USD', 'Cost necunoscut'];
    /* la perioadele doar importate, numărul de erori nu este cunoscut */
    const totalCells = (row) => [row.period, num(row.requests), num(row.imported),
        row.imported === row.requests ? 'necunoscut' : num(row.errors),
        num(row.input_tokens), num(row.output_tokens), num(row.thinking_tokens), cost(row.cost_usd), num(row.unknown_cost)];

    const featureLabels = { invoice_extraction: 'Citire facturi' };
    const statusLabels = { success: 'Reușită', error: 'Eroare', pending: 'Nefinalizată' };
    const when = (value) => new Date(value).toLocaleString('ro-RO', { timeZone: 'Europe/Bucharest' });

    /* ultimele 100 de cereri individuale, din toate mediile; importurile nu apar aici */
    const renderHistory = () => {
        renderPaged('history',
            ['Data și ora', 'Utilizator', 'Funcție', 'Model', 'Mediu', 'Status', 'Intrare', 'Ieșire', 'Gândire', 'Cost USD'],
            overview.history, (row) => [when(row.created_at), row.username,
                featureLabels[row.feature] ?? row.feature, row.model, row.environment,
                `${statusLabels[row.status] ?? row.status}${row.error_code ? ` · ${row.error_code}` : ''}`,
                num(row.input_tokens), num(row.output_tokens), num(row.thinking_tokens), cost(row.cost_usd)]);
    };

    /* Preview și Production se afișează separat, după mediul ales */
    const renderUsage = () => {
        if (!overview) return;
        const rows = overview.usage.filter((row) => row.environment === el('environment').value);
        const find = (scope, period) => rows.find((row) => row.scope === scope && (!period || row.period === period)) ?? emptyRow;
        el('summary').replaceChildren(
            card('Azi', find('day', overview.today)),
            card('Luna curentă', find('month', overview.today.slice(0, 7))),
            card('Total general', find('total'))
        );
        renderPaged('totals', totalHeaders, rows.filter((row) => row.scope === scope), totalCells);
        el('imported').replaceChildren(...overview.imported
            .filter((row) => row.environment === el('environment').value)
            .map((row) => node('li', 'break-words', `Importat din Google AI Studio · ${row.date} · ${row.provider} / ${row.model} · ${num(row.requests)} cereri · intrare ${num(row.input_tokens)} · ieșire ${num(row.output_tokens)} · cost estimat $${Number(row.cost_usd).toFixed(8)}`)));
        renderHistory();
    };

    const setControls = () => {
        el('fields').disabled = el('price-fields').disabled = busy || !overview;
        el('save').disabled = busy || !overview;
        el('reload').disabled = busy;
    };

    const fillForms = () => {
        const { settings, prices } = overview;
        el('enabled').checked = settings.enabled;
        el('provider').value = settings.provider;
        el('model').value = settings.model ?? '';
        el('instructions').value = settings.instructions;
        el('price-model').value = settings.model ?? 'gemini-3.1-flash-lite';
        el('prices').replaceChildren(...prices.map((price) =>
            node('li', 'break-all', `${price.model}: intrare $${price.input} · ieșire $${price.output}`)));
    };

    /* citește datele; formularele se rescriu numai la încărcare sau după salvare */
    async function load() {
        const { data, error } = await sb.rpc('ai_admin_overview');
        if (error) throw error;
        overview = data;
        renderUsage();
    }

    async function run(status, action, success) {
        if (!isAdminUser() || busy) return;
        busy = true;
        setControls();
        status.textContent = 'Se procesează…';
        try {
            await action();
            status.textContent = success;
        } catch (error) {
            if (error.code === 'PT409' || error.code === '42501') overview = null;
            status.textContent = errorText(error);
        } finally {
            busy = false;
            setControls();
        }
    }

    window.loadAdminAiSettings = () => run(el('load-status'), async () => { await load(); fillForms(); }, '');

    /* marchează butonul activ dintr-un grup de subtaburi sau comutator */
    const setActive = (buttons, active) => buttons.forEach((button) => {
        button.classList.toggle('active', button === active);
        button.setAttribute('aria-pressed', String(button === active));
    });

    section.querySelectorAll('[data-ai-tab]').forEach((button, _, buttons) => button.addEventListener('click', () => {
        setActive(buttons, button);
        section.querySelectorAll('[data-ai-panel]').forEach((panel) =>
            panel.classList.toggle('hidden', panel.dataset.aiPanel !== button.dataset.aiTab));
    }));

    section.querySelectorAll('[data-ai-scope]').forEach((button, _, buttons) => button.addEventListener('click', () => {
        setActive(buttons, button);
        scope = button.dataset.aiScope;
        pages.totals = 1;
        renderUsage();
    }));

    Object.keys(pages).forEach((name) => el(`${name}-pager`).addEventListener('click', (event) => {
        const step = Number(event.target.closest('[data-ai-step]')?.dataset.aiStep);
        if (!step || !overview) return;
        pages[name] += step;
        renderUsage();
    }));

    el('environment').addEventListener('change', () => { pages.totals = 1; renderUsage(); });
    el('reload').addEventListener('click', () => void window.loadAdminAiSettings());

    form.addEventListener('submit', (event) => {
        event.preventDefault();
        if (el('save').disabled) return;
        const args = {
            p_enabled: el('enabled').checked,
            p_provider: el('provider').value,
            p_model: el('model').value.trim(),
            p_instructions: el('instructions').value,
            p_revision: overview.settings.revision
        };
        void run(el('status'), async () => {
            const { error } = await sb.rpc('ai_admin_save_settings', args);
            if (error) throw error;
            await load();
            fillForms();
        }, 'Setările au fost salvate.');
    });

    priceForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const args = {
            p_model: el('price-model').value.trim(),
            p_input: el('price-input').valueAsNumber,
            p_output: el('price-output').valueAsNumber
        };
        void run(el('price-status'), async () => {
            const { error } = await sb.rpc('ai_admin_add_price', args);
            if (error) throw error;
            await load();
            el('prices').replaceChildren(...overview.prices.map((price) =>
                node('li', 'break-all', `${price.model}: intrare $${price.input} · ieșire $${price.output}`)));
        }, 'Tariful a fost salvat pentru cererile viitoare.');
    });
})();
