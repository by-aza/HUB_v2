/* =========================================================================
   HUB AUTO — Evidență Facturi & Piese · HUB
   Registre încărcate din HUB; salvări atomice prin RPC și acces conform profilului HUB.
   ========================================================================= */
(() => {
  "use strict";

  const LEGACY_VAT_RATE = 0.19;
  const DEFAULT_NEW_VAT_RATE = 21;
  /* Coeficientul DF este independent pentru fiecare poziție. */
  const defaultMarkup = () => API.defaults.coeficient_df;
  const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; };
  const INVOICE_STATUSES = ["În firmă", "Pregătită pentru contabilitate", "Trimisă în contabilitate"];

  /* -----------------------------------------------------------------------
     Datele HUB: furnizori → facturi → piese → atribuiri → retururi
     ----------------------------------------------------------------------- */
  const DATA = { suppliers: [], invoices: [], parts: [], returns: [], dfImports: [], dfAssociations: [], associationSupported: false, warehouseTransfers: [] };
  const API = window.HubEpApi;

  const svg = (paths, extra = "") =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${paths}</svg>`;

  const ICONS = {
    /* Lucide Warehouse (ISC), SVG local: https://lucide.dev/icons/warehouse.
       Copyright (c) Lucide Contributors. Permission to use, copy, modify,
       and/or distribute this software for any purpose with or without fee is
       hereby granted, provided that the above copyright notice and this
       permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS"
       AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE
       INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO
       EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR
       CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF
       USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR
       OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR
       PERFORMANCE OF THIS SOFTWARE. */
    warehouse: svg('<path d="M18 21V10a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1v11"/><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 1.132-1.803l7.95-3.974a2 2 0 0 1 1.837 0l7.948 3.974A2 2 0 0 1 22 8z"/><path d="M6 13h12M6 17h12"/>', 'class="lucide lucide-warehouse"'),
    cube: svg('<path d="M12 3 3.8 7.5v9L12 21l8.2-4.5v-9L12 3Z"/><path d="M3.8 7.5 12 12l8.2-4.5M12 12v9"/>'),
    tag: svg('<path d="M20 13 13 20 4 11V4h7l9 9Z"/><circle cx="7.5" cy="7.5" r="1.2"/>'),
    wallet: svg('<path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H19v14H6.5A2.5 2.5 0 0 1 4 16.5v-9Z"/><path d="M4 8h15M15.5 12.5h3"/>'),
    rotate: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>'),
    car: svg('<path d="m5 16-1-4 2.2-4.5A2 2 0 0 1 8 6h8a2 2 0 0 1 1.8 1.5L20 12l-1 4"/><path d="M4 16h16M7 19h.01M17 19h.01"/><circle cx="7.5" cy="16.5" r="1.5"/><circle cx="16.5" cy="16.5" r="1.5"/>'),
    alert: svg('<path d="m12 3 9 17H3L12 3Z"/><path d="M12 9v5M12 17h.01"/>'),
    file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'),
    edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/>'),
    box: svg('<path d="m4 7 8-4 8 4-8 4-8-4Z"/><path d="M4 7v10l8 4 8-4V7M12 11v10"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>'),
    info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>'),
    check: svg('<path d="m5 12 4 4L19 6"/>'),
    arrow: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
    trash: svg('<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v5M14 11v5"/>')
  };

  /* -----------------------------------------------------------------------
     Configurația registrelor și stările de business
     ----------------------------------------------------------------------- */
  const TAB_META = {
    parts: {
      title: "Piese",
      subtitle: "Toate pozițiile intrate din facturile de furnizori.",
      searchPlaceholder: "Caută piesă, cod, număr auto, factură sau furnizor…",
      detailTitle: "Detalii piesă",
      detailEyebrow: "Registru · Piese",
      emptyTitle: "Nicio piesă selectată",
      emptyText: "Alege o piesă din tabel pentru a vedea furnizorul, factura, atribuirea și istoricul.",
      footerHint: "Selectează un rând pentru detalii",
      statusAll: "Toate statusurile",
      countLabel: (n) => (n === 1 ? "poziție" : "poziții")
    },
    unassigned: {
      title: "De atribuit",
      subtitle: "Poziții cu bucăți încă nealocate, inclusiv atribuiri parțiale.",
      searchPlaceholder: "Caută piesă, cod, factură sau furnizor…",
      detailTitle: "Detalii piesă",
      detailEyebrow: "Registru · De atribuit",
      emptyTitle: "Nicio piesă selectată",
      emptyText: "Alege o piesă din lista de atribuit pentru a verifica factura și furnizorul.",
      footerHint: "Selectează poziții pentru a atribui cantitățile rămase",
      statusAll: "Toate statusurile",
      countLabel: (n) => (n === 1 ? "poziție" : "poziții")
    },
    invoices: {
      title: "Facturi",
      subtitle: "Documentele de achiziție și stadiul lor fizic.",
      searchPlaceholder: "Caută număr factură, furnizor sau status…",
      detailTitle: "Detalii factură",
      detailEyebrow: "Registru · Facturi",
      emptyTitle: "Nicio factură selectată",
      emptyText: "Alege o factură pentru a vedea furnizorul, valoarea și piesele aferente.",
      footerHint: "Selectează o factură pentru detalii",
      statusAll: "Toate documentele",
      countLabel: (n) => (n === 1 ? "factură" : "facturi")
    },
    suppliers: {
      title: "Furnizori",
      subtitle: "Partenerii de la care intră piesele și facturile.",
      searchPlaceholder: "Caută furnizor, CUI, oraș sau persoană de contact…",
      detailTitle: "Detalii furnizor",
      detailEyebrow: "Registru · Furnizori",
      emptyTitle: "Niciun furnizor selectat",
      emptyText: "Alege un furnizor pentru a vedea datele de contact și facturile asociate.",
      footerHint: "Selectează un furnizor pentru detalii",
      statusAll: "Toate statusurile",
      countLabel: (n) => (n === 1 ? "furnizor" : "furnizori")
    },
    returns: {
      title: "Retururi",
      subtitle: "Retururile înregistrate imediat către furnizori.",
      searchPlaceholder: "Caută retur, piesă, factură, furnizor sau motiv…",
      detailTitle: "Detalii retur",
      detailEyebrow: "Registru · Retururi",
      emptyTitle: "Niciun retur selectat",
      emptyText: "Alege un retur pentru a vedea motivul, cantitățile și istoricul înregistrării.",
      footerHint: "Selectează un retur pentru detalii",
      countLabel: (n) => (n === 1 ? "retur" : "retururi")
    }
  };

  const STATUS_TONES = {
    "Neatribuită": "warning",
    "Atribuită": "info",
    "Montată": "success",
    "Returnată": "muted",
    "În firmă": "info",
    "Pregătită pentru contabilitate": "warning",
    "Trimisă în contabilitate": "success"
  };

  const STATUS_ORDER = [
    "Neatribuită", "Atribuită", "Montată", "Returnată",
    "În firmă", "Pregătită pentru contabilitate", "Trimisă în contabilitate"
  ];

  const state = {
    tab: "parts",
    search: "",
    status: "all",
    supplier: "all",
    assignment: "all",
    selectedId: null,
    checkedPartIds: new Set(),
    lastFocused: null
  };

  const els = {};
  const invoiceUi = {
    lineSeq: 0,
    editingId: null,
    trigger: null,
    saving: false,
    toastTimer: 0,
    datePicker: null
  };

  /* Imaginea și cererea AI există doar cât este deschis formularul de factură nouă. */
  const invoiceAi = { file: null, request: null, initialDate: "", applied: false };
  const invoiceAiFileHint = "Trage sau lipește o imagine JPEG/PNG de maximum 3,75 MB.";

  const supplierUi = {
    editingId: null,
    trigger: null,
    saving: false,
    bankSeq: 0
  };

  const assignmentUi = {
    mode: "assign",
    modelPlate: null,
    modelAutoValue: "",
    modelManual: false,
    modelLookupVersion: 0,
    modelLookupPromise: null,
    allocationIndex: null,
    source: "part",
    partIds: [],
    trigger: null,
    saving: false
  };

  const returnUi = { partId: null, trigger: null, saving: false };
  /* Starea formularului de trimitere, fără recepție sau integrare de stoc. */
  const warehouseUi = { partId: null, invoiceId: null, sources: null, trigger: null, saving: false };
  const dfUi = { plate: "", contextPartId: null, rows: new Map(), selection: new Map(), trigger: null, saving: false };

  /* -----------------------------------------------------------------------
     Helperi de formatare, căutare și acces la date
     ----------------------------------------------------------------------- */
  const escapeHTML = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));

  const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;
  const toCents = (value) => Math.round((Number(value) + Number.EPSILON) * 100);

  const formatMoney = (value, decimals = 2) =>
    `${new Intl.NumberFormat("ro-RO", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(value)} lei`;

  const formatVatPercent = (rate) =>
    new Intl.NumberFormat("ro-RO", { maximumFractionDigits: 2 }).format(rate);

  const formatDate = (iso) => {
    if (!iso) return "—";
    const [year, month, day] = iso.split("-");
    return `${day}.${month}.${year}`;
  };

  /* Istoricul folosește numai timestamp-uri cu fus orar, afișate în ora locală a browserului. */
  const historyTimestamp = (value) => typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value) &&
    isValidISODate(value.slice(0, 10)) && Number.isFinite(Date.parse(value)) ? Date.parse(value) : null;
  const historyTime = (value) => historyTimestamp(value) === null ? '<time>Data necunoscută</time>'
    : `<time datetime="${escapeHTML(value)}">${escapeHTML(new Date(value).toLocaleString("ro-RO"))}</time>`;
  const historyAuthor = (name) => escapeHTML(name || "Autor necunoscut");

  const isValidISODate = (value) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T12:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };

  const parseRomanianDate = (value) => {
    const match = String(value ?? "").trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!match) return null;
    const iso = `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    return isValidISODate(iso) ? iso : null;
  };

  const normalizePlate = (value) => String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

  const isValidAssignmentPlate = (value) =>
    /^[A-Z0-9]{4,12}$/.test(value) && /[A-Z]/.test(value) && /\d/.test(value);

  const normalizeInvoiceNumber = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  const invoiceNumberKey = (value) => normalizeInvoiceNumber(value);

  const formatPartName = (value) => {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) return "";
    return trimmed.charAt(0).toLocaleUpperCase("ro-RO") + trimmed.slice(1);
  };

  const partVatPercent = (part) => {
    const stored = Number(part.vatRate);
    return Number.isFinite(stored) && stored >= 0 ? part.vatRate : LEGACY_VAT_RATE * 100;
  };
  const partVatRate = (part) => partVatPercent(part) / 100;
  /* Facturile istorice păstrează prețul brut; formularele noi folosesc netul.
     Coeficientul nu se rotunjește înainte de calculul totalului DF. */
  const partNetPrice = (part) => part.priceBasis === "net" ? part.price : part.price / (1 + partVatRate(part));
  const partMarkup = (part) => part.markup ?? defaultMarkup();
  const purchaseUnitGross = (part) => lineAmounts(partNetPrice(part), 1, partVatPercent(part), 1).gross;
  const dfUnitGross = (part) => lineAmounts(partNetPrice(part), 1, partVatPercent(part), partMarkup(part)).dfGross;
  /* Aritmetică zecimală pentru rotunjirea la cent: aceleași componente ca în VIEW-urile HUB. */
  const lineAmounts = (price, qty, vatRate, markup) => {
    const decimal = (value) => {
      const m = String(value).match(/^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
      if (!m || (!m[2] && !m[3])) throw new Error("Valoare numerică invalidă");
      const scale = (m[3] || "").length - Number(m[4] || 0);
      let n = BigInt((m[1] === "-" ? "-" : "") + ((m[2] || "0") + (m[3] || "")));
      if (scale < 0) n *= 10n ** BigInt(-scale);
      return { n, d: 10n ** BigInt(Math.max(0, scale)) };
    };
    const mul = (a, b) => ({ n: a.n * b.n, d: a.d * b.d });
    const cents = (x) => {
      const sign = x.n < 0n ? -1n : 1n, abs = x.n * sign * 100n;
      return sign * (abs / x.d + (abs % x.d * 2n >= x.d ? 1n : 0n));
    };
    const amount = (n) => {
      const sign = n < 0n ? "-" : "", digits = (n < 0n ? -n : n).toString().padStart(3, "0");
      return Number(sign + digits.slice(0, -2) + "." + digits.slice(-2));
    };
    try {
      const raw = mul(decimal(price), decimal(qty));
      const rate = mul(decimal(vatRate), { n: 1n, d: 100n }), df = mul(raw, decimal(markup));
      const net = cents(raw), vat = cents(mul(raw, rate)), dfNet = cents(df), dfVat = cents(mul(df, rate));
      return { net: amount(net), vat: amount(vat), gross: amount(net + vat), dfNet: amount(dfNet), dfGross: amount(dfNet + dfVat) };
    } catch (_) { return { net: NaN, vat: NaN, gross: NaN, dfNet: NaN, dfGross: NaN }; }
  };
  const partAmounts = (part) => lineAmounts(partNetPrice(part), part.qty, partVatPercent(part), partMarkup(part));
  const lineGrossCents = (part) => toCents(partAmounts(part).gross);
  const vatLabelForRates = (rates) =>
    rates.length === 1 ? `TVA achiziție (${formatVatPercent(rates[0])}%)` : "TVA achiziție (cote mixte)";

  const nextEntityId = (prefix, records, pad = 0) => {
    const used = new Set(records.map((record) => record.id));
    let index = 1;
    let candidate = "";
    do {
      candidate = `${prefix}${String(index).padStart(pad, "0")}`;
      index += 1;
    } while (used.has(candidate));
    return candidate;
  };

  const normalize = (value) => String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

  const matchesQuery = (fields, query) => {
    const cleanQuery = normalize(query).trim();
    if (!cleanQuery) return true;
    const haystack = normalize(fields.filter(Boolean).join(" "));
    if (haystack.includes(cleanQuery)) return true;
    const compact = (text) => text.replace(/[\s\-./]/g, "");
    return compact(haystack).includes(compact(cleanQuery));
  };

  const daysSince = (iso) => {
    const start = Date.parse(`${iso}T12:00:00Z`);
    const end = Date.parse(`${todayLocal()}T12:00:00Z`);
    return Math.max(0, Math.round((end - start) / 86400000));
  };

  const supplierById = (id) => DATA.suppliers.find((supplier) => supplier.id === id) || null;

  const supplierBankAccounts = (supplier) => {
    if (Array.isArray(supplier?.bankAccounts)) {
      return supplier.bankAccounts
        .map((account) => ({
          iban: String(account?.iban ?? "").trim(),
          bank: String(account?.bank ?? "").trim()
        }))
        .filter((account) => account.iban || account.bank);
    }
    const iban = String(supplier?.iban ?? "").trim();
    return iban ? [{ iban, bank: "" }] : [];
  };

  const normalizeSupplierCui = (value) => String(value ?? "").replace(/\s+/g, "").toUpperCase();
  const normalizeSupplierRegCom = (value) => String(value ?? "").trim().toUpperCase();
  const normalizeSupplierIban = (value) => String(value ?? "").replace(/\s+/g, "").toUpperCase();

  const SUPPLIER_FIELD_NORMALIZERS = {
    cui: normalizeSupplierCui,
    regcom: normalizeSupplierRegCom,
    iban: normalizeSupplierIban
  };

  const normalizeSupplierField = (input, preserveCaret = true) => {
    const normalizer = SUPPLIER_FIELD_NORMALIZERS[input?.dataset?.normalize];
    if (!normalizer) return false;

    const previous = input.value;
    const next = normalizer(previous);
    if (next === previous) return false;

    const start = input.selectionStart;
    input.value = next;

    if (preserveCaret && document.activeElement === input && start !== null) {
      const caret = Math.min(normalizer(previous.slice(0, start)).length, next.length);
      input.setSelectionRange(caret, caret);
    }
    return true;
  };

  const supplierCuiKey = (value) => normalizeSupplierCui(value);
  const isValidSupplierEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

  const invoiceById = (id) => DATA.invoices.find((invoice) => invoice.id === id) || null;
  const partById = (id) => DATA.parts.find((part) => part.id === id) || null;
  const returnsForPart = (partId) => DATA.returns.filter((item) => item.partId === partId);
  const partsForInvoice = (invoiceId) => DATA.parts.filter((part) => part.invoiceId === invoiceId);

  // Compatibilitate cu liniile DEMO vechi, care aveau o singură mașină.
  const allocationsForPart = (part) => Array.isArray(part.allocations)
    ? part.allocations
    : part.plate ? [{ plate: normalizePlate(part.plate), model: part.model || null, qty: part.qty }] : [];
  const allocatedQty = (part) => allocationsForPart(part).reduce((sum, allocation) => sum + allocation.qty, 0);
  // Alocările se adaugă sau se corectează pe loc; nu se șterg/reordonează.
  // Cheia compusă identifică stabil sursa atât în registru, cât și în import.
  const allocationId = (part, index) => allocationsForPart(part)[index]?.id;
  /* Asocierile fără import rămân distincte, dar rezervă aceeași sursă cantitativă. */
  const associationsForPart = (partId) => DATA.dfAssociations.filter(entry => entry.partId === partId);
  const associatedQty = (part) => associationsForPart(part.id).reduce((sum, entry) => sum + entry.qty, 0);
  const allocationAssociatedQty = (part, index) => associationsForPart(part.id)
    .filter(entry => entry.allocationId === allocationId(part, index)).reduce((sum, entry) => sum + entry.qty, 0);
  const importsForPart = (partId) => DATA.dfImports.filter((entry) => entry.partId === partId);
  /* Magazia rezervă sursa originală; anulările rămân în istoric, fără rezervare activă. */
  const warehouseForPart = (partId) => DATA.warehouseTransfers.filter((entry) => entry.partId === partId);
  const warehouseQty = (part, source = null) => warehouseForPart(part.id)
    .filter((entry) => !entry.cancelledAt)
    .filter((entry) => !source || (entry.source.type === source.type
      && (source.type !== "allocation" || entry.source.allocationIndex === source.allocationIndex)))
    .reduce((sum, entry) => sum + entry.qty, 0);
  const allocationWarehouseQty = (part, index) => warehouseQty(part, { type: "allocation", allocationIndex: index });
  const allocationImportedQty = (part, index) => importsForPart(part.id)
    .filter((entry) => entry.allocationId === allocationId(part, index)).reduce((sum, entry) => sum + entry.qty, 0);
  const demoImportedQty = (part) => importsForPart(part.id).reduce((sum, entry) => sum + entry.qty, 0);
  const dfEligibleQty = (part, index) => part.df ? 0
    : (allocationsForPart(part)[index]?.qty || 0) - allocationReturnQty(part, index) - allocationImportedQty(part, index) - allocationAssociatedQty(part, index) - allocationWarehouseQty(part, index);
  const partDfEligibleQty = (part) => allocationsForPart(part).reduce((sum, allocation, index) => sum + dfEligibleQty(part, index), 0);
  // Alocările păstrează asocierea istorică. Retururile consumă disponibilul
  // sursei lor imediat la înregistrare, fără dublă scădere.
  const returnSource = (item) => item.source || { type: "unallocated" };
  const returnCommittedQty = (part, source = null) => returnsForPart(part.id)
    .filter((item) => !source || (returnSource(item).type === source.type
      && (source.type !== "allocation" || returnSource(item).allocationIndex === source.allocationIndex)))
    .reduce((sum, item) => sum + item.qty, 0);
  /* Fiecare înregistrare este un retur efectiv, fără rezervări sau stadii intermediare. */
  const returnedQty = (part) => returnCommittedQty(part);
  const allocationReturnQty = (part, index) => returnCommittedQty(part, { type: "allocation", allocationIndex: index });
  const availableAllocatedQty = (part) => allocatedQty(part) - allocationsForPart(part).reduce((sum, allocation, index) => sum + allocationReturnQty(part, index) + allocationWarehouseQty(part, index), 0);
  const remainingQty = (part) => part.qty - allocatedQty(part) - returnCommittedQty(part, { type: "unallocated" }) - warehouseQty(part, { type: "unallocated" });
  const returnCapacity = (part, source) => source.type === "unallocated" ? remainingQty(part)
    : source.type === "allocation" && Number.isInteger(source.allocationIndex)
      ? (allocationsForPart(part)[source.allocationIndex]?.qty || 0) - allocationReturnQty(part, source.allocationIndex) - allocationImportedQty(part, source.allocationIndex) - allocationAssociatedQty(part, source.allocationIndex) - allocationWarehouseQty(part, source.allocationIndex) : 0;
  const returnableQty = (part) => remainingQty(part) + availableAllocatedQty(part) - demoImportedQty(part) - associatedQty(part);
  const allocationCapacity = (part, mode, index) => remainingQty(part)
    + (mode === "reassign" ? allocationsForPart(part)[index]?.qty || 0 : 0);

  /* Eligibilitatea magaziei exclude DF istoric, montaj, retur și orice rezervare anterioară. */
  const warehouseCapacity = (part, source) => !part || part.df || part.status === "Montată" || !source ? 0 : Math.max(0, returnCapacity(part, source));
  const warehouseSources = (part) => [
    { value: "unallocated", source: { type: "unallocated" } },
    ...allocationsForPart(part).map((allocation, index) => ({ value: `allocation:${index}`, source: { type: "allocation", allocationIndex: index } }))
  ];
  const warehouseEligibleQty = (part) => !part ? 0 : warehouseSources(part).reduce((sum, entry) => sum + warehouseCapacity(part, entry.source), 0);
  /* Exclusiv prezentare: destinații disjuncte, fără schimbarea disponibilului de business.
     Atribuite exclude DF, retur și magazie; DF istoric folosește asocierea păstrată. */
  const partQuantityDisplay = (part) => ({
    assigned: part.df ? 0 : availableAllocatedQty(part) - demoImportedQty(part) - associatedQty(part),
    associated: associatedQty(part),
    unassigned: remainingQty(part),
    warehouse: warehouseQty(part),
    returned: returnedQty(part),
    imported: part.df ? availableAllocatedQty(part) : demoImportedQty(part)
  });
  const quantityDisplayLabels = {
    assigned: "Atribuite", warehouse: "Spre magazie", unassigned: "De atribuit",
    returned: "Returnate", imported: "Importate în DF", associated: "Asociate cu DF"
  };
  const quantityDisplayEntries = (quantities) => Object.entries(quantityDisplayLabels)
    .filter(([key]) => quantities[key] > 0).map(([key, label]) => ({ key, label, qty: quantities[key] }));
  const quantityDisplayText = (quantities) => quantityDisplayEntries(quantities)
    .map(({ label, qty }) => `${label}: ${qty} buc.`).join(" · ");
  const allocationSummary = (part) => quantityDisplayText(partQuantityDisplay(part));
  /* Totalul de factură agregă doar prezentarea, nu recalculă prețuri sau eligibilitate. */
  const invoiceQuantityDisplay = (parts) => parts.reduce((totals, part) => {
    Object.entries(partQuantityDisplay(part)).forEach(([key, qty]) => { totals[key] = (totals[key] || 0) + qty; });
    return totals;
  }, {});
  const quantityDetailRows = (quantities) => quantityDisplayEntries(quantities)
    .map(({ key, label, qty }) => detailRow(label, `${qty} buc.`, key === "warehouse" ? "ep-warehouse-text" : "")).join("");
  /* Facturi: vocabularul și ordinea pieselor rămân distincte de statusul hârtiei. */
  const invoicePartsRows = (quantities) => [
    ["assigned", "Atribuite la mașini"], ["imported", "Importate în DF"], ["associated", "Asociate cu DF"],
    ["warehouse", "Spre magazie"],
    ["returned", "Returnate"], ["unassigned", "De atribuit"]
  ].filter(([key]) => quantities[key] > 0)
    .map(([key, label]) => detailRow(label, `${quantities[key]} buc.`, key === "warehouse" ? "ep-warehouse-text" : "")).join("");
  /* Informare fără scriere: alocarea nu confirmă DF-ul, iar fotocopiile nu sunt urmărite în acest modul. */
  const invoiceDocumentNotice = (invoice, quantities) => INVOICE_STATUSES.slice(1).includes(invoice.status)
    && ["assigned", "unassigned", "warehouse"].some((key) => quantities[key] > 0)
    ? "Există cantități încă de urmărit. Verifică DF-urile și fotocopiile înainte de predare; statusul ales manual nu a fost modificat."
    : "";
  const allocationDisplayText = (part, index) => {
    const allocation = allocationsForPart(part)[index];
    const records = returnsForPart(part.id).filter((entry) => returnSource(entry).type === "allocation" && returnSource(entry).allocationIndex === index);
    const quantities = {
      assigned: part.df ? 0 : dfEligibleQty(part, index),
      associated: allocationAssociatedQty(part, index),
      warehouse: allocationWarehouseQty(part, index),
      returned: records.reduce((sum, entry) => sum + entry.qty, 0),
      imported: part.df ? allocation.qty - allocationReturnQty(part, index) - allocationWarehouseQty(part, index) : allocationImportedQty(part, index)
    };
    return [allocation.model, quantityDisplayText(quantities)].filter(Boolean).join(" · ");
  };
  const returnSourceLabel = (item) => {
    const source = returnSource(item);
    return source.type === "allocation" ? `${Number.isInteger(source.allocationIndex) ? `Alocare ${source.allocationIndex + 1}` : "Alocare arhivată"} · ${source.plate || "Mașină nespecificată"}${source.model ? ` · ${source.model}` : ""}` : "Cantitate nealocată";
  };


  // Repere exclusiv de prezentare pentru notele fictive inițiale. Textul notei
  // și istoricul rămân intacte; notele noi/editate nu sunt reclasificate.
  const recordedNoteState = (part) => JSON.stringify({
    allocations: allocationsForPart(part).map((allocation) => [normalizePlate(allocation.plate), allocation.qty, allocation.model || null]),
    returns: returnsForPart(part.id).map((item) => [item.id, item.qty]),
    imports: importsForPart(part.id).map((entry) => [entry.reference, entry.qty]),
    warehouse: warehouseForPart(part.id).map((entry) => [entry.id, entry.qty, entry.cancelledAt])
  });
  const demoPartNoteSnapshots = new Map(DATA.parts.map((part) => [part.id, { note: part.note, state: recordedNoteState(part) }]));
  const invoiceNoteState = (invoice) => JSON.stringify(partsForInvoice(invoice.id).map((part) => [part.id, recordedNoteState(part)]));
  const demoInvoiceNoteSnapshots = new Map(DATA.invoices.map((invoice) => [invoice.id, { note: invoice.note, state: invoiceNoteState(invoice) }]));
  const renderRecordedNote = (note, snapshot, currentState) => {
    if (!note) return "";
    const content = `<p class="ep-detail-note ep-preserved-note">${escapeHTML(note)}</p>`;
    return snapshot?.note === note && snapshot.state !== currentState
      ? `<details class="ep-note-history"><summary>Observație de la înregistrare · istoric</summary>${content}</details>`
      : content;
  };

  const byDateDesc = (a, b) => b.date.localeCompare(a.date);

  /* Achiziția și DF-ul se însumează separat, fără rotunjirea prețului unitar DF. */
  const invoiceTotals = (invoiceId) => {
    const parts = partsForInvoice(invoiceId);
    const amounts = parts.map(partAmounts);
    const sum = (key) => amounts.reduce((total, line) => total + line[key], 0);
    const rates = [...new Set(parts.map(partVatPercent))].sort((a, b) => a - b);
    return {
      count: parts.length,
      assigned: parts.filter((part) => availableAllocatedQty(part) === part.qty).length,
      partial: parts.filter((part) => availableAllocatedQty(part) > 0 && availableAllocatedQty(part) < part.qty).length,
      units: parts.reduce((sum, part) => sum + part.qty, 0),
      allocatedUnits: parts.reduce((sum, part) => sum + availableAllocatedQty(part), 0),
      remainingUnits: parts.reduce((sum, part) => sum + remainingQty(part), 0),
      remainingPositions: parts.filter((part) => remainingQty(part) > 0).length,
      returnedUnits: parts.reduce((sum, part) => sum + returnedQty(part), 0),
      warehouseUnits: parts.reduce((sum, part) => sum + warehouseQty(part), 0),
      demoImportedUnits: parts.reduce((sum, part) => sum + demoImportedQty(part), 0),
      dfEligibleUnits: parts.reduce((sum, part) => sum + partDfEligibleQty(part), 0),
      legacyDfPositions: parts.filter((part) => Boolean(part.df)).length,
      subtotal: sum("net"),
      vat: sum("vat"),
      total: sum("gross"),
      dfSubtotal: sum("dfNet"),
      dfTotal: sum("dfGross"),
      rates
    };
  };

  const supplierTotals = (supplierId) => {
    const invoices = DATA.invoices.filter((invoice) => invoice.supplierId === supplierId);
    const parts = DATA.parts.filter((part) => invoices.some((invoice) => invoice.id === part.invoiceId));
    const totals = invoices.map((invoice) => invoiceTotals(invoice.id));
    const subtotal = totals.reduce((sum, item) => sum + item.subtotal, 0);
    const total = totals.reduce((sum, item) => sum + item.total, 0);
    return { invoices: invoices.length, parts: parts.length, subtotal: round2(subtotal), total: round2(total) };
  };

  /* Blocaje explicite pentru eliminare; verificarea finală rămâne atomică în RPC. */
  const lineDeletionReasons = (part) => {
    const reasons = [];
    if (part.df) reasons.push(`istoric financiar protejat (${part.df})`);
    if (importsForPart(part.id).length) reasons.push("piese consumate într-un DF salvat");
    if (associatedQty(part) > 0) reasons.push("asocieri DF fără import");
    if (returnsForPart(part.id).length) reasons.push("retur înregistrat");
    if (warehouseQty(part) > 0) reasons.push("trimitere activă în magazie");
    if (allocatedQty(part) > 0) reasons.push("atribuire auto activă");
    return reasons;
  };

  const getCounts = () => ({
    parts: DATA.parts.length,
    unassigned: DATA.parts.filter((part) => remainingQty(part) > 0).length,
    invoices: DATA.invoices.length,
    suppliers: DATA.suppliers.length,
    returns: DATA.returns.length
  });

  const statusBadge = (status) => {
    const tone = STATUS_TONES[status] || "muted";
    return `<span class="ep-badge ep-badge--${tone}">${escapeHTML(status)}</span>`;
  };

  const detailRow = (label, valueHTML, valueClass = "") =>
    `<div class="ep-detail-row"><span>${escapeHTML(label)}</span><strong class="${valueClass}">${valueHTML}</strong></div>`;

  /* Returul integral schimbă doar statusul afișat, fără alterarea alocărilor istorice. */
  const partRegistryStatus = (part) => returnedQty(part) === part.qty ? "Returnată"
    : part.status === "Returnată" ? (allocatedQty(part) > 0 ? "Atribuită" : "Neatribuită") : part.status;
  /* Status cantitativ: violet doar pentru magazie, cu defalcare când linia este mixtă. */
  const partStatusMarkup = (part) => !warehouseQty(part) ? statusBadge(partRegistryStatus(part))
    : `<span class="ep-badge ep-warehouse-badge">${warehouseQty(part) < part.qty ? "Cantități mixte" : "Trimis în magazie"}</span>`;

  /* Acțiunile trimiterilor sunt sus în dosar; fiecare buton indică exact înregistrarea sa. */
  const warehouseCancelActions = (records) => records.filter(entry => !entry.cancelledAt).map(entry =>
    `<button type="button" class="ep-button ep-button-ghost" data-action="cancel-warehouse" data-id="${escapeHTML(entry.id)}"${partById(entry.partId)?.df ? " disabled" : ""}>Anulează trimiterea${records.length > 1 ? `<small>${escapeHTML(entry.reference)} · ${entry.qty} buc.</small>` : ""}</button>`).join("");

  /* Istoricul expedierilor afișează sursa și data reale ale acțiunii din HUB. */
  const warehouseHistory = (records) => records.length ? `<section class="ep-detail-section ep-warehouse-history">
    <h4>Trimis în magazie · ${records.filter(entry => !entry.cancelledAt).reduce((sum, entry) => sum + entry.qty, 0)} buc. active</h4>
    <div class="ep-detail-card">${records.map((entry) => `<div class="ep-warehouse-record">
      <strong>${escapeHTML(entry.reference)} · ${entry.qty} buc.</strong>
      <small>${escapeHTML(partById(entry.partId)?.name || "")} · ${escapeHTML(returnSourceLabel(entry))}</small>
      ${historyTime(entry.createdAt)}
      <small>${historyAuthor(entry.createdByName)}</small>
      ${entry.notes ? `<p>${escapeHTML(entry.notes)}</p>` : ""}
      ${entry.cancelledAt ? `<small>Anulată la ${historyTime(entry.cancelledAt)} · ${entry.qty} buc. eliberate în De atribuit</small><small>${historyAuthor(entry.cancelledByName)}</small>` : ""}
    </div>`).join("")}</div></section>` : "";

  const partHaystack = (part) => {
    const invoice = invoiceById(part.invoiceId);
    const supplier = invoice ? supplierById(invoice.supplierId) : null;
    return [
      part.name, part.code, part.qty, part.price, partRegistryStatus(part),
      ...allocationsForPart(part).flatMap((allocation) => [allocation.plate, allocation.model]),
      ...returnsForPart(part.id).flatMap((item) => [item.code, item.reference, item.reason, returnSourceLabel(item)]),
      ...importsForPart(part.id).flatMap((entry) => [entry.reference, entry.plate, entry.allocationId]),
      ...associationsForPart(part.id).flatMap(entry => ["Asociat", entry.reference, entry.plate]),
      ...warehouseForPart(part.id).flatMap((entry) => ["Trimis în magazie", entry.reference, entry.notes, returnSourceLabel(entry)]),
      part.df, part.location, part.note, invoice?.number, invoice?.date && formatDate(invoice.date),
      supplier?.name
    ];
  };

  const invoiceHaystack = (invoice) => {
    const supplier = supplierById(invoice.supplierId);
    return [invoice.number, invoice.date && formatDate(invoice.date), invoice.status, invoice.note, supplier?.name,
      ...DATA.dfImports.filter((entry) => entry.invoiceId === invoice.id).flatMap((entry) => [entry.reference, entry.plate]),
      ...DATA.dfAssociations.filter(entry => entry.invoiceId === invoice.id).flatMap(entry => ["Asociat", entry.reference, entry.plate]),
      ...DATA.warehouseTransfers.filter((entry) => entry.invoiceId === invoice.id).flatMap((entry) => ["Trimis în magazie", entry.reference, entry.notes, returnSourceLabel(entry)])];
  };

  const supplierHaystack = (supplier) => {
    const accounts = supplierBankAccounts(supplier);
    return [
      supplier.name, supplier.cui, supplier.regCom, supplier.city, supplier.address,
      supplier.phone, supplier.email, supplier.contact, supplier.iban, supplier.notes,
      ...accounts.flatMap((account) => [account.iban, account.bank])
    ];
  };

  const returnHaystack = (item) => {
    const part = partById(item.partId);
    const invoice = part ? invoiceById(part.invoiceId) : null;
    const supplier = invoice ? supplierById(invoice.supplierId) : null;
    return [
      item.code, item.reference, item.reason, item.note, item.qty, returnSourceLabel(item), part?.name, part?.code,
      invoice?.number, supplier?.name
    ];
  };

  /* -----------------------------------------------------------------------
     Selectarea rândurilor, filtrele și tabelul activ
     ----------------------------------------------------------------------- */
  const partSort = (a, b) => {
    const invoiceA = invoiceById(a.invoiceId);
    const invoiceB = invoiceById(b.invoiceId);
    return invoiceB.date.localeCompare(invoiceA.date) || a.name.localeCompare(b.name, "ro");
  };

  const getBaseRows = () => {
    switch (state.tab) {
      case "unassigned":
        return DATA.parts.filter((part) => remainingQty(part) > 0).sort(partSort);
      case "invoices":
        return [...DATA.invoices].sort(byDateDesc);
      case "suppliers":
        return [...DATA.suppliers].sort((a, b) => a.name.localeCompare(b.name, "ro"));
      case "returns":
        return [...DATA.returns].sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
      case "parts":
      default:
        return [...DATA.parts].sort(partSort);
    }
  };

  const getVisibleRows = () => {
    const rows = getBaseRows();

    if (state.tab === "parts" || state.tab === "unassigned") {
      return rows.filter((part) => {
        const invoice = invoiceById(part.invoiceId);
        if (state.supplier !== "all" && invoice?.supplierId !== state.supplier) return false;
        if (state.tab === "parts") {
          if (state.status !== "all" && partRegistryStatus(part) !== state.status) return false;
          if (state.assignment === "assigned" && availableAllocatedQty(part) !== part.qty) return false;
          if (state.assignment === "unassigned" && remainingQty(part) === 0) return false;
        }
        return matchesQuery(partHaystack(part), state.search);
      });
    }

    if (state.tab === "invoices") {
      return rows.filter((invoice) => {
        if (state.supplier !== "all" && invoice.supplierId !== state.supplier) return false;
        if (state.status !== "all" && invoice.status !== state.status) return false;
        return matchesQuery(invoiceHaystack(invoice), state.search);
      });
    }

    if (state.tab === "suppliers") {
      return rows.filter((supplier) => matchesQuery(supplierHaystack(supplier), state.search));
    }

    return rows.filter((item) => {
      const part = partById(item.partId);
      const invoice = part ? invoiceById(part.invoiceId) : null;
      if (state.supplier !== "all" && invoice?.supplierId !== state.supplier) return false;
      return matchesQuery(returnHaystack(item), state.search);
    });
  };

  const TABLE_COLUMNS = {
    parts: ["", "Piesă / cod", "Factură", "Furnizor", "Mașină atribuită", "Preț achiziție", "Status", "Deviz"],
    invoices: ["", "Factură", "Furnizor", "Poziții / bucăți", "Situația pieselor", "Valoare factură", "Document fizic"],
    suppliers: ["", "Furnizor", "CUI", "Contact", "Facturi", "Poziții", "Valoare"],
    returns: ["", "Retur", "Piesă", "Factură", "Furnizor", "Cant.", "Motiv / observații"]
  };

  const selectButton = (id, label) =>
    `<button type="button" class="ep-row-select" tabindex="-1" data-select-id="${escapeHTML(id)}" aria-label="${escapeHTML(label)}" title="Selectează rândul">${ICONS.check}</button>`;

  /* Selecția globală sare peste rândurile cu DF; resturile pot fi selectate individual. */
  const partEligibleForSelectAll = (part) => !part.df && !importsForPart(part.id).length
    && !associationsForPart(part.id).length && partDfEligibleQty(part) > 0;

  const bulkCheckbox = (part) => {
    const invoice = invoiceById(part.invoiceId);
    const checked = state.checkedPartIds.has(part.id);
    const eligible = state.tab === "parts" ? partDfEligibleQty(part) : remainingQty(part);
    return `<input type="checkbox" class="ep-row-check" data-bulk-part="${escapeHTML(part.id)}"
      aria-label="Selectează ${escapeHTML(part.name)} din factura ${escapeHTML(invoice?.number || "—")}: ${eligible} buc. disponibile"${checked ? " checked" : ""}${part.df || eligible <= 0 ? ' disabled title="Atribuire blocată de referința DF"' : ""}>`;
  };

  const assignmentBlockReason = (part, mode, source, allocationIndex = null) => {
    if (!part) return "Poziția selectată nu mai există în registrul HUB.";
    if (part.df) return `Asocierea este blocată de referința ${part.df}. Referințele DF nu pot fi modificate sau șterse în această etapă.`;
    if (mode === "reassign") {
      if (!Number.isInteger(allocationIndex) || !allocationsForPart(part)[allocationIndex]) return "Selectează alocarea pe care dorești să o corectezi.";
      if (allocationReturnQty(part, allocationIndex) > 0) return "Alocarea are cantități returnate. Asocierea se păstrează pentru trasabilitatea retururilor și nu poate fi corectată.";
      if (allocationAssociatedQty(part, allocationIndex) > 0) return "Alocarea are cantități asociate unui DF. Sursa se păstrează pentru trasabilitate.";
      if (allocationImportedQty(part, allocationIndex) > 0) return "Alocarea are importuri DF. Asocierea și cantitatea sunt protejate pentru trasabilitatea importurilor.";
      if (allocationWarehouseQty(part, allocationIndex) > 0) return "Alocarea are cantități trimise în magazie. Asocierea și cantitatea sunt protejate pentru trasabilitatea transferurilor.";
      return "";
    }
    if (remainingQty(part) <= 0) return `Piesa ${part.name} nu mai are bucăți disponibile pentru atribuire.`;
    return "";
  };

  const plateCell = (part) => {
    const allocations = allocationsForPart(part);
    /* În tabel păstrăm numerele auto; cantitățile apar o singură dată, pe linie. */
    return `<span class="ep-allocation-list">${allocations.map((allocation) =>
      `<span class="ep-plate-cell"><span class="ep-plate">${escapeHTML(allocation.plate)}</span></span>`
    ).join("")}<small class="ep-allocation-summary">${allocationSummary(part)}</small></span>`;
  };

  const priceCell = (part) => {
    const total = lineGrossCents(part) / 100;
    const detail = part.qty > 1
      ? `${part.qty} × ${formatMoney(purchaseUnitGross(part))} cu TVA`
      : "cu TVA";
    return `<span class="ep-money">${formatMoney(total)}<small>${detail}</small></span>`;
  };

  /* Referința reală DF este vizibilă contextual; deschiderea păstrează permisiunea DF. */
  const dfReferences = (records) => [...new Set(records.map(entry => entry.reference))].map(reference => {
    const entry = records.find(r => r.reference === reference), canOpen = Number(API.profile?.rol_id) === 1 || API.profile?.permissions?.deviz_final === true;
    return canOpen && entry.dfId
      ? `<a class="ep-df-link" href="../devize/deviz_final.html?id=${encodeURIComponent(entry.dfId)}">${escapeHTML(reference)}</a>`
      : `<span class="ep-df">${escapeHTML(reference)}</span>`;
  }).join("");

  /* Eticheta și cantitatea diferențiază asocierea de importul financiar. */
  const associationReferences = (records) => records.map(entry => `<span class="ep-df-association">Asociat ${dfReferences([entry])} · ${entry.qty} buc.</span>`).join("");
  /* Tabelul afișează numai referințele DF; detaliile păstrează tipul și cantitatea. */
  const dfReferenceCell = (part) => `<span class="ep-allocation-list">${part.df ? `<span class="ep-df">${escapeHTML(part.df)} · istoric</span>` : ""}
    ${dfReferences([...importsForPart(part.id), ...associationsForPart(part.id)])}${!part.df && !importsForPart(part.id).length && !associatedQty(part) ? '<span class="ep-muted">—</span>' : ""}</span>`;

  /* Numele păstrează selectorul de deschidere; checkbox-ul controlează numai lotul. */
  const renderPartRow = (part) => {
    const invoice = invoiceById(part.invoiceId);
    const supplier = supplierById(invoice.supplierId);
    const selected = state.selectedId === part.id;
    const checked = state.checkedPartIds.has(part.id);
    const rowClasses = [selected ? "is-selected" : "", checked ? "is-checked" : ""].filter(Boolean).join(" ");
    const firstCell = bulkCheckbox(part);
    return `<tr data-id="${escapeHTML(part.id)}" tabindex="0" aria-selected="${selected}"${rowClasses ? ` class="${rowClasses}"` : ""}>
      <td class="ep-col-check">${firstCell}</td>
      <td data-select-id="${escapeHTML(part.id)}"><div class="ep-cell-stack"><strong>${escapeHTML(part.name)}</strong><span class="ep-code">${escapeHTML(part.code || "—")}</span></div></td>
      <td><div class="ep-invoice-cell"><strong>${escapeHTML(invoice.number)}</strong><small>${formatDate(invoice.date)}</small></div></td>
      <td><span class="ep-supplier-cell">${escapeHTML(supplier.name)}</span></td>
      <td>${plateCell(part)}</td>
      <td>${priceCell(part)}</td>
      <td>${partStatusMarkup(part)}</td>
      <td>${dfReferenceCell(part)}</td>
    </tr>`;
  };

  const renderInvoiceRow = (invoice) => {
    const supplier = supplierById(invoice.supplierId);
    const totals = invoiceTotals(invoice.id);
    const quantities = invoiceQuantityDisplay(partsForInvoice(invoice.id));
    const notice = invoiceDocumentNotice(invoice, quantities);
    const selected = state.selectedId === invoice.id;
    return `<tr data-id="${escapeHTML(invoice.id)}" tabindex="0" aria-selected="${selected}"${selected ? ' class="is-selected"' : ""}>
      <td class="ep-col-check">${selectButton(invoice.id, `Selectează factura ${invoice.number}`)}</td>
      <td><div class="ep-invoice-cell"><strong>${escapeHTML(invoice.number)}</strong><small>${formatDate(invoice.date)}</small></div></td>
      <td><span class="ep-supplier-cell">${escapeHTML(supplier.name)}</span></td>
      <td><div class="ep-cell-stack"><strong>${totals.count} ${totals.count === 1 ? "poziție" : "poziții"}</strong><small>${totals.units} buc.</small></div></td>
      <td><div class="ep-quantity-summary">${escapeHTML(quantityDisplayText(quantities))}</div></td>
      <td><span class="ep-money">${formatMoney(totals.total)}<small>cu TVA</small></span></td>
      <td><span class="ep-invoice-document-status">${statusBadge(invoice.status)}${notice ? `<span class="ep-invoice-notice-mark" tabindex="0" role="note" aria-label="${escapeHTML(notice)}" title="${escapeHTML(notice)}">${ICONS.info}</span>` : ""}</span></td>
    </tr>`;
  };

  const renderSupplierRow = (supplier) => {
    const totals = supplierTotals(supplier.id);
    const selected = state.selectedId === supplier.id;
    return `<tr data-id="${escapeHTML(supplier.id)}" tabindex="0" aria-selected="${selected}"${selected ? ' class="is-selected"' : ""}>
      <td class="ep-col-check">${selectButton(supplier.id, `Selectează furnizorul ${supplier.name}`)}</td>
      <td><div class="ep-cell-stack"><strong>${escapeHTML(supplier.name)}</strong><span class="ep-code">${escapeHTML(supplier.city || "—")}</span></div></td>
      <td><span class="ep-code">${escapeHTML(normalizeSupplierCui(supplier.cui) || "—")}</span></td>
      <td><div class="ep-cell-stack"><span class="ep-supplier-cell">${escapeHTML(supplier.phone || "—")}</span><span class="ep-code">${escapeHTML(supplier.email || "—")}</span></div></td>
      <td>${totals.invoices}</td>
      <td>${totals.parts}</td>
      <td><span class="ep-money">${formatMoney(totals.total)}<small>cu TVA</small></span></td>
    </tr>`;
  };

  const renderReturnRow = (item) => {
    const part = partById(item.partId);
    const invoice = part ? invoiceById(part.invoiceId) : null;
    const supplier = invoice ? supplierById(invoice.supplierId) : null;
    const selected = state.selectedId === item.id;
    return `<tr data-id="${escapeHTML(item.id)}" tabindex="0" aria-selected="${selected}"${selected ? ' class="is-selected"' : ""}>
      <td class="ep-col-check">${selectButton(item.id, `Selectează returul ${item.code}`)}</td>
      <td><div class="ep-invoice-cell"><strong>${escapeHTML(item.code)}</strong><small>${formatDate(item.requestedAt)}${item.reference ? ` · ${escapeHTML(item.reference)}` : ""}</small></div></td>
      <td><div class="ep-cell-stack"><strong>${escapeHTML(part?.name || "Piesă indisponibilă")}</strong><span class="ep-code">${escapeHTML(part?.code || "—")}</span></div></td>
      <td><span class="ep-invoice-cell"><strong>${escapeHTML(invoice?.number || "—")}</strong></span></td>
      <td><span class="ep-supplier-cell">${escapeHTML(supplier?.name || "—")}</span></td>
      <td><div class="ep-cell-stack"><strong>${item.qty} buc.</strong><small>${escapeHTML(returnSourceLabel(item))}</small></div></td>
      <td><span class="ep-supplier-cell">${escapeHTML(item.reason || item.note || "—")}</span></td>
    </tr>`;
  };

  const renderRow = (row) => {
    if (state.tab === "invoices") return renderInvoiceRow(row);
    if (state.tab === "suppliers") return renderSupplierRow(row);
    if (state.tab === "returns") return renderReturnRow(row);
    return renderPartRow(row);
  };

  const emptyTableRow = (colspan) => `<tr class="ep-empty-row"><td colspan="${colspan}">
    <div class="ep-empty-table">
      ${ICONS.search}
      <strong>Nicio potrivire</strong>
      <span>Încearcă alt termen sau resetează filtrele active.</span>
      <button type="button" class="ep-button ep-button-ghost" data-action="reset-filters">Resetează filtrele</button>
    </div>
  </td></tr>`;

  const renderTable = (rows) => {
    const columns = state.tab === "unassigned" ? TABLE_COLUMNS.parts : TABLE_COLUMNS[state.tab];
    /* Checkbox-ul din antet controlează exclusiv rândurile filtrate din Piese. */
    const selectHeading = state.tab === "parts"
      ? '<input type="checkbox" class="ep-row-check" id="partsSelectAllCheck" aria-label="Selectează toate piesele eligibile vizibile" title="Selectează / deselectează piesele eligibile vizibile">'
      : '<span class="ep-sr-only">Selectează</span>';
    els.tableHead.innerHTML = `<tr>${columns.map((column, index) =>
      `<th scope="col"${index === 0 ? ' class="ep-col-check"' : ""}>${index === 0 ? selectHeading : escapeHTML(column)}</th>`
    ).join("")}</tr>`;
    els.tableBody.innerHTML = rows.length
      ? rows.map(renderRow).join("")
      : emptyTableRow(columns.length);
    syncPartsSelectAll();
  };

  /* -----------------------------------------------------------------------
     Randarea antetului, indicatorilor și filtrelor
     ----------------------------------------------------------------------- */
  const renderTabs = () => {
    const counts = getCounts();
    els.tabs.querySelectorAll(".ep-tab").forEach((tab) => {
      const active = tab.dataset.tab === state.tab;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
    });
    els.tabs.querySelectorAll(".ep-tab-count").forEach((badge) => {
      const key = badge.dataset.count;
      badge.textContent = String(counts[key] ?? 0);
    });
    els.listPanel.setAttribute("aria-labelledby", `tab-${state.tab}`);
  };

  const kpiCard = (label, value, sub, icon, tone, valueClass = "") =>
    `<article class="ep-kpi ep-kpi--${tone}">
      <span class="ep-kpi-icon" aria-hidden="true">${ICONS[icon]}</span>
      <div class="ep-kpi-copy">
        <span>${escapeHTML(label)}</span>
        <strong class="${valueClass}">${escapeHTML(String(value))}</strong>
        <small>${escapeHTML(sub)}</small>
      </div>
    </article>`;

  const renderKpis = () => {
    const totalValue = DATA.parts.reduce((sum, part) => sum + lineGrossCents(part), 0) / 100;
    const unassigned = DATA.parts.filter((part) => remainingQty(part) > 0).length;
    const units = DATA.parts.reduce((sum, part) => sum + part.qty, 0);
    const remaining = DATA.parts.reduce((sum, part) => sum + remainingQty(part), 0);
    els.kpiGrid.innerHTML = [
      kpiCard("Poziții înregistrate", DATA.parts.length, `${units} buc. · ${DATA.invoices.length} facturi · ${DATA.suppliers.length} furnizori`, "cube", "info"),
      kpiCard("Poziții de atribuit", unassigned, `${remaining} buc. rămase de alocat`, "tag", "warning"),
      kpiCard("Valoare achiziții", formatMoney(totalValue), "cu TVA · achiziții HUB", "wallet", "success", "ep-kpi-money"),
      kpiCard("Retururi înregistrate", DATA.returns.length, `${DATA.returns.reduce((sum, item) => sum + item.qty, 0)} buc. returnate`, "rotate", "danger"),
      /* Al cincilea KPI numără bucăți trimise, nu poziții sau operații. */
      kpiCard("Piese spre magazie", DATA.warehouseTransfers.filter(entry => !entry.cancelledAt).reduce((sum, entry) => sum + entry.qty, 0), "buc. trimise în magazie", "warehouse", "warehouse")
    ].join("");
  };

  const setSelectOptions = (select, options, selectedValue) => {
    select.innerHTML = options.map((option) =>
      `<option value="${escapeHTML(option.value)}">${escapeHTML(option.label)}</option>`
    ).join("");
    select.value = selectedValue;
  };

  const renderToolbar = () => {
    const meta = TAB_META[state.tab];
    els.searchInput.placeholder = meta.searchPlaceholder;
    els.searchInput.value = state.search;

    const supportsStatus = ["parts", "invoices"].includes(state.tab);
    const supportsSupplier = ["parts", "unassigned", "invoices", "returns"].includes(state.tab);
    const supportsAssignment = state.tab === "parts";

    els.statusFilter.hidden = !supportsStatus;
    els.supplierFilter.hidden = !supportsSupplier;
    els.assignmentFilter.hidden = !supportsAssignment;

    if (supportsStatus) {
      const rows = getBaseRows();
      const statuses = STATUS_ORDER.filter((status) => rows.some((row) => (state.tab === "parts" ? partRegistryStatus(row) : row.status) === status));
      if (state.status !== "all" && !statuses.includes(state.status)) state.status = "all";
      setSelectOptions(els.statusFilter, [
        { value: "all", label: meta.statusAll },
        ...statuses.map((status) => ({ value: status, label: status }))
      ], state.status);
    } else {
      state.status = "all";
    }

    if (supportsSupplier) {
      if (state.supplier !== "all" && !DATA.suppliers.some((supplier) => supplier.id === state.supplier)) {
        state.supplier = "all";
      }
      setSelectOptions(els.supplierFilter, [
        { value: "all", label: "Toți furnizorii" },
        ...DATA.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))
      ], state.supplier);
    } else {
      state.supplier = "all";
    }

    if (supportsAssignment) {
      els.assignmentFilter.value = state.assignment;
    } else {
      state.assignment = "all";
    }
  };

  const pruneCheckedPartIds = () => {
    if (state.tab !== "unassigned" && state.tab !== "parts") {
      state.checkedPartIds.clear();
      return;
    }
    const eligible = new Set(
      DATA.parts
        .filter((part) => (state.tab === "parts" ? partDfEligibleQty(part) : remainingQty(part)) > 0 && !part.df)
        .map((part) => part.id)
    );
    for (const id of [...state.checkedPartIds]) {
      if (!eligible.has(id)) state.checkedPartIds.delete(id);
    }
  };

  /* Dialogul de asociere rezervă numai cantități: nu adaugă poziții sau valori în DF. */
  const associationUi = { rows:[], choices:[], version:0, saving:false, trigger:null };
  const associationError = (message = "") => {
    els.associationError.textContent = message; els.associationError.hidden = !message;
  };
  /* Fișa auto este preferată; alocările vechi fără ID folosesc înmatricularea normalizată. */
  const associationVehicleKey = (allocation) => {
    const plate = normalizePlate(allocation.plate);
    const ids = [...new Set(DATA.parts.flatMap(allocationsForPart)
      .filter(a => normalizePlate(a.plate) === plate && a.vehicleId).map(a => String(a.vehicleId)))];
    const vehicleId = allocation.vehicleId || (ids.length === 1 ? ids[0] : null);
    return vehicleId ? `vehicle:${vehicleId}` : `plate:${plate}`;
  };
  const closeAssociationModal = ({ restoreFocus = true } = {}) => {
    if (associationUi.saving || !els.associationModal.open) return;
    associationUi.version++; els.associationModal.close();
    document.body.classList.remove("ep-modal-open");
    if (restoreFocus && associationUi.trigger?.isConnected) associationUi.trigger.focus();
  };
  const loadAssociationChoices = async () => {
    const version = ++associationUi.version;
    associationError(); associationUi.choices = [];
    const rows = associationUi.rows.filter(row => row.key === els.associationVehicle.value);
    els.associationRows.innerHTML = rows.map(row => `<tr>
      <td class="ep-df-part" data-label="Piesă / factură / mașină"><strong>${escapeHTML(row.part.name)}</strong><small>${escapeHTML(invoiceById(row.part.invoiceId)?.number || "—")} · ${escapeHTML(row.allocation.plate)}</small></td>
      <td data-label="Disponibil">${row.available} buc.</td><td data-label="Cantitate de asociat"><label class="ep-field ep-df-qty"><input type="number" min="0" max="${row.available}" step="1" inputmode="numeric" value="${row.available}" data-association-qty="${escapeHTML(row.allocation.id)}" aria-label="Cantitate de asociat: ${escapeHTML(row.part.name)}"></label></td></tr>`).join("");
    els.associationDf.innerHTML = '<option value="">Selectează un DF</option>';
    els.associationDf.disabled = true; els.associationSave.disabled = true;
    if (!rows.length) { els.associationStatus.textContent = "Pozițiile selectate nu au o mașină comună cu bucăți disponibile. Ajustează selecția."; return; }
    els.associationStatus.textContent = "Se caută DF-uri pentru aceeași mașină…";
    try {
      const choices = await API.listAssociationDfs(rows.map(row => row.allocation.id));
      if (version !== associationUi.version || !els.associationModal.open) return;
      associationUi.choices = choices;
      els.associationDf.innerHTML += choices.map(h => `<option value="${escapeHTML(h.id_deviz_final)}">DF-${String(h.id_deviz_final).padStart(3,"0")} · ${escapeHTML(h.data_deviz || "Data nespecificată")} · ${escapeHTML(h.nr_inmatriculare)}</option>`).join("");
      els.associationDf.disabled = !choices.length; els.associationSave.disabled = !choices.length;
      els.associationStatus.textContent = choices.length ? "Alege DF-ul existent. Cantitățile asociate vor fi excluse din importurile viitoare." : "Nu există un DF eligibil pentru aceste alocări. Verifică mașina sau asocierile deja înregistrate.";
    } catch (error) {
      if (version !== associationUi.version || !els.associationModal.open) return;
      els.associationStatus.textContent = "Lista DF nu a putut fi încărcată."; associationError(error.message);
    }
  };
  const openAssociationModal = () => {
    if (API.busy || API.stale || API.pending || !DATA.associationSupported) return;
    const parts = [...state.checkedPartIds].map(partById).filter(Boolean);
    if (!parts.length) return;
    associationUi.trigger = document.activeElement;
    associationUi.rows = parts.flatMap(part => allocationsForPart(part).map((allocation,index) => ({
      part, allocation, key:associationVehicleKey(allocation), available:dfEligibleQty(part,index),
      id:API.uuid(), revision:invoiceById(part.invoiceId).revision
    })).filter(row => row.available > 0));
    const common = [...new Set(associationUi.rows.map(row => row.key))].filter(key =>
      parts.every(part => associationUi.rows.some(row => row.key === key && row.part.id === part.id)));
    associationUi.rows = associationUi.rows.filter(row => common.includes(row.key));
    els.associationVehicle.innerHTML = common.map(key => {
      const row = associationUi.rows.find(row => row.key === key);
      return `<option value="${escapeHTML(key)}">${escapeHTML(row.allocation.plate)}${row.allocation.model ? ` · ${escapeHTML(row.allocation.model)}` : ""}</option>`;
    }).join("");
    els.associationVehicle.disabled = !common.length;
    els.associationModal.showModal(); document.body.classList.add("ep-modal-open");
    void loadAssociationChoices();
  };
  const saveAssociation = async (event) => {
    event.preventDefault(); associationError();
    if (associationUi.saving || API.busy || API.stale || API.pending) return;
    const df = associationUi.choices.find(h => String(h.id_deviz_final) === els.associationDf.value);
    if (!df) { associationError("Selectează un Deviz Final existent."); return; }
    const rows = associationUi.rows.filter(row => row.key === els.associationVehicle.value), items = [];
    for (const row of rows) {
      const input = [...els.associationRows.querySelectorAll("[data-association-qty]")].find(el => el.dataset.associationQty === row.allocation.id);
      const qty = readFormNumber(input?.value);
      if (!Number.isInteger(qty) || qty < 0 || qty > row.available) {
        associationError(`Cantitatea pentru ${row.part.name} trebuie să fie între 0 și ${row.available} buc.`); input?.focus(); return;
      }
      if (qty > 0 && associationsForPart(row.part.id).some(entry => entry.allocationId === row.allocation.id && String(entry.dfId) === String(df.id_deviz_final))) {
        associationError(`${row.part.name} este deja asociată acestui DF. Alege alt DF sau cantitatea 0 pentru această alocare.`); return;
      }
      if (qty > 0) items.push({id:row.id,alocare_id:row.allocation.id,cantitate:qty,expected_revision:row.revision});
    }
    if (!items.length) { associationError("Introdu cel puțin o cantitate pozitivă."); return; }
    associationUi.saving = true; els.associationSave.disabled = true;
    try {
      const result = await API.write("ep_associate_df", {df_id:df.id_deviz_final,expected_df_revision:df.ep_revision,items});
      associationUi.saving = false; closeAssociationModal(); clearBulkSelection();
      showToast(`Asociat DF-${String(df.id_deviz_final).padStart(3,"0")}`, result.refreshed ? "Cantitățile sunt rezervate. Liniile și totalurile DF sunt păstrate." : "Asocierea este confirmată. Actualizează registrul.");
    } catch (error) { associationError(error.message); }
    finally { associationUi.saving = false; els.associationSave.disabled = API.pending || API.stale; }
  };

  const renderBulkBar = () => {
    if (!els.bulkBar) return;
    const isParts = state.tab === "parts";
    els.partsSelectAll.hidden = !isParts;
    els.bulkAssociateBtn.hidden = !isParts;
    els.bulkAssignBtn.hidden = state.tab !== "unassigned";
    els.bulkAssociateBtn.disabled = !DATA.associationSupported || API.busy || API.stale || API.pending;
    els.bulkAssociateBtn.title = DATA.associationSupported ? "Asociază cantitățile fără import financiar" : "Necesită migrarea Supabase pregătită local";
    const count = state.checkedPartIds.size;
    els.bulkBar.hidden = count === 0;
    const units = [...state.checkedPartIds].reduce((sum, id) => {
      const part = partById(id); return sum + (part ? (isParts ? partDfEligibleQty(part) : remainingQty(part)) : 0);
    }, 0);
    els.bulkCount.textContent = `${count} ${count === 1 ? "poziție selectată" : "poziții selectate"} · ${units} buc. ${isParts ? "disponibile" : "de alocat"}`;
  };

  /* Stările bifat/parțial urmăresc numai lista vizibilă, fără a schimba filtrele. */
  const syncPartsSelectAll = () => {
    const checkbox = document.getElementById("partsSelectAllCheck");
    if (!checkbox) return;
    const rows = getVisibleRows(), eligible = rows.filter(partEligibleForSelectAll);
    const selected = rows.filter(part => state.checkedPartIds.has(part.id)).length;
    checkbox.checked = eligible.length > 0 && selected === eligible.length
      && eligible.every(part => state.checkedPartIds.has(part.id));
    checkbox.indeterminate = selected > 0 && !checkbox.checked;
    checkbox.disabled = eligible.length === 0 && selected === 0;
  };

  const syncBulkSelectionUI = () => {
    els.tableBody.querySelectorAll("[data-bulk-part]").forEach((checkbox) => {
      const checked = state.checkedPartIds.has(checkbox.dataset.bulkPart);
      checkbox.checked = checked;
      checkbox.closest("tr")?.classList.toggle("is-checked", checked);
    });
    syncPartsSelectAll();
    renderBulkBar();
  };

  /* Bifarea omite sursele folosite; debifarea golește doar selecția din filtrul curent. */
  const setVisiblePartsChecked = (checked) => {
    if (state.tab !== "parts") return;
    getVisibleRows().forEach(part => {
      if (checked && partEligibleForSelectAll(part)) state.checkedPartIds.add(part.id);
      else state.checkedPartIds.delete(part.id);
    });
    syncBulkSelectionUI();
  };

  const clearBulkSelection = ({ focus = false } = {}) => {
    state.checkedPartIds.clear();
    syncBulkSelectionUI();
    if (focus) {
      const firstCheckbox = els.tableBody.querySelector("[data-bulk-part]");
      (firstCheckbox || els.searchInput).focus({ preventScroll: true });
    }
  };

  const renderList = () => {
    const meta = TAB_META[state.tab];
    pruneCheckedPartIds();
    const rows = getVisibleRows();
    const total = getBaseRows().length;

    els.listTitle.textContent = meta.title;
    els.listSubtitle.textContent = meta.subtitle;
    els.footerHint.textContent = meta.footerHint;
    els.resultCount.textContent = `${rows.length} ${meta.countLabel(rows.length)}`;
    els.tableSummary.textContent = `Afișate ${rows.length} din ${total} ${meta.countLabel(total)}`;
    if (state.tab === "parts" || state.tab === "unassigned") {
      const units = rows.reduce((sum, part) => sum + part.qty, 0);
      const remaining = rows.reduce((sum, part) => sum + remainingQty(part), 0);
      els.tableSummary.textContent += ` · ${units} buc. pe facturi${remaining > 0 ? ` · De atribuit: ${remaining} buc.` : ""}`;
      const imported = rows.reduce((sum, part) => sum + demoImportedQty(part), 0);
      if (imported > 0) els.tableSummary.textContent += ` · ${imported} buc. în DF`;
    }
    els.addSupplierBtn.hidden = state.tab !== "suppliers";
    els.addSupplierBtn.closest(".ep-list-head")?.classList.toggle("has-supplier-add", state.tab === "suppliers");
    renderTable(rows);
    renderBulkBar();
  };

  /* -----------------------------------------------------------------------
     Panoul de detalii: piesă, factură, furnizor și retur
     ----------------------------------------------------------------------- */
  const buildPartHistory = (part) => {
    const invoice = invoiceById(part.invoiceId);
    const returns = returnsForPart(part.id);
    /* Liniile nu au metadate de creare; evenimentul numește explicit factura înregistrată. */
    const events = [
      { date: invoice.createdAt, title: `Factură înregistrată · ${invoice.number}`, by: invoice.createdByName }
    ];

    /* Crearea alocării nu este atribuită celui care i-a corectat ulterior mașina/cantitatea. */
    (part.allocationHistory || allocationsForPart(part)).forEach((allocation) => {
      events.push({ date: allocation.createdAt, title: "Alocare înregistrată", by: allocation.createdByName });
    });
    if (part.df) {
      events.push({ date: null, title: `Referință istorică · ${part.df}` });
    }
    associationsForPart(part.id).forEach(entry => {
      events.push({ date:entry.createdAt, title:`Asociat ${entry.reference} · ${entry.qty} buc. · ${entry.plate}`, by:entry.createdByName });
    });
    importsForPart(part.id).forEach((entry) => {
      events.push({ date: entry.createdAt, title: `${entry.reference} · ${entry.qty} buc. · ${entry.plate}`, by: entry.createdByName });
    });
    warehouseForPart(part.id).forEach((entry) => {
      events.push({ date: entry.createdAt, title: `Trimis în magazie · ${entry.qty} buc. · ${entry.reference}`, by: entry.createdByName });
      if (entry.cancelledAt) events.push({ date: entry.cancelledAt, title:`Trimitere anulată · ${entry.qty} buc. · ${entry.reference}`, by:entry.cancelledByName });
    });
    if (part.status === "Montată") {
      events.push({ date: null, title: "Status existent · Montată" });
    }
    returns.forEach((item) => {
      (item.history || []).forEach(({ date, createdByName }) => {
        events.push({ date, title: `${item.code} · ${item.qty} buc. · Retur înregistrat`, by: createdByName });
      });
    });

    return events
      /* Datele certe descresc cronologic; înregistrările fără dată rămân la sfârșit. */
      .sort((a, b) => {
        const first = historyTimestamp(a.date), second = historyTimestamp(b.date);
        return first === second ? 0 : first === null ? 1 : second === null ? -1 : second - first;
      })
      .map((event) => `<div class="ep-timeline-item">
        <strong>${escapeHTML(event.title)}</strong>
        ${historyTime(event.date)}
        <small>${historyAuthor(event.by)}</small>
      </div>`)
      .join("");
  };

  const buildPartDetail = (part) => {
    const invoice = invoiceById(part.invoiceId);
    const supplier = supplierById(invoice.supplierId);
    const returns = returnsForPart(part.id);
    const vatPercent = partVatPercent(part);
    const { gross: lineTotal, net: lineSubtotal, vat: lineVat } = partAmounts(part);
    const returnLocked = Boolean(part.df) || returnableQty(part) <= 0;
    const assignmentLocked = Boolean(part.df);

    return `
      <div class="ep-detail-hero">
        <span class="ep-eyebrow">Piesă · ${escapeHTML(invoice.number)}</span>
        <div class="ep-detail-title-row">
          <div>
            <h3>${escapeHTML(part.name)}</h3>
            <p class="ep-detail-sub">
              <span class="ep-code">${escapeHTML(part.code || "—")}</span>
              <span>·</span>
              <span>${part.qty} ${part.qty === 1 ? "bucată" : "bucăți"}</span>
            </p>
          </div>
          <!-- Corectarea compactă stă deasupra statusului; fiecare buton păstrează alocarea explicită. -->
          <div class="ep-part-status-actions">
            ${allocationsForPart(part).map((allocation, index) => `<button type="button" class="ep-button ep-button-ghost ep-part-edit" data-action="reassign-part" data-id="${escapeHTML(part.id)}" data-allocation-index="${index}"${assignmentLocked || allocationReturnQty(part, index) > 0 || allocationImportedQty(part, index) > 0 || allocationAssociatedQty(part, index) > 0 || allocationWarehouseQty(part, index) > 0 ? ' disabled aria-disabled="true" title="Asociere protejată de DF, retur sau magazie; se păstrează trasabilitatea"' : ""}>Corectează alocarea${allocationsForPart(part).length > 1 ? `<small>${escapeHTML(allocation.plate)} · ${allocation.qty} buc.</small>` : ""}</button>`).join("")}
            ${partStatusMarkup(part)}
          </div>
        </div>
        <!-- Acțiunile principale rămân imediat sub titlu, cu lățimi dictate de conținut. -->
        <div class="ep-detail-actions ep-detail-actions-top">
          ${remainingQty(part) > 0 ? `<button type="button" class="ep-button ep-button-primary" data-action="assign-part" data-id="${escapeHTML(part.id)}"${assignmentLocked ? ' disabled aria-disabled="true"' : ""}>${ICONS.car} Atribuie<small>${remainingQty(part)} buc. disponibile</small></button>` : ""}
          <button type="button" class="ep-button ep-button-primary" data-action="view-invoice" data-id="${escapeHTML(invoice.id)}">${ICONS.file} Vezi factura</button>
          <button type="button" class="ep-button ep-warehouse-button" data-action="warehouse-part" data-id="${escapeHTML(part.id)}"${warehouseEligibleQty(part) <= 0 ? ' disabled title="Nu există cantități eligibile pentru magazie"' : ""}>${ICONS.box} Magazie</button>
          <button type="button" class="ep-button ep-button-danger" data-action="return-part" data-id="${escapeHTML(part.id)}" aria-label="Înregistrează retur"${returnLocked ? ' disabled title="Retur blocat: referință DF sau lipsă de cantitate disponibilă"' : ' title="Înregistrează retur"'}>${ICONS.rotate} Retur</button>
          ${warehouseCancelActions(warehouseForPart(part.id))}
        </div>
        ${allocationsForPart(part).length > 1 ? '<p class="ep-detail-note">Alege alocarea de corectat folosind butonul cu mașina și cantitatea dorite.</p>' : ""}
      </div>

      <div class="ep-detail-stats">
        <div><span>Cumpărate</span><strong>${part.qty} buc.</strong></div>
        <div><span>Preț unitar cu TVA</span><strong>${formatMoney(purchaseUnitGross(part))}</strong></div>
        <div><span>Total cu TVA</span><strong>${formatMoney(lineTotal)}</strong></div>
      </div>

      <section class="ep-detail-section">
        <h4>Informații generale</h4>
        <div class="ep-detail-card">
          ${detailRow("Furnizor", escapeHTML(supplier.name))}
          ${detailRow("Factură", escapeHTML(invoice.number))}
          ${detailRow("Data intrării", formatDate(invoice.date))}
          ${detailRow("Locație", escapeHTML(part.location))}
          ${detailRow("Preț unitar fără TVA", formatMoney(partNetPrice(part)))}
          ${detailRow("Preț unitar cu TVA", formatMoney(purchaseUnitGross(part)))}
          ${detailRow("Coeficient adaos", escapeHTML(String(partMarkup(part))))}
          ${detailRow("DF unitar fără TVA · calculat", formatMoney(lineAmounts(partNetPrice(part), 1, partVatPercent(part), partMarkup(part)).dfNet))}
          ${detailRow("DF unitar cu TVA · calculat", formatMoney(dfUnitGross(part)))}
          ${detailRow("Total DF cu TVA · calculat", formatMoney(partAmounts(part).dfGross))}
          ${detailRow("Valoare fără TVA", formatMoney(lineSubtotal))}
          ${detailRow(`TVA inclus (${formatVatPercent(vatPercent)}%)`, formatMoney(lineVat))}
          ${detailRow("Total cu TVA", formatMoney(lineTotal))}
        </div>
      </section>

      <section class="ep-detail-section">
        <h4>Destinația pieselor</h4>
        <div class="ep-detail-card">
          ${quantityDetailRows(partQuantityDisplay(part))}
        </div>
        <!-- Istoricul auto și acțiunile rămân accesibile fără repetarea totalurilor curente. -->
        ${allocationsForPart(part).length ? `<details class="ep-quantity-history">
          <summary>Alocări pe mașini · detalii și istoric</summary>
          ${allocationsForPart(part).map((allocation, index) => `
            <div class="ep-allocation-detail">
              <div class="ep-plate-cell"><span class="ep-plate">${escapeHTML(allocation.plate)}</span><small>Asociere inițială: ${allocation.qty + (allocation.releasedQty || 0)} buc.</small><small>${escapeHTML(allocationDisplayText(part, index))}</small></div>
            </div>`).join("")}
        </details>` : ""}
        <!-- Istoricul eliberărilor nu este o alocare activă și nu consumă disponibilul. -->
        ${(part.releasedAllocations || []).length ? `<details class="ep-quantity-history"><summary>Atribuiri eliberate · istoric</summary>${part.releasedAllocations.map(a => `<p>${escapeHTML(a.plate)} · ${a.qty} buc. eliberate în De atribuit</p>`).join("")}</details>` : ""}
        ${assignmentLocked ? `<p class="ep-assignment-lock">${ICONS.info}<span>Asocierea este blocată: piesa are deja referința <b>${escapeHTML(part.df)}</b>. Referințele DF nu pot fi modificate sau șterse în această etapă.</span></p>` : ""}
      </section>

      ${allocatedQty(part) > 0 || part.df || demoImportedQty(part) > 0 ? `<section class="ep-detail-section">
        <h4>Deviz final</h4>
        <div class="ep-detail-card">
          ${part.df ? detailRow("Referință istorică", `<span class="ep-df">${escapeHTML(part.df)}</span>`) : ""}
          ${demoImportedQty(part) > 0 ? `<div class="ep-allocation-list">${dfReferences(importsForPart(part.id))}</div>` : ""}
          ${associationReferences(associationsForPart(part.id))}
          ${!part.df && !demoImportedQty(part) && !associatedQty(part) ? '<p class="ep-detail-note">Importul folosește piesele atribuite mașinii.</p>' : ""}
        </div>
      </section>` : ""}

      ${returns.length ? `<section class="ep-detail-section">
        <h4>Retururi furnizor · ${returns.length} înregistrări</h4>
        <div class="ep-compact-list">${returns.map((item) => `<button type="button" class="ep-compact-row" data-action="open-return" data-id="${escapeHTML(item.id)}">
          <span class="ep-compact-row-main"><strong>${escapeHTML(item.code)} · ${item.qty} buc.</strong><small>${escapeHTML(returnSourceLabel(item))}</small></span>
        </button>`).join("")}</div>
      </section>` : ""}

      ${part.note ? `<section class="ep-detail-section">
        <h4>Observații</h4>
        <div class="ep-detail-card">${renderRecordedNote(part.note, demoPartNoteSnapshots.get(part.id), recordedNoteState(part))}</div>
      </section>` : ""}

      ${warehouseHistory(warehouseForPart(part.id))}

      <section class="ep-detail-section">
        <h4>Istoric status</h4>
        <div class="ep-timeline">${buildPartHistory(part)}</div>
      </section>`;
  };

  const compactPartRow = (part) => {
    const invoice = invoiceById(part.invoiceId);
    return `<button type="button" class="ep-compact-row" data-action="open-part" data-id="${escapeHTML(part.id)}">
      <span class="ep-compact-row-main">
        <strong>${escapeHTML(part.name)}</strong>
        <small>${escapeHTML(part.code || "—")} · ${part.qty} buc. · ${escapeHTML(invoice.number)}</small>
        ${plateCell(part)}
      </span>
      <span class="ep-money">${formatMoney(partAmounts(part).gross)}</span>
      ${partStatusMarkup(part)}
    </button>`;
  };

  const buildInvoiceDetail = (invoice) => {
    const supplier = supplierById(invoice.supplierId);
    const totals = invoiceTotals(invoice.id);
    const parts = partsForInvoice(invoice.id);
    const quantities = invoiceQuantityDisplay(parts);
    const notice = invoiceDocumentNotice(invoice, quantities);

    return `
      <div class="ep-detail-hero">
        <span class="ep-eyebrow">Factură · ${escapeHTML(supplier.name)}</span>
        <div class="ep-detail-title-row">
          <div>
            <h3>${escapeHTML(invoice.number)}</h3>
            <p class="ep-detail-sub"><span>${formatDate(invoice.date)}</span><span>·</span><span>${escapeHTML(supplier.name)}</span></p>
          </div>
        </div>
      </div>

      <!-- Acțiunile facturii folosesc aceeași grilă compactă de sus ca piesele. -->
      <div class="ep-detail-actions ep-detail-actions-top">
        <button type="button" class="ep-button" data-action="edit-invoice" data-id="${escapeHTML(invoice.id)}">${ICONS.edit} Editează factura</button>
        <button type="button" class="ep-button ep-button-danger" data-action="delete-invoice" data-id="${escapeHTML(invoice.id)}">${ICONS.trash} Șterge factura</button>
        <button type="button" class="ep-button ep-button-primary" data-action="open-invoice-parts" data-id="${escapeHTML(invoice.id)}">${ICONS.box} Vezi piesele</button>
        ${warehouseCancelActions(DATA.warehouseTransfers.filter(entry => entry.invoiceId === invoice.id))}
      </div>
      <p class="ep-detail-note" id="invoiceDeleteError" role="alert" hidden></p>

      <div class="ep-detail-stats">
        <div><span>Poziții</span><strong>${totals.count}</strong></div>
        <div><span>Bucăți fizice</span><strong>${totals.units}</strong></div>
        <div><span>Total cu TVA</span><strong class="ep-detail-stat-money">${formatMoney(totals.total)}</strong></div>
      </div>

      <section class="ep-detail-section">
        <h4>Valori factură</h4>
        <div class="ep-detail-card">
          ${detailRow("Valoare fără TVA", formatMoney(totals.subtotal))}
          ${detailRow(vatLabelForRates(totals.rates), formatMoney(totals.vat))}
          ${detailRow("Total achiziție cu TVA", formatMoney(totals.total))}
          ${detailRow("Total DF fără TVA · calculat", formatMoney(totals.dfSubtotal))}
          ${detailRow("Total DF cu TVA · calculat", formatMoney(totals.dfTotal))}
        </div>
        ${renderRecordedNote(invoice.note, demoInvoiceNoteSnapshots.get(invoice.id), invoiceNoteState(invoice))}
      </section>

      <section class="ep-detail-section">
        <h4>SITUAȚIA PIESELOR</h4>
        <div class="ep-detail-card">
          ${invoicePartsRows(quantities)}
          ${totals.remainingPositions > 0 ? `<p class="ep-detail-note">De atribuit în ${totals.remainingPositions} ${totals.remainingPositions === 1 ? "poziție" : "poziții"} de factură.</p>` : ""}
        </div>
      </section>

      <!-- Gestionarea documentului fizic este manuală și independentă de situația pieselor. -->
      <section class="ep-detail-section ep-invoice-document">
        <h4>SITUAȚIA DOCUMENTULUI</h4>
        <div class="ep-detail-card">
          ${detailRow("Status document fizic", statusBadge(invoice.status))}
          <p class="ep-detail-note">Factura fizică rămâne în birou până sunt finalizate DF-urile necesare și fotocopiile pentru toate mașinile relevante. Atribuirea pieselor nu confirmă pregătirea DF-urilor sau a documentelor.</p>
          <p class="ep-detail-note">Statusul documentului este ales manual, separat de situația pieselor.</p>
          ${notice ? `<p class="ep-invoice-document-notice" role="note">${ICONS.info}<span>${escapeHTML(notice)}</span></p>` : ""}
        </div>
      </section>

      ${totals.demoImportedUnits > 0 || totals.legacyDfPositions > 0 || parts.some(part => associatedQty(part) > 0) ? `<section class="ep-detail-section">
        <h4>Referințe Deviz Final</h4>
        <div class="ep-detail-card">
          ${[...new Set(parts.filter((part) => part.df).map((part) => part.df))].map((reference) => `<span class="ep-df">${escapeHTML(reference)} · istoric</span>`).join(" ")}
          <div class="ep-allocation-list">${dfReferences(DATA.dfImports.filter((entry) => entry.invoiceId === invoice.id))}${associationReferences(DATA.dfAssociations.filter(entry => entry.invoiceId === invoice.id))}</div>
        </div>
      </section>` : ""}

      <section class="ep-detail-section">
        <h4>Piese pe factură</h4>
        <div class="ep-compact-list">${parts.map(compactPartRow).join("")}</div>
      </section>

      ${warehouseHistory(DATA.warehouseTransfers.filter((entry) => entry.invoiceId === invoice.id))}`;
  };

  const buildSupplierDetail = (supplier) => {
    const totals = supplierTotals(supplier.id);
    const accounts = supplierBankAccounts(supplier);
    const city = String(supplier.city || "").trim();
    const cui = normalizeSupplierCui(supplier.cui);
    const regCom = normalizeSupplierRegCom(supplier.regCom);
    const invoices = DATA.invoices
      .filter((invoice) => invoice.supplierId === supplier.id)
      .sort(byDateDesc);

    return `
      <div class="ep-detail-hero ep-supplier-hero">
        <!-- Un singur grid ține datele în stânga și cele trei controale în dreapta, deasupra KPI-urilor. -->
        <div class="ep-supplier-header-grid">
          <div class="ep-supplier-heading">
            <span class="ep-eyebrow">Furnizor · ${escapeHTML(city || "date fiscale")}</span>
            <div class="ep-detail-title-row">
              <div>
                <h3>${escapeHTML(supplier.name)}</h3>
                <p class="ep-detail-sub"><span>${escapeHTML(cui || "CUI nespecificat")}</span><span>·</span><span>${escapeHTML(city || "Oraș nespecificat")}</span></p>
              </div>
            </div>
          </div>
          <!-- Coloană proprie: status, facturi și editare; handler-ele și ID-ul furnizorului rămân aceleași. -->
          <div class="ep-supplier-header-controls">
            <span class="ep-badge ep-badge--success ep-supplier-pill">Partener activ</span>
            <button type="button" class="ep-button ep-supplier-pill ep-supplier-invoices" data-action="supplier-invoices" data-id="${escapeHTML(supplier.id)}">
              ${ICONS.file} Vezi facturile
            </button>
            <button type="button" class="ep-button ep-supplier-pill ep-supplier-edit" data-action="edit-supplier" data-id="${escapeHTML(supplier.id)}">
              ${ICONS.edit} Editează furnizorul
            </button>
          </div>
        </div>
      </div>

      <div class="ep-detail-stats">
        <div><span>Facturi</span><strong>${totals.invoices}</strong></div>
        <div><span>Poziții</span><strong>${totals.parts}</strong></div>
        <div><span>Total cu TVA</span><strong class="ep-detail-stat-money">${formatMoney(totals.total)}</strong></div>
      </div>

      <section class="ep-detail-section">
        <h4>Date de contact</h4>
        <div class="ep-detail-card">
          ${detailRow("Persoană contact", escapeHTML(supplier.contact || "—"))}
          ${detailRow("Telefon", escapeHTML(supplier.phone || "—"))}
          ${detailRow("Email", escapeHTML(supplier.email || "—"))}
          ${detailRow("Adresă", escapeHTML(supplier.address || "—"))}
          ${detailRow("CUI", escapeHTML(cui || "—"))}
          ${detailRow("Reg. Com.", escapeHTML(regCom || "—"))}
        </div>
      </section>

      <section class="ep-detail-section">
        <h4>Conturi bancare</h4>
        <div class="ep-detail-card">
          ${accounts.length
            ? accounts.map((account, index) => {
                const iban = normalizeSupplierIban(account.iban);
                return detailRow(
                  accounts.length > 1 ? `IBAN ${index + 1}` : "IBAN",
                  `${escapeHTML(iban || "—")}${account.bank ? `<span class="ep-bank-name">${escapeHTML(account.bank)}</span>` : ""}`
                );
              }).join("")
            : detailRow("IBAN", "—")}
        </div>
      </section>

      ${supplier.notes ? `<section class="ep-detail-section">
        <h4>Observații</h4>
        <p class="ep-detail-note ep-supplier-notes">${escapeHTML(supplier.notes)}</p>
      </section>` : ""}

      <section class="ep-detail-section">
        <h4>Facturi recente</h4>
        <div class="ep-compact-list">
          ${invoices.length ? invoices.map((invoice) => {
            const invoiceData = invoiceTotals(invoice.id);
            return `<button type="button" class="ep-compact-row" data-action="open-invoice" data-id="${escapeHTML(invoice.id)}">
              <span class="ep-compact-row-main">
                <strong>${escapeHTML(invoice.number)}</strong>
                <small>${formatDate(invoice.date)} · ${invoiceData.count} poziții</small>
              </span>
              <span class="ep-money">${formatMoney(invoiceData.total)}</span>
              ${statusBadge(invoice.status)}
            </button>`;
          }).join("") : `<p class="ep-detail-note">Nicio factură asociată încă.</p>`}
        </div>
      </section>`;
  };

  const buildReturnDetail = (item) => {
    const part = partById(item.partId);
    const invoice = part ? invoiceById(part.invoiceId) : null;
    const supplier = invoice ? supplierById(invoice.supplierId) : null;
    /* Data comercială a returului rămâne distinctă de momentul înregistrării în HUB. */
    const history = (item.history || []).map((entry) => detailRow("Retur înregistrat",
      `${historyTime(entry.date)}<small>${historyAuthor(entry.createdByName)}</small>`)).join("");

    return `
      <div class="ep-detail-hero">
        <span class="ep-eyebrow">Retur · ${escapeHTML(item.code)}</span>
        <div class="ep-detail-title-row">
          <div>
            <h3>${escapeHTML(part?.name || "Piesă indisponibilă")}</h3>
            <p class="ep-detail-sub">
              <span class="ep-code">${escapeHTML(part?.code || "—")}</span>
              <span>·</span>
              <span>${escapeHTML(invoice?.number || "—")}</span>
            </p>
          </div>
        </div>
      </div>

      <div class="ep-detail-stats">
        <div><span>Cantitate</span><strong>${item.qty} buc.</strong></div>
        <div><span>Înregistrat la</span><strong>${historyTime(item.createdAt)}</strong></div>
      </div>

      <section class="ep-detail-section">
        <h4>Detalii retur</h4>
        <div class="ep-detail-card">
          ${detailRow("Cod retur", escapeHTML(item.code))}
          ${detailRow("Referință retur", escapeHTML(item.reference || "—"))}
          ${detailRow("Furnizor", escapeHTML(supplier?.name || "—"))}
          ${detailRow("Factură", escapeHTML(invoice?.number || "—"))}
          ${detailRow("Motiv", escapeHTML(item.reason || "—"))}
          ${detailRow("Sursa cantității", escapeHTML(returnSourceLabel(item)))}
          ${detailRow("Data returului", formatDate(item.requestedAt))}
        </div>
        <p class="ep-detail-note">${escapeHTML(item.note)}</p>
        <p class="ep-detail-note">Cantitățile returnate sunt excluse din atribuire, magazie și import DF.</p>
      </section>

      <section class="ep-detail-section">
        <h4>Istoric retur</h4>
        <div class="ep-detail-card">${history}</div>
      </section>

      <div class="ep-detail-actions">
        <button type="button" class="ep-button ep-button-primary ep-wide" data-action="open-part" data-id="${escapeHTML(item.partId)}">
          ${ICONS.box} Vezi piesa
        </button>
      </div>`;
  };

  const emptyDetail = (meta) => `<div class="ep-empty-details">
    <span class="ep-empty-icon">${ICONS.box}</span>
    <h3>${escapeHTML(meta.emptyTitle)}</h3>
    <p>${escapeHTML(meta.emptyText)}</p>
  </div>`;

  /* -----------------------------------------------------------------------
     Sincronizarea panoului de detalii și a drawer-ului mobil
     ----------------------------------------------------------------------- */
  const closeDrawer = () => {
    els.detailsPanel.classList.remove("is-open");
    els.detailBackdrop.hidden = true;
    document.body.classList.remove("ep-drawer-open");
  };

  const syncDrawer = (hasSelection) => {
    const isCompact = window.matchMedia("(max-width: 1100px)").matches;
    if (!isCompact) {
      closeDrawer();
      return;
    }
    if (hasSelection) {
      const wasOpen = els.detailsPanel.classList.contains("is-open");
      els.detailsPanel.classList.add("is-open");
      els.detailBackdrop.hidden = false;
      document.body.classList.add("ep-drawer-open");
      if (!wasOpen) {
        /* Drawer-ul devine vizibil abia după tranziția CSS; focusul se mută
           pe butonul de închidere imediat ce panoul poate primi focus. */
        window.setTimeout(() => {
          if (els.detailsPanel.classList.contains("is-open")) {
            if (!document.body.classList.contains("ep-modal-open")) {
              els.closeDetails.focus({ preventScroll: true });
            }
          }
        }, 240);
      }
    } else {
      closeDrawer();
    }
  };

  const renderDetails = () => {
    const meta = TAB_META[state.tab];
    let record = null;
    let content = "";

    els.detailsTitle.textContent = meta.detailTitle;
    els.detailsEyebrow.textContent = meta.detailEyebrow;

    if (state.selectedId) {
      if (state.tab === "parts" || state.tab === "unassigned") {
        record = partById(state.selectedId);
        if (record) {
          content = buildPartDetail(record);
        }
      } else if (state.tab === "invoices") {
        record = invoiceById(state.selectedId);
        if (record) {
          content = buildInvoiceDetail(record);
        }
      } else if (state.tab === "suppliers") {
        record = supplierById(state.selectedId);
        if (record) {
          content = buildSupplierDetail(record);
        }
      } else if (state.tab === "returns") {
        record = DATA.returns.find((item) => item.id === state.selectedId) || null;
        if (record) {
          content = buildReturnDetail(record);
        }
      }
    }

    if (!record) {
      state.selectedId = null;
      els.detailsBody.innerHTML = emptyDetail(meta);
      syncDrawer(false);
      return;
    }

    els.detailsBody.innerHTML = content;
    els.detailsBody.scrollTop = 0;
    syncDrawer(true);
  };

  const updateSelectedRowStyles = () => {
    els.tableBody.querySelectorAll("tr[data-id]").forEach((row) => {
      const selected = row.dataset.id === state.selectedId;
      row.classList.toggle("is-selected", selected);
      row.setAttribute("aria-selected", String(selected));
    });
  };

  const selectRow = (id) => {
    if (!getVisibleRows().some((row) => row.id === id)) return;
    state.selectedId = id;
    updateSelectedRowStyles();
    renderDetails();
  };

  const clearSelection = () => {
    const focusWasInDrawer = els.detailsPanel.contains(document.activeElement);
    state.selectedId = null;
    updateSelectedRowStyles();
    renderDetails();
    if (focusWasInDrawer) {
      document.getElementById(`tab-${state.tab}`)?.focus({ preventScroll: true });
    }
  };

  const renderAll = () => {
    renderTabs();
    renderKpis();
    renderToolbar();
    renderList();
    renderDetails();
  };

  const setTab = (tab, options = {}) => {
    if (!TAB_META[tab]) return;
    state.tab = tab;
    state.search = options.search || "";
    state.status = "all";
    state.supplier = options.supplier || "all";
    state.assignment = "all";
    state.selectedId = options.selectedId || null;
    state.checkedPartIds.clear();
    renderAll();
  };

  const applyFilters = () => {
    renderList();
    if (state.selectedId && !getVisibleRows().some((row) => row.id === state.selectedId)) {
      state.selectedId = null;
      renderDetails();
    }
  };

  const resetFilters = () => {
    state.search = "";
    state.status = "all";
    state.supplier = "all";
    state.assignment = "all";
    renderToolbar();
    renderList();
  };

  /* -----------------------------------------------------------------------
     Dialogul informativ pentru acțiunile din etapa următoare
     ----------------------------------------------------------------------- */
  const MODAL_COPY = {
    newInvoice: {
      title: "Factură nouă — disponibil în etapa 2",
      message: "Formularul de adăugare a unei facturi (furnizor, număr, dată, status document și rânduri de piese) va fi implementat în etapa următoare. Folosește butonul Factură nouă din antet."
    },
    fallback: {
      title: "Funcționalitate în pregătire",
      message: "Această acțiune va fi disponibilă într-o etapă următoare a modulului."
    }
  };

  const handleModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeInfoModal();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = Array.from(els.infoModal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const openInfoModal = (key) => {
    const copy = MODAL_COPY[key] || MODAL_COPY.fallback;
    state.lastFocused = document.activeElement;
    els.infoModalEyebrow.textContent = "Informații";
    els.infoModalTitle.textContent = copy.title;
    els.infoModalMessage.textContent = copy.message;
    els.infoModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleModalKeydown);
    window.requestAnimationFrame(() => els.infoModalOk.focus());
  };

  const closeInfoModal = () => {
    if (els.infoModal.hidden) return;
    els.infoModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleModalKeydown);
    if (state.lastFocused && document.contains(state.lastFocused)) {
      state.lastFocused.focus({ preventScroll: true });
    }
  };

  /* -----------------------------------------------------------------------
     Formularul de factură nouă
     ----------------------------------------------------------------------- */
  const lineField = (row, field) => row.querySelector(`[data-field="${field}"]`);
  const invoiceLineRows = () => [...els.invoiceLinesBody.querySelectorAll("tr[data-line-id]")];

  /* Data locală se recalculează la fiecare formular nou, inclusiv după miezul nopții. */
  const localInvoiceToday = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };

  /* Validarea folosește Number, dar payload-ul păstrează textul zecimal introdus/salvat. */
  const formNumberText = (value) => String(value ?? "").trim().replace(/\s+/g, "").replace(",", ".");
  const readFormNumber = (value) => {
    const clean = formNumberText(value);
    return clean ? Number(clean) : Number.NaN;
  };

  /* Implicitul nu rescrie valori existente, editări manuale (inclusiv golirea) sau alocări protejate. */
  const applyInvoiceDefaultPlate = () => {
    const plate = normalizePlate(els.invoiceDefaultPlate.value);
    els.invoiceDefaultPlate.value = plate;
    if (!plate || invoiceUi.hydrating) return;
    invoiceLineRows().forEach((row) => {
      const input = lineField(row, "plate");
      const original = row.dataset.partId ? partById(row.dataset.partId) : null;
      const protectedLine = original && (allocatedQty(original) > 0 || returnCommittedQty(original) > 0 || warehouseQty(original) > 0);
      if (!input.value && !row.dataset.plateEdited && !input.readOnly && !input.disabled && !protectedLine) input.value = plate;
    });
  };

  /* Linia facturii: net de achiziție, TVA și total DF calculat independent. */
  const invoiceLineRowHTML = () => {
    invoiceUi.lineSeq += 1;
    return `<tr data-line-id="invoice-line-${invoiceUi.lineSeq}">
      <td class="ep-line-no" data-label="Poziția"><span data-line-index>1</span></td>
      <td data-label="Denumire piesă *" data-field-cell="name">
        <input type="text" data-field="name" autocomplete="off" placeholder="ex. Disc frână față" required>
      </td>
      <td data-label="Cod piesă" data-field-cell="code">
        <input type="text" data-field="code" autocomplete="off" placeholder="opțional">
      </td>
      <td data-label="Cantitate *" data-field-cell="qty">
        <input type="number" data-field="qty" value="1" min="1" step="1" inputmode="numeric" required>
      </td>
      <td data-label="Preț unitar fără TVA *" data-field-cell="price">
        <input type="number" data-field="price" min="0.000001" step="any" inputmode="decimal" placeholder="0,00" required>
      </td>
      <td class="ep-line-vat" data-label="TVA"><strong data-line-vat>—</strong></td>
      <td data-label="TVA %" data-field-cell="vat">
        <input type="number" data-field="vat" value="21" min="0" max="100" step="0.01" inputmode="decimal">
      </td>
      <td data-label="Adaos" data-field-cell="markup">
        <input type="number" data-field="markup" value="${escapeHTML(String(defaultMarkup()))}" min="0.000001" step="any" inputmode="decimal" required>
      </td>
      <td data-label="Înmatriculare" data-field-cell="plate">
        <input type="text" data-field="plate" autocomplete="off" placeholder="ex. CT11AAA">
      </td>
      <td class="ep-line-total" data-label="Total DF cu TVA">
        <strong data-line-total>—</strong>
        <small>cu TVA</small>
      </td>
      <td class="ep-line-actions">
        <button type="button" class="ep-line-remove" data-remove-line aria-label="Elimină poziția">${ICONS.trash}</button>
      </td>
    </tr>`;
  };

  const updateInvoiceFormTotals = () => {
    const totals = { net: 0, vat: 0, gross: 0, dfNet: 0, dfGross: 0 };
    const rates = new Set();
    let complete = true;
    invoiceLineRows().forEach((row) => {
      const qty = readFormNumber(lineField(row, "qty").value);
      const price = readFormNumber(lineField(row, "price").value);
      const vatRaw = formNumberText(lineField(row, "vat").value);
      const vatRate = readFormNumber(vatRaw || DEFAULT_NEW_VAT_RATE);
      const markup = readFormNumber(lineField(row, "markup").value);
      const amounts = lineAmounts(formNumberText(lineField(row, "price").value), qty,
        vatRaw || DEFAULT_NEW_VAT_RATE,
        formNumberText(lineField(row, "markup").value));
      const valid = Number.isInteger(qty) && qty > 0 && price > 0 && vatRate >= 0 && vatRate <= 100 && markup > 0
        && (vatRaw || !row.dataset.aiVatMissing)
        && Object.values(amounts).every(Number.isFinite);
      if (!valid) complete = false;
      row.querySelector("[data-line-total]").textContent = valid ? formatMoney(amounts.dfGross) : "—";
      row.querySelector("[data-line-vat]").textContent = valid ? formatMoney(amounts.vat) : "—";
      if (valid) {
        Object.keys(totals).forEach((key) => { totals[key] += amounts[key]; });
        rates.add(vatRate);
      }
    });
    els.invoiceSubtotal.textContent = formatMoney(totals.net);
    els.invoiceVat.textContent = formatMoney(totals.vat);
    els.invoiceTotal.textContent = formatMoney(totals.gross);
    els.invoiceDfSubtotal.textContent = formatMoney(totals.dfNet);
    els.invoiceDfTotal.textContent = formatMoney(totals.dfGross);
    els.invoiceVatRateSummary.textContent = [...rates].sort((a, b) => a - b).map((rate) => `${formatVatPercent(rate)}%`).join(" + ")
      || (invoiceAi.applied && !complete ? "—" : "21%");
    return { totals, complete };
  };

  const renumberInvoiceLines = () => {
    const rows = invoiceLineRows();
    const fieldLabels = {
      name: "Denumire piesă",
      code: "Cod piesă",
      qty: "Cantitate",
      price: "Preț unitar fără TVA",
      markup: "Coeficient adaos",
      vat: "Cotă TVA",
      plate: "Număr înmatriculare"
    };

    rows.forEach((row, index) => {
      const lineNumber = row.querySelector("[data-line-index]");
      if (lineNumber) lineNumber.textContent = String(index + 1);

      row.querySelectorAll("[data-field]").forEach((input) => {
        input.setAttribute("aria-label", `${fieldLabels[input.dataset.field]} — poziția ${index + 1}`);
      });

      const removeButton = row.querySelector("[data-remove-line]");
      if (removeButton) {
        const original = row.dataset.partId ? partById(row.dataset.partId) : null;
        const reasons = original ? lineDeletionReasons(original) : [];
        removeButton.disabled = rows.length === 1 || reasons.length > 0;
        removeButton.title = rows.length === 1 ? "Factura trebuie să aibă cel puțin o poziție"
          : removeButton.disabled ? `Poziția nu poate fi eliminată: ${reasons.join(", ")}` : "Elimină poziția";
        removeButton.setAttribute("aria-label", `Elimină poziția ${index + 1}`);
      }
    });
  };

  const addInvoiceLine = (focus = false) => {
    els.invoiceLinesBody.insertAdjacentHTML("beforeend", invoiceLineRowHTML());
    const row = els.invoiceLinesBody.lastElementChild;
    row.dataset.partId = API.uuid();
    if (!invoiceUi.hydrating) {
      renumberInvoiceLines();
      updateInvoiceFormTotals();
      applyInvoiceDefaultPlate();
      const markupInput = lineField(row, "markup");
      markupInput.value = "";
      row.dataset.defaultLoading = "true";
      API.getDefaults().then((defaults) => {
        if (row.isConnected && !row.dataset.markupEdited) markupInput.value = defaults.coeficient_df;
      }).catch((error) => {
        if (row.isConnected && !row.dataset.markupEdited) showInvoiceErrors([error.message], null);
      }).finally(() => {
        delete row.dataset.defaultLoading;
        if (row.isConnected) updateInvoiceFormTotals();
      });
    }
    if (focus) lineField(row, "name")?.focus();
    return row;
  };

  const clearInvoiceErrorMessage = () => {
    els.invoiceFormError.hidden = true;
    els.invoiceFormError.innerHTML = "";
  };

  const clearInvoiceError = () => {
    clearInvoiceErrorMessage();
    els.invoiceNumberDuplicate.hidden = true;
    els.invoiceNumber.setCustomValidity("");
    els.invoiceForm.querySelectorAll(".is-invalid").forEach((field) => {
      field.classList.remove("is-invalid");
      field.removeAttribute("aria-invalid");
    });
  };

  /* Aceeași cheie furnizor/număr normalizat la verificarea timpurie și la salvare; editarea se exclude. */
  const findDuplicateInvoice = (supplierId, number) => {
    const key = invoiceNumberKey(number);
    return supplierId && key ? DATA.invoices.find((invoice) =>
      invoice.id !== invoiceUi.editingId && invoice.supplierId === supplierId && invoiceNumberKey(invoice.number) === key
    ) : null;
  };

  /* Avertizare lângă număr, fără mesaj de salvare eșuată și fără modificarea datelor introduse. */
  const updateInvoiceDuplicateFeedback = () => {
    const duplicate = findDuplicateInvoice(els.invoiceSupplier.value, els.invoiceNumber.value);
    const wasDuplicate = !els.invoiceNumberDuplicate.hidden;
    els.invoiceNumberDuplicate.hidden = !duplicate;
    els.invoiceNumber.setCustomValidity(duplicate ? els.invoiceNumberDuplicate.textContent : "");
    if (duplicate) {
      els.invoiceNumber.classList.add("is-invalid");
      els.invoiceNumber.setAttribute("aria-invalid", "true");
    } else if (wasDuplicate) {
      els.invoiceNumber.classList.remove("is-invalid");
      els.invoiceNumber.removeAttribute("aria-invalid");
    }
    return duplicate;
  };

  const setInvoiceDate = (iso) => {
    if (invoiceUi.datePicker) {
      invoiceUi.datePicker.setDate(iso || null, false, "Y-m-d");
      return;
    }
    if (els.invoiceDate) els.invoiceDate.value = iso ? formatDate(iso) : "";
  };

  const readInvoiceDate = () => {
    const altInput = invoiceUi.datePicker?.altInput;
    const raw = String(altInput ? altInput.value : els.invoiceDate?.value ?? "").trim();
    if (!raw) return { empty: true, valid: false, iso: "" };
    const iso = parseRomanianDate(raw) || (!altInput && isValidISODate(raw) ? raw : null);
    return { empty: false, valid: Boolean(iso), iso: iso || "" };
  };

  const showInvoiceErrors = (messages, firstInvalid = null) => {
    clearInvoiceErrorMessage();
    els.invoiceFormError.hidden = false;
    els.invoiceFormError.innerHTML = `<span aria-hidden="true">${ICONS.alert}</span>
      <div><strong>${API.pending ? "Salvarea necesită reverificare" : "Factura nu a fost salvată"}</strong><ul>${messages.map((message) => `<li>${escapeHTML(message)}</li>`).join("")}</ul></div>`;
    els.invoiceBody.scrollTop = 0;
    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.scrollIntoView({ block: "center", inline: "nearest" });
    }
  };

  const validateInvoiceDraft = () => {
    clearInvoiceError();
    const errors = [];
    const invalidFields = [];
    const addError = (message, field) => {
      errors.push(message);
      if (field && !invalidFields.includes(field)) invalidFields.push(field);
    };

    const supplier = supplierById(els.invoiceSupplier.value);
    if (!supplier) addError("Selectează furnizorul.", els.invoiceSupplier);

    const number = normalizeInvoiceNumber(els.invoiceNumber.value);
    els.invoiceNumber.value = number;
    const duplicate = updateInvoiceDuplicateFeedback();
    if (!number) {
      addError("Introdu numărul facturii.", els.invoiceNumber);
    } else if (supplier) {
      if (duplicate) {
        addError(`Factura ${number} există deja pentru ${supplier.name}.`, els.invoiceNumber);
      }
    }

    const dateState = readInvoiceDate();
    const dateField = invoiceUi.datePicker?.altInput || els.invoiceDate;
    const date = dateState.valid ? dateState.iso : "";
    if (dateState.empty) {
      els.invoiceDate.value = "";
      addError("Selectează data facturii.", dateField);
    } else if (!dateState.valid) {
      els.invoiceDate.value = "";
      addError("Data facturii nu este validă. Folosește formatul ZZ.LL.AAAA.", dateField);
    } else {
      setInvoiceDate(date);
    }

    if (invoiceUi.editingId && date) {
      const partIds = new Set(partsForInvoice(invoiceUi.editingId).map((part) => part.id));
      const dates = [
        ...DATA.returns.filter((item) => partIds.has(item.partId)).map((item) => item.requestedAt),
        ...DATA.warehouseTransfers.filter((item) => partIds.has(item.partId)).map((item) => item.localDate),
        ...DATA.dfImports.filter((item) => partIds.has(item.partId)).map((item) => item.createdAt.slice(0, 10))
      ];
      if (dates.some((linkedDate) => date > linkedDate)) addError("Data facturii nu poate fi ulterioară retururilor, transferurilor sau importurilor existente.", dateField);
    }

    const status = els.invoiceStatus.value;
    if (!INVOICE_STATUSES.includes(status)) {
      addError("Selectează statusul documentului.", els.invoiceStatus);
    }

    const rows = invoiceLineRows();
    if (!rows.length) addError("Adaugă cel puțin o poziție de piesă.", null);

    const lines = rows.map((row, index) => {
      const position = index + 1;
      const nameInput = lineField(row, "name");
      const codeInput = lineField(row, "code");
      const qtyInput = lineField(row, "qty");
      const priceInput = lineField(row, "price");
      const vatInput = lineField(row, "vat");
      const plateInput = lineField(row, "plate");
      const markupInput = lineField(row, "markup");

      const name = formatPartName(nameInput.value);
      nameInput.value = name;
      if (!name) addError(`Poziția ${position}: denumirea piesei este obligatorie.`, nameInput);

      const qty = readFormNumber(qtyInput.value);
      if (!Number.isInteger(qty) || qty <= 0) {
        addError(`Poziția ${position}: cantitatea trebuie să fie un număr întreg pozitiv.`, qtyInput);
      }

      const price = readFormNumber(priceInput.value);
      if (!Number.isFinite(price) || price <= 0) {
        addError(`Poziția ${position}: prețul unitar fără TVA trebuie să fie o sumă pozitivă.`, priceInput);
      }

      const vatRaw = String(vatInput.value ?? "").trim();
      const vatRate = vatRaw === "" ? DEFAULT_NEW_VAT_RATE : readFormNumber(vatRaw);
      // O cotă necitită de AI trebuie completată explicit, inclusiv pentru TVA 0%.
      if (!vatRaw && row.dataset.aiVatMissing) {
        addError(`Poziția ${position}: completează cota TVA de pe factură.`, vatInput);
      } else if (!Number.isFinite(vatRate) || vatRate < 0 || vatRate > 100) {
        addError(`Poziția ${position}: cota TVA trebuie să fie între 0 și 100.`, vatInput);
      }

      const markup = readFormNumber(markupInput.value);
      if (!Number.isFinite(markup) || markup <= 0) addError(`Poziția ${position}: coeficientul trebuie să fie pozitiv.`, markupInput);
      if (!Object.values(lineAmounts(price, qty, vatRate, markup)).every(Number.isFinite)) addError(`Poziția ${position}: valorile sunt prea mari.`, priceInput);
      const original = row.dataset.partId ? partById(row.dataset.partId) : null;
      /* Păstrăm identitatea și sursele folosite; doar cantitatea liberă poate fi redusă. */
      if (original && qty < original.qty - remainingQty(original)) addError(`Poziția ${position}: cantitatea este deja folosită.`, qtyInput);
      if (original && (allocatedQty(original) > 0 || returnCommittedQty(original) > 0 || warehouseQty(original) > 0) && normalizePlate(plateInput.value) !== normalizePlate(original.plate)) addError(`Poziția ${position}: folosește acțiunile de atribuire pentru a schimba mașina.`, plateInput);
      return {
        id: row.dataset.partId,
        name,
        code: codeInput.value.trim().toUpperCase(),
        qty,
        price: formNumberText(priceInput.value),
        markup: formNumberText(markupInput.value),
        vatRate: vatRaw === "" ? DEFAULT_NEW_VAT_RATE : formNumberText(vatInput.value),
        plate: normalizePlate(plateInput.value),
        note: original?.note || ""
      };
    });

    invalidFields.forEach((field) => {
      field.classList.add("is-invalid");
      field.setAttribute("aria-invalid", "true");
    });

    if (errors.length) {
      return { ok: false, errors, firstInvalid: invalidFields[0] || null };
    }

    return {
      ok: true,
      draft: {
        supplier,
        number,
        date,
        status,
        note: els.invoiceNotes.value.trim(),
        lines
      }
    };
  };

  /* Import AI în formular: selecția este locală, iar închiderea anulează cererea curentă. */
  const setInvoiceAiStatus = (message = "", isError = false) => {
    els.invoiceAiStatus.textContent = message;
    els.invoiceAiStatus.classList.toggle("is-error", isError);
  };

  /* Rândurile de atribuire sunt editabile doar între cererile de citire. */
  const syncInvoiceAiVehicles = () => {
    const loading = Boolean(invoiceAi.request);
    const rows = [...els.invoiceAiVehicles.children];
    els.invoiceAiAddVehicle.disabled = loading;
    rows.forEach((row) => {
      row.querySelectorAll("input").forEach((input) => { input.readOnly = loading; });
      row.querySelector("[data-ai-remove-vehicle]").disabled = loading;
    });
  };

  const addInvoiceAiVehicle = (focus = false) => {
    const row = els.invoiceAiVehicleTemplate.content.firstElementChild.cloneNode(true);
    els.invoiceAiVehicles.append(row);
    syncInvoiceAiVehicles();
    if (focus) row.querySelector("[data-ai-vehicle-plate]").focus();
  };

  const syncInvoiceAiControls = () => {
    const loading = Boolean(invoiceAi.request);
    els.invoiceAiRead.setAttribute("aria-busy", String(loading));
    els.invoiceAiChoose.disabled = loading;
    els.invoiceAiPlate.readOnly = loading;
    syncInvoiceAiVehicles();
    els.invoiceAiRead.disabled = loading || !invoiceAi.file;
    els.invoiceAiRead.textContent = loading ? "Se citește…" : "Citește și completează";
  };

  const clearInvoiceAiFile = () => {
    invoiceAi.file = null;
    els.invoiceAiImage.value = "";
    els.invoiceAiFile.textContent = invoiceAiFileHint;
  };

  const hideInvoiceAiPanel = () => {
    invoiceAi.request?.abort();
    invoiceAi.request = null;
    els.invoiceAiPanel.hidden = true;
    els.invoiceAiToggle.setAttribute("aria-expanded", "false");
    els.invoiceAiDrop.classList.remove("is-dragging");
    /* Deschiderea următoare pornește cu zona de atribuiri goală. */
    els.invoiceAiVehicles.replaceChildren();
    clearInvoiceAiFile();
    setInvoiceAiStatus();
    syncInvoiceAiControls();
  };

  const resetInvoiceAi = () => {
    hideInvoiceAiPanel();
    invoiceAi.applied = false;
    els.invoiceAiToggle.hidden = false;
    els.invoiceAiPlate.value = "";
    els.invoiceAiReview.hidden = true;
    els.invoiceAiReview.textContent = "";
    els.invoiceForm.querySelectorAll("[data-ai-review]").forEach((field) => field.removeAttribute("data-ai-review"));
  };

  const selectInvoiceAiImage = (files) => {
    if (invoiceAi.request || els.invoiceAiPanel.hidden) return;
    clearInvoiceAiFile();
    const [file] = files;
    if (files.length !== 1 || !file.size || !["image/jpeg", "image/png"].includes(file.type)) {
      setInvoiceAiStatus("Alege, trage sau lipește un singur fișier JPEG sau PNG.", true);
    } else if (file.size > 3_750_000) {
      setInvoiceAiStatus("Imaginea depășește limita de 3,75 MB.", true);
    } else {
      invoiceAi.file = file;
      els.invoiceAiFile.textContent = file.name || "Imagine selectată";
      setInvoiceAiStatus();
    }
    syncInvoiceAiControls();
  };

  /* Atribuirile folosesc pozițiile originale din răspuns și regulile HUB pentru numere auto. */
  const readInvoiceAiAssignments = () => {
    const rawDefault = els.invoiceAiPlate.value.trim();
    const defaultPlate = normalizePlate(rawDefault);
    if (rawDefault && !isValidAssignmentPlate(defaultPlate)) {
      throw new Error("Înmatricularea implicită nu este validă. Exemplu: CT11AAA.");
    }
    const positions = new Map();
    const duplicates = new Set();
    for (const [index, row] of [...els.invoiceAiVehicles.children].entries()) {
      const rawPlate = row.querySelector("[data-ai-vehicle-plate]").value.trim();
      const rawPositions = row.querySelector("[data-ai-vehicle-positions]").value.trim();
      if (!rawPlate && !rawPositions) continue;
      const plate = normalizePlate(rawPlate);
      if (!isValidAssignmentPlate(plate)) {
        throw new Error(`Mașina ${index + 1}: introdu o înmatriculare validă, de exemplu CT11AAA.`);
      }
      for (const value of rawPositions.split(",").map((part) => part.trim())) {
        const position = Number(value);
        if (!/^\d+$/.test(value) || !Number.isSafeInteger(position) || position < 1) {
          throw new Error(`Mașina ${index + 1}: introdu poziții întregi pozitive, separate prin virgule, de exemplu 1, 3, 4.`);
        }
        if (positions.has(position)) duplicates.add(position);
        positions.set(position, plate);
      }
    }
    if (duplicates.size) {
      throw new Error(`Poziții atribuite de mai multe ori: ${[...duplicates].sort((a, b) => a - b).join(", ")}.`);
    }
    return { defaultPlate, positions };
  };

  const hasInvoiceDraft = () => {
    const rows = invoiceLineRows();
    return invoiceAi.applied || els.invoiceSupplier.value || els.invoiceNumber.value.trim() ||
      els.invoiceNotes.value.trim() || els.invoiceDefaultPlate.value || els.invoiceStatus.value !== "În firmă" ||
      (invoiceUi.datePicker?.altInput || els.invoiceDate).value !== invoiceAi.initialDate ||
      rows.length !== 1 || rows.some((row) => row.dataset.markupEdited ||
        ["name", "code", "price", "plate"].some((field) => lineField(row, field).value) ||
        lineField(row, "qty").value !== "1" || lineField(row, "vat").value !== String(DEFAULT_NEW_VAT_RATE));
  };

  const matchInvoiceAiSupplier = (supplier, uncertain) => {
    const cui = uncertain.has("supplier.taxId") ? "" : supplierCuiKey(supplier.taxId);
    const nameKey = (name) => String(name ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("ro-RO");
    const name = uncertain.has("supplier.name") ? "" : nameKey(supplier.name);
    const byCui = cui ? DATA.suppliers.filter((item) => supplierCuiKey(item.cui) === cui) : [];
    if (byCui.length) return byCui.length === 1 ? byCui[0] : null;
    const byName = name ? DATA.suppliers.filter((item) => nameKey(item.name) === name &&
      (!cui || !item.cui || supplierCuiKey(item.cui) === cui)) : [];
    return byName.length === 1 ? byName[0] : null;
  };

  /* Completează câmpurile verificabile și evidențiază ce trebuie revăzut înainte de salvare. */
  const populateInvoiceFromAi = (invoice, { defaultPlate, positions }) => {
    const uncertain = new Set(invoice.uncertainFields);
    const warnings = [];
    const reviewField = (field, needsReview) => field.toggleAttribute("data-ai-review", Boolean(needsReview));
    const supplier = matchInvoiceAiSupplier(invoice.supplier, uncertain);
    els.invoiceSupplier.value = supplier?.id || "";
    reviewField(els.invoiceSupplier, !supplier);
    if (!supplier) warnings.push(invoice.supplier.name
      ? `Selectează furnizorul citit: ${invoice.supplier.name}.` : "Selectează furnizorul.");
    els.invoiceNumber.value = normalizeInvoiceNumber(invoice.header.invoiceNumber);
    setInvoiceDate(invoice.header.invoiceDate);
    const numberReview = !invoice.header.invoiceNumber || uncertain.has("header.invoiceNumber");
    const dateReview = !invoice.header.invoiceDate || uncertain.has("header.invoiceDate");
    reviewField(els.invoiceNumber, numberReview);
    reviewField(invoiceUi.datePicker?.altInput || els.invoiceDate, dateReview);
    if (numberReview || dateReview) warnings.push("Verifică numărul și data facturii.");
    els.invoiceDefaultPlate.value = defaultPlate;

    const fields = { name: "description", code: "partCode", qty: "quantity", price: "netUnitPriceAfterDiscount", vat: "vatRate" };
    const reviewPositions = [];
    els.invoiceLinesBody.replaceChildren();
    invoiceAi.applied = true;
    invoiceUi.hydrating = true;
    try {
      invoice.lines.forEach((line) => {
        const row = addInvoiceLine();
        let lineNeedsReview = false;
        Object.entries(fields).forEach(([field, key]) => {
          const input = lineField(row, field);
          input.value = line[key] ?? "";
          const value = Number(input.value);
          const needsReview = !input.value || uncertain.has(`lines.${line.position}.${key}`) ||
            (field === "qty" && (!Number.isInteger(value) || value <= 0)) ||
            (field === "price" && value <= 0);
          reviewField(input, needsReview);
          if (needsReview) lineNeedsReview = true;
        });
        if (!lineField(row, "vat").value) row.dataset.aiVatMissing = "true";
        if (positions.has(line.position)) {
          lineField(row, "plate").value = positions.get(line.position);
          row.dataset.plateEdited = "true";
        }
        if (lineNeedsReview) reviewPositions.push(line.position);
      });
    } finally {
      invoiceUi.hydrating = false;
    }
    applyInvoiceDefaultPlate();
    renumberInvoiceLines();
    const { totals, complete } = updateInvoiceFormTotals();
    clearInvoiceError();
    updateInvoiceDuplicateFeedback();

    if (reviewPositions.length) warnings.push(`Valori lipsă sau incerte la pozițiile ${reviewPositions.join(", ")}.`);
    if (invoice.header.currency !== "RON" || uncertain.has("header.currency")) {
      warnings.push("Verifică moneda facturii. HUB afișează sumele în lei.");
    } else if (complete) {
      const labels = { net: "net", vat: "TVA", gross: "brut" };
      const differences = Object.keys(labels).filter((key) => invoice.printedTotals[key] !== null &&
        !uncertain.has(`printedTotals.${key}`) &&
        Math.round(totals[key] * 100) !== Math.round(Number(invoice.printedTotals[key]) * 100));
      if (differences.length) warnings.push(`Diferă de totalurile tipărite: ${differences.map((key) => labels[key]).join(", ")}.`);
    }
    if (Object.keys(invoice.printedTotals).some((key) => uncertain.has(`printedTotals.${key}`))) {
      warnings.push("Unele totaluri tipărite trebuie verificate pe factură.");
    }
    els.invoiceAiReview.textContent = ["Verifică datele citite cu AI înainte de salvare.", ...warnings].join(" ");
    els.invoiceAiReview.hidden = false;
  };

  /* Citește sesiunea HUB și transmite exclusiv fișierul, conform contractului endpointului. */
  const readInvoiceWithAi = async () => {
    if (invoiceAi.request || !invoiceAi.file || invoiceUi.editingId || invoiceUi.saving ||
        !API.profile || API.busy || API.stale || API.pending) return;
    let assignments;
    try {
      assignments = readInvoiceAiAssignments();
    } catch (error) {
      setInvoiceAiStatus(error.message, true);
      return;
    }

    const request = new AbortController();
    const profileId = API.profile.id;
    const recordId = invoiceUi.recordId;
    const body = new FormData();
    body.append("image", invoiceAi.file);
    invoiceAi.request = request;
    syncInvoiceAiControls();
    setInvoiceAiStatus("Se citește imaginea…");
    try {
      const { data: { session } = {}, error } = await supabaseClient.auth.getSession();
      if (request.signal.aborted) return;
      if (error || !session?.access_token || session.user?.id !== profileId) {
        setInvoiceAiStatus("Sesiunea HUB a expirat. Autentifică-te din nou.", true);
        return;
      }
      const response = await fetch("/api/invoice-extract", {
        method: "POST", headers: { Authorization: `Bearer ${session.access_token}` },
        body, signal: request.signal, redirect: "error"
      });
      const result = await response.json().catch(() => null);
      if (request.signal.aborted || invoiceUi.recordId !== recordId || API.profile?.id !== profileId) return;
      if (invoiceUi.saving || API.busy || API.stale || API.pending) {
        setInvoiceAiStatus("Rezultatul AI nu a fost aplicat. Verifică starea formularului și reîncearcă.", true);
        return;
      }
      if (!response.ok) {
        const fallback = response.status === 413 ? "Imaginea sau cererea depășește limita de upload."
          : response.status === 404 ? "Citirea AI este indisponibilă în acest mediu."
          : "Citirea imaginii a eșuat. Încearcă din nou.";
        const message = result?.error?.message;
        setInvoiceAiStatus(typeof message === "string" && message.length <= 300 ? message : fallback, true);
        return;
      }
      const invoice = result?.invoice;
      if (!invoice?.header || !invoice.supplier || !invoice.printedTotals || !Array.isArray(invoice.uncertainFields) ||
          !Array.isArray(invoice.lines) || !invoice.lines.length ||
          invoice.lines.some((line, index) => line?.position !== index + 1)) {
        setInvoiceAiStatus("Răspunsul AI este incomplet. Formularul nu a fost actualizat.", true);
        return;
      }
      const outOfRange = [...assignments.positions.keys()].filter((position) => position > invoice.lines.length);
      if (outOfRange.length) {
        setInvoiceAiStatus(`Factura citită are ${invoice.lines.length} poziții. Poziții în afara intervalului: ${outOfRange.sort((a, b) => a - b).join(", ")}.`, true);
        return;
      }
      if (hasInvoiceDraft() && !window.confirm("Înlocuiești datele și pozițiile deja introduse cu rezultatul citirii AI?")) {
        setInvoiceAiStatus("Datele introduse au fost păstrate.");
        return;
      }
      populateInvoiceFromAi(invoice, assignments);
      hideInvoiceAiPanel();
      els.invoiceAiToggle.focus({ preventScroll: true });
    } catch {
      if (!request.signal.aborted) setInvoiceAiStatus("Citirea imaginii a eșuat. Verifică conexiunea și încearcă din nou.", true);
    } finally {
      if (invoiceAi.request === request) {
        invoiceAi.request = null;
        syncInvoiceAiControls();
      }
    }
  };

  const resetInvoiceForm = () => {
    if (!els.invoiceForm) return;
    resetInvoiceAi();
    invoiceUi.editingId = null;
    invoiceUi.recordId = API.uuid();
    invoiceUi.expectedRevision = 0;
    document.getElementById("invoiceModalTitle").textContent = "Adaugă factură furnizor";
    els.invoiceForm.reset();
    setSelectOptions(els.invoiceSupplier, [
      { value: "", label: "Alege furnizorul" },
      ...DATA.suppliers.map((supplier) => ({ value: supplier.id, label: supplier.name }))
    ], "");
    setInvoiceDate(localInvoiceToday());
    invoiceAi.initialDate = (invoiceUi.datePicker?.altInput || els.invoiceDate).value;
    els.invoiceStatus.value = "În firmă";
    els.invoiceNumber.value = "";
    els.invoiceNotes.value = "";
    els.invoiceLinesBody.innerHTML = "";
    invoiceUi.lineSeq = 0;
    addInvoiceLine(false);
    clearInvoiceError();
    updateInvoiceFormTotals();
    els.invoiceBody.scrollTop = 0;
  };

  const handleInvoiceModalKeydown = (event) => {
    if (event.key === "Escape") {
      if (invoiceUi.datePicker && (invoiceUi.datePicker.isOpen || event.target.closest?.(".flatpickr-calendar"))) {
        event.preventDefault();
        invoiceUi.datePicker.close();
        return;
      }
      event.preventDefault();
      closeInvoiceModal();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = Array.from(els.invoiceModal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const openInvoiceModal = (trigger = document.activeElement) => {
    if (!els.invoiceModal.hidden) return;
    closeDrawer();
    invoiceUi.trigger = trigger && typeof trigger.focus === "function" ? trigger : document.activeElement;
    resetInvoiceForm();
    els.invoiceModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleInvoiceModalKeydown);
    /* Focalizarea inițială nu fură focusul unui câmp deja ales de utilizator. */
    window.requestAnimationFrame(() => {
      if (!els.invoiceModal.hidden && !els.invoiceModal.contains(document.activeElement)) els.invoiceSupplier.focus({ preventScroll: true });
    });
  };

  const closeInvoiceModal = ({ restoreFocus = true } = {}) => {
    if (invoiceUi.saving) return;
    if (els.invoiceModal.hidden) return;
    resetInvoiceAi();
    if (invoiceUi.datePicker) invoiceUi.datePicker.close();
    els.invoiceModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleInvoiceModalKeydown);
    invoiceUi.saving = false;
    els.invoiceSave.disabled = false;
    els.invoiceSave.textContent = "Salvează factura";
    if (restoreFocus && invoiceUi.trigger && document.contains(invoiceUi.trigger)) {
      invoiceUi.trigger.focus({ preventScroll: true });
    }
  };

  /* Editare din registrul HUB: ID-urile/alocările/retururile/importurile rămân stabile. */
  const openEditInvoice = (id, trigger) => {
    const invoice = invoiceById(id);
    if (!invoice) return;
    openInvoiceModal(trigger);
    invoiceUi.editingId = id;
    els.invoiceAiToggle.hidden = true;
    invoiceUi.recordId = id;
    invoiceUi.expectedRevision = invoice.revision;
    document.getElementById("invoiceModalTitle").textContent = "Editează factura furnizor";
    els.invoiceSupplier.value = invoice.supplierId;
    els.invoiceNumber.value = invoice.number;
    setInvoiceDate(invoice.date);
    els.invoiceStatus.value = invoice.status;
    els.invoiceNotes.value = invoice.note || "";
    els.invoiceLinesBody.innerHTML = "";
    invoiceUi.hydrating = true;
    partsForInvoice(id).forEach((part) => {
      const row = addInvoiceLine();
      row.dataset.partId = part.id;
      const values = { name: part.name, code: part.code, qty: part.qty, price: partNetPrice(part), vat: partVatPercent(part), markup: partMarkup(part), plate: part.plate || "" };
      Object.entries(values).forEach(([key, value]) => { lineField(row, key).value = value; });
      lineField(row, "plate").readOnly = allocatedQty(part) > 0 || returnCommittedQty(part) > 0 || warehouseQty(part) > 0;
    });
    invoiceUi.hydrating = false;
    renumberInvoiceLines();
    updateInvoiceFormTotals();
  };
  /* Factura rămâne în formular până la confirmarea RPC; nicio mutație optimistă în registru. */
  const saveInvoice = async (event) => {
    event.preventDefault();
    if (invoiceUi.saving) return;
    const validation = validateInvoiceDraft();
    if (!validation.ok) { showInvoiceErrors(validation.errors, validation.firstInvalid); return; }
    const d = validation.draft;
    const payload = {
      id: invoiceUi.recordId, expected_revision: invoiceUi.expectedRevision,
      furnizor_id: d.supplier.id, numar: d.number, data_factura: d.date,
      status_document: d.status, observatii: d.note,
      lines: d.lines.map((l) => ({
        id: l.id, denumire: l.name, cod_piesa: l.code, cantitate: l.qty,
        pret_achizitie_net: l.price, tva_proc: l.vatRate, coeficient_df: l.markup,
        nr_inmatriculare: l.plate || "", observatii: l.note
      }))
    };
    invoiceUi.saving = true; els.invoiceSave.disabled = true; els.invoiceSave.textContent = "Se salvează…";
    try {
      const result = await API.write("ep_save_invoice", payload);
      invoiceUi.saving = false;
      closeInvoiceModal({ restoreFocus: false });
      setTab("invoices", { selectedId: result.id });
      showToast("Factură salvată", `Factura ${d.number} este salvată în HUB.`);
    } catch (error) {
      invoiceUi.saving = false;
      showInvoiceErrors([error.message], null);
    } finally {
      els.invoiceSave.disabled = false; els.invoiceSave.textContent = "Salvează factura";
    }
  };

  const showToast = (title, message) => {
    window.clearTimeout(invoiceUi.toastTimer);
    els.successToastTitle.textContent = title;
    els.successToastMessage.textContent = message;
    els.successToast.hidden = false;
    invoiceUi.toastTimer = window.setTimeout(() => {
      els.successToast.hidden = true;
    }, 5200);
  };

  /* Confirmăm exact factura selectată; registrul se schimbă numai după răspunsul backendului. */
  let invoiceDeletionBusy = false;
  const deleteInvoice = async (id) => {
    if (invoiceDeletionBusy || API.busy) return;
    const errorBox = document.getElementById("invoiceDeleteError");
    const explain = (message) => {
      if (errorBox?.isConnected) { errorBox.hidden = false; errorBox.textContent = message; }
      else showToast("Factura nu a fost ștearsă", message);
    };
    if (API.pending || API.stale) { explain("Actualizează registrul sau reverifică operația anterioară înainte de ștergere."); return; }
    const invoice = invoiceById(id);
    if (!invoice) return;
    const parts = partsForInvoice(id);
    const reasons = parts.flatMap(part => lineDeletionReasons(part).map(reason => `${part.name}: ${reason}`));
    if (reasons.length) { explain(`Factura nu poate fi ștearsă. ${reasons.join("; ")}. Rezolvă manual operațiile eligibile înainte de ștergere.`); return; }
    const revision = invoice.revision;
    if (!window.confirm(`Ștergi factura ${invoice.number} și toate cele ${parts.length} poziții? Ștergerea este definitivă; istoricul se păstrează în audit.`)) return;
    invoiceDeletionBusy = true;
    try {
      const result = await API.write("ep_delete_invoice", {id,expected_revision:revision});
      setTab("invoices", {selectedId:null});
      showToast("Factură ștearsă", result.refreshed ? `Factura ${invoice.number} și pozițiile ei au fost șterse.` : "Ștergerea este confirmată. Actualizează registrul pentru a vedea listele curente.");
    } catch (error) { explain(error.message); }
    finally { invoiceDeletionBusy = false; }
  };

  /* -----------------------------------------------------------------------
     Formularul de adăugare / editare a furnizorului
     ----------------------------------------------------------------------- */
  const supplierBankRows = () => [...els.supplierBankList.querySelectorAll("[data-bank-row]")];

  const supplierBankRowHTML = (account = {}) => {
    supplierUi.bankSeq += 1;
    const seq = supplierUi.bankSeq;
    return `<div class="ep-bank-row" data-bank-row data-bank-id="${escapeHTML(account.id || API.uuid())}">
      <label class="ep-field" for="supplierBankIban${seq}">
        <span>IBAN</span>
        <input type="text" id="supplierBankIban${seq}" data-bank-field="iban" data-normalize="iban" data-trim autocomplete="off" maxlength="60" placeholder="RO49 AAAA ..." value="${escapeHTML(normalizeSupplierIban(account.iban))}">
      </label>
      <label class="ep-field" for="supplierBankName${seq}">
        <span>Bancă <small>opțional</small></span>
        <input type="text" id="supplierBankName${seq}" data-bank-field="bank" data-trim autocomplete="off" maxlength="120" placeholder="ex. Banca Transilvania" value="${escapeHTML(account.bank || "")}">
      </label>
      <button type="button" class="ep-line-remove ep-bank-remove" data-remove-bank aria-label="Elimină contul bancar" title="Elimină contul bancar">${ICONS.trash}</button>
    </div>`;
  };

  const renumberSupplierBanks = () => {
    const rows = supplierBankRows();
    rows.forEach((row, index) => {
      const iban = row.querySelector('[data-bank-field="iban"]');
      const bank = row.querySelector('[data-bank-field="bank"]');
      const remove = row.querySelector("[data-remove-bank]");
      const label = `contul bancar ${index + 1}`;
      if (iban) iban.setAttribute("aria-label", `IBAN ${label}`);
      if (bank) bank.setAttribute("aria-label", `Bancă ${label}`);
      if (remove) {
        remove.setAttribute("aria-label", `Elimină ${label}`);
        remove.title = `Elimină ${label}`;
      }
    });
    if (els.supplierBankEmpty) els.supplierBankEmpty.hidden = rows.length > 0;
  };

  const addSupplierBankRow = (account = {}, focus = false) => {
    els.supplierBankList.insertAdjacentHTML("beforeend", supplierBankRowHTML(account));
    renumberSupplierBanks();
    const row = supplierBankRows().at(-1);
    if (focus) row?.querySelector('[data-bank-field="iban"]')?.focus();
    return row;
  };

  const clearSupplierErrorMessage = () => {
    els.supplierFormError.hidden = true;
    els.supplierFormError.innerHTML = "";
  };

  const clearSupplierError = () => {
    clearSupplierErrorMessage();
    els.supplierForm.querySelectorAll(".is-invalid").forEach((field) => {
      field.classList.remove("is-invalid");
      field.removeAttribute("aria-invalid");
    });
  };

  const showSupplierErrors = (messages, firstInvalid = null) => {
    clearSupplierErrorMessage();
    els.supplierFormError.hidden = false;
    els.supplierFormError.innerHTML = `<span aria-hidden="true">${ICONS.alert}</span>
      <div><strong>${API.pending ? "Salvarea necesită reverificare" : "Furnizorul nu a fost salvat"}</strong><ul>${messages.map((message) => `<li>${escapeHTML(message)}</li>`).join("")}</ul></div>`;
    els.supplierBody.scrollTop = 0;
    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.scrollIntoView({ block: "center", inline: "nearest" });
    }
  };

  const validateSupplierDraft = () => {
    clearSupplierError();
    const errors = [];
    const invalidFields = [];
    const addError = (message, field) => {
      errors.push(message);
      if (field && !invalidFields.includes(field)) invalidFields.push(field);
    };
    const readField = (input, normalizer = null) => {
      const trimmed = String(input?.value ?? "").trim();
      const value = normalizer ? normalizer(trimmed) : trimmed;
      if (input) input.value = value;
      return value;
    };

    const name = readField(els.supplierName);
    if (!name) addError("Denumirea furnizorului este obligatorie.", els.supplierName);

    const cui = readField(els.supplierCui, normalizeSupplierCui);
    if (cui) {
      const duplicate = DATA.suppliers.find((supplier) =>
        supplier.id !== supplierUi.editingId && supplierCuiKey(supplier.cui) === supplierCuiKey(cui)
      );
      if (duplicate) {
        addError(`CUI ${cui} este deja folosit de furnizorul ${duplicate.name}.`, els.supplierCui);
      }
    }

    const email = readField(els.supplierEmail);
    if (email && !isValidSupplierEmail(email)) {
      addError("Introdu o adresă de email validă.", els.supplierEmail);
    }

    const bankAccounts = supplierBankRows().map((row, index) => {
      const ibanInput = row.querySelector('[data-bank-field="iban"]');
      const bankInput = row.querySelector('[data-bank-field="bank"]');
      const iban = readField(ibanInput, normalizeSupplierIban);
      const bank = readField(bankInput);
      if (bank && !iban) {
        addError(`Contul bancar ${index + 1}: completează IBAN-ul.`, ibanInput);
      }
      return { id: row.dataset.bankId, iban, bank };
    }).filter((account) => account.iban || account.bank);

    const draft = {
      name,
      cui,
      regCom: readField(els.supplierRegCom, normalizeSupplierRegCom),
      contact: readField(els.supplierContact),
      city: readField(els.supplierCity),
      phone: readField(els.supplierPhone),
      email,
      address: readField(els.supplierAddress),
      notes: readField(els.supplierNotes),
      bankAccounts,
      iban: bankAccounts[0]?.iban || ""
    };

    invalidFields.forEach((field) => {
      field.classList.add("is-invalid");
      field.setAttribute("aria-invalid", "true");
    });

    if (errors.length) {
      return { ok: false, errors, firstInvalid: invalidFields[0] || null };
    }
    return { ok: true, draft };
  };

  const resetSupplierForm = (supplier = null) => {
    if (!els.supplierForm) return;
    els.supplierForm.reset();
    supplierUi.bankSeq = 0;
    els.supplierName.value = supplier?.name || "";
    els.supplierCui.value = normalizeSupplierCui(supplier?.cui);
    els.supplierRegCom.value = normalizeSupplierRegCom(supplier?.regCom);
    els.supplierContact.value = supplier?.contact || "";
    els.supplierCity.value = supplier?.city || "";
    els.supplierPhone.value = supplier?.phone || "";
    els.supplierEmail.value = supplier?.email || "";
    els.supplierAddress.value = supplier?.address || "";
    els.supplierNotes.value = supplier?.notes || "";
    els.supplierBankList.innerHTML = "";
    const accounts = supplier ? supplierBankAccounts(supplier) : [];
    if (accounts.length) {
      accounts.forEach((account) => addSupplierBankRow(account));
    } else {
      addSupplierBankRow();
    }
    renumberSupplierBanks();
    clearSupplierError();
    els.supplierBody.scrollTop = 0;
  };

  const openSupplierModal = (supplier = null, trigger = document.activeElement) => {
    if (!els.supplierModal.hidden) return;
    supplierUi.trigger = trigger && typeof trigger.focus === "function" ? trigger : document.activeElement;
    supplierUi.editingId = supplier?.id || null;
    supplierUi.recordId = supplier?.id || API.uuid();
    supplierUi.expectedRevision = supplier?.revision || 0;
    const isEdit = Boolean(supplier);
    els.supplierModalEyebrow.textContent = isEdit ? "Editare furnizor" : "Furnizor nou";
    els.supplierModalTitle.textContent = isEdit ? "Editează furnizorul" : "Adaugă furnizor";
    els.supplierModalNote.textContent = isEdit
      ? `Actualizezi datele pentru ${supplier.name}.`
      : "Completează datele firmei.";
    els.supplierSave.textContent = isEdit ? "Salvează modificările" : "Salvează furnizorul";
    els.supplierSave.disabled = false;
    supplierUi.saving = false;
    resetSupplierForm(supplier);
    els.supplierModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleSupplierModalKeydown);
    /* Focalizarea inițială nu fură focusul unui câmp deja ales de utilizator. */
    window.requestAnimationFrame(() => {
      if (!els.supplierModal.hidden && !els.supplierModal.contains(document.activeElement)) els.supplierName.focus({ preventScroll: true });
    });
  };

  const closeSupplierModal = ({ restoreFocus = true } = {}) => {
    if (supplierUi.saving) return;
    if (els.supplierModal.hidden) return;
    els.supplierModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleSupplierModalKeydown);
    supplierUi.saving = false;
    supplierUi.editingId = null;
    els.supplierSave.disabled = false;
    els.supplierSave.textContent = "Salvează furnizorul";
    if (restoreFocus && supplierUi.trigger && document.contains(supplierUi.trigger)) {
      supplierUi.trigger.focus({ preventScroll: true });
    }
    supplierUi.trigger = null;
  };

  const handleSupplierModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSupplierModal();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = Array.from(els.supplierModal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  /* Furnizorul și IBAN-urile sunt salvate împreună, cu revizia de la deschiderea formularului. */
  const saveSupplier = async (event) => {
    event.preventDefault();
    if (supplierUi.saving) return;
    const v = validateSupplierDraft();
    if (!v.ok) { showSupplierErrors(v.errors, v.firstInvalid); return; }
    const d = v.draft;
    const payload = { id: supplierUi.recordId, expected_revision: supplierUi.expectedRevision,
      denumire: d.name, cui: d.cui, registru_comert: d.regCom, persoana_contact: d.contact,
      oras: d.city, adresa: d.address, telefon: d.phone, email: d.email, observatii: d.notes,
      conturi: d.bankAccounts.map((a) => ({ id: a.id, iban: a.iban, banca: a.bank })) };
    supplierUi.saving = true; els.supplierSave.disabled = true; els.supplierSave.textContent = "Se salvează…";
    try {
      const r = await API.write("ep_save_supplier", payload);
      supplierUi.saving = false; closeSupplierModal({ restoreFocus: false });
      setTab("suppliers", { selectedId: r.id });
      showToast("Furnizor salvat", d.name);
    } catch (error) { supplierUi.saving = false; showSupplierErrors([error.message], null); }
    finally { els.supplierSave.disabled = false; els.supplierSave.textContent = "Salvează furnizorul"; }
  };

  const assignmentPartRow = (part, index) => {
    const invoice = invoiceById(part.invoiceId);
    return `<div class="ep-assignment-row">
      <span class="ep-assignment-row-index">${index + 1}</span>
      <div class="ep-assignment-row-main">
        <strong>${escapeHTML(part.name)}</strong>
        <small>${escapeHTML(part.code || "—")} · ${escapeHTML(invoice?.number || "—")}</small>
      </div>
      <div class="ep-assignment-row-meta">
        <strong>Total: ${part.qty} buc.</strong>
        <small>Alocate: ${allocatedQty(part)} buc. · Rămase: ${remainingQty(part)} buc.</small>
        ${assignmentUi.source === "bulk" ? `<strong>Se atribuie: ${remainingQty(part)} buc.</strong>` : ""}
      </div>
    </div>`;
  };

  const syncAssignmentVehicleModel = () => {
    const plate = normalizePlate(els.assignmentPlate.value);
    els.assignmentPlate.value = plate;
    const models = new Map();
    if (plate) {
      DATA.parts.forEach((part) => {
        allocationsForPart(part).forEach((allocation) => {
          if (normalizePlate(allocation.plate) !== plate) return;
          const model = String(allocation.model || "").trim();
          const key = model.replace(/\s+/g, " ").toLocaleLowerCase("ro-RO");
          if (key && !models.has(key)) models.set(key, model);
        });
      });
    }

    /* Schimbarea numărului înlocuiește numai modelul automat; editarea manuală rămâne. */
    if (plate !== assignmentUi.modelPlate) {
      assignmentUi.modelLookupVersion++;
      assignmentUi.modelLookupPromise = null;
      if (!assignmentUi.modelManual) {
        assignmentUi.modelAutoValue = models.size === 1 ? [...models.values()][0] : "";
        els.assignmentModel.value = assignmentUi.modelAutoValue;
      }
      assignmentUi.modelPlate = plate;
    }
    els.assignmentModelWarning.hidden = models.size < 2;
    els.assignmentModelWarning.textContent = models.size > 1
      ? `În registrul HUB există modele diferite pentru ${plate}: ${[...models.values()].join(" / ")}. Nu se alege automat un model. Verifică modelul înainte de confirmare; câmpul rămâne opțional.`
      : "";
  };

  /* Preia modelul din 'clienti_vehicule' la ieșirea din câmp, cu RLS-ul sesiunii HUB.
     Alocările EP rămân fallback; răspunsurile întârziate nu înlocuiesc editări manuale. */
  const lookupAssignmentVehicleModel = () => {
    syncAssignmentVehicleModel();
    const plate = assignmentUi.modelPlate;
    if (!isValidAssignmentPlate(plate) || assignmentUi.modelManual) return Promise.resolve();
    if (assignmentUi.modelLookupPromise) return assignmentUi.modelLookupPromise;
    const version = assignmentUi.modelLookupVersion;
    const current = () => version === assignmentUi.modelLookupVersion
      && normalizePlate(els.assignmentPlate.value) === plate && !els.assignmentModal.hidden
      && !assignmentUi.saving && !assignmentUi.modelManual;
    const promise = (async () => {
      try {
        const { data, error } = await supabaseClient.from("clienti_vehicule")
          .select("marca_model").eq("nr_inmatriculare", plate).limit(2);
        if (error) throw error;
        if (!current()) return;
        const model = data?.length === 1 ? String(data[0].marca_model || "").trim() : "";
        if (model && els.assignmentModel.value === assignmentUi.modelAutoValue) {
          els.assignmentModel.value = assignmentUi.modelAutoValue = model;
          els.assignmentModelWarning.hidden = true;
          els.assignmentModelWarning.textContent = "";
        }
      } catch (_) {
        if (!current()) return;
        els.assignmentModelWarning.hidden = false;
        els.assignmentModelWarning.textContent = "Modelul din fișa vehiculului nu a putut fi citit. Verifică modelul; completarea din alocările EP și editarea manuală rămân disponibile.";
      }
    })();
    assignmentUi.modelLookupPromise = promise;
    promise.finally(() => {
      if (assignmentUi.modelLookupPromise === promise) assignmentUi.modelLookupPromise = null;
    });
    return promise;
  };

  const updateAssignmentQuantityPreview = () => {
    const parts = assignmentUi.partIds.map(partById).filter(Boolean);
    if (assignmentUi.source === "bulk") {
      els.assignmentQuantityPreview.textContent = `${parts.reduce((sum, part) => sum + remainingQty(part), 0)} buc. rămase vor fi alocate, din ${parts.length} poziții. Alocările existente se păstrează.`;
      return;
    }
    const part = parts[0];
    const qty = Number(els.assignmentQty.value);
    const capacity = part ? allocationCapacity(part, assignmentUi.mode, assignmentUi.allocationIndex) : 0;
    els.assignmentQuantityPreview.textContent = Number.isInteger(qty) && qty > 0 && qty <= capacity
      ? `${qty} buc. în această alocare · ${capacity - qty} buc. vor rămâne nealocate.`
      : `Cantitate cerută: ${els.assignmentQty.value || "necompletată"} buc.; disponibilă: ${capacity} buc. Introdu un număr întreg între 1 și ${capacity} buc.`;
  };

  const renderAssignmentModal = () => {
    const parts = assignmentUi.partIds.map(partById).filter(Boolean).sort(partSort);
    const isReassign = assignmentUi.mode === "reassign";
    const countLabel = `${parts.length} ${parts.length === 1 ? "poziție" : "poziții"}`;
    const currentAllocation = isReassign ? allocationsForPart(parts[0])[assignmentUi.allocationIndex] : null;
    const currentPlate = currentAllocation?.plate || "";

    els.assignmentModalEyebrow.textContent = isReassign ? "Corectare atribuire" : "Atribuire mașină";
    els.assignmentModalTitle.textContent = isReassign ? "Corectează alocarea" : "Atribuie mașină";
    els.assignmentModalNote.textContent = isReassign
      ? "Modifici doar alocarea selectată."
      : "Alege cantitatea și mașina.";
    els.assignmentCount.textContent = countLabel;
    els.assignmentPartsList.innerHTML = parts.map(assignmentPartRow).join("");
    els.assignmentSave.textContent = isReassign ? "Salvează corectarea" : "Confirmă atribuirea";
    els.assignmentReset.hidden = !isReassign;
    els.assignmentReset.disabled = false;
    els.assignmentPlate.value = currentPlate;
    assignmentUi.modelPlate = null;
    assignmentUi.modelManual = false;
    assignmentUi.modelAutoValue = "";
    syncAssignmentVehicleModel();
    if (currentAllocation) {
      els.assignmentModel.value = currentAllocation.model || "";
      assignmentUi.modelAutoValue = els.assignmentModel.value;
      assignmentUi.modelManual = Boolean(els.assignmentModel.value.trim());
    }
    const isBulk = assignmentUi.source === "bulk";
    els.assignmentQtyField.hidden = isBulk;
    els.assignmentQty.disabled = isBulk;
    els.assignmentQty.max = String(allocationCapacity(parts[0], assignmentUi.mode, assignmentUi.allocationIndex));
    els.assignmentQty.value = String(currentAllocation?.qty ?? (isBulk ? remainingQty(parts[0]) : 1));
    els.assignmentSummaryNote.textContent = isBulk
      ? "Se atribuie cantitatea rămasă din fiecare poziție, indicată mai jos."
      : "Cantitățile sunt exprimate în bucăți; linia facturii nu se împarte.";
    els.assignmentSummaryNote.hidden = !isBulk;
    updateAssignmentQuantityPreview();
    els.assignmentModeNote.classList.toggle("is-warning", isReassign);
    els.assignmentModeNote.hidden = !isReassign && !isBulk;
    els.assignmentModeNote.innerHTML = isReassign
      ? `${ICONS.alert}<span>Corectezi alocarea de <b>${currentAllocation.qty} buc.</b> pentru <b>${escapeHTML(currentPlate)}</b>. Poți folosi și cantitatea încă nealocată; celelalte alocări nu se schimbă.</span>`
      : `${ICONS.info}<span>Alocările existente se păstrează.</span>`;
    /* După o eliberare parțială păstrăm sursa istorică; cantitatea liberă rămasă se poate reseta. */
    const releaseHistory = Boolean(currentAllocation?.releasedQty);
    [els.assignmentPlate, els.assignmentModel, els.assignmentQty].forEach(input => { input.readOnly = releaseHistory; });
    els.assignmentSave.disabled = releaseHistory;
    if (releaseHistory) els.assignmentModeNote.textContent = "Alocarea are istoric de eliberare. Poți reseta cantitatea rămasă; pentru o altă mașină creează o atribuire nouă.";
    els.assignmentBody.scrollTop = 0;
  };

  const openAssignmentModal = ({
    mode = "assign",
    source = "part",
    partIds = [],
    allocationIndex = null,
    trigger = document.activeElement
  } = {}) => {
    if (!els.assignmentModal || !els.assignmentModal.hidden) return;
    const ids = [...new Set(partIds)];
    const parts = ids.map(partById).filter(Boolean);
    assignmentUi.revisions = new Map(parts.map((part) => [part.invoiceId, invoiceById(part.invoiceId).revision]));
    assignmentUi.ids = new Map(parts.map((part) => [part.id, API.uuid()]));
    if (!parts.length) {
      showToast("Selecție invalidă", "Selectează cel puțin o poziție pentru atribuire.");
      return;
    }
    const editIndex = mode === "reassign" && allocationIndex === null && parts.length === 1 && allocationsForPart(parts[0]).length === 1
      ? 0 : allocationIndex;
    if ((source !== "bulk" || mode === "reassign") && parts.length !== 1) {
      showToast("Selecție invalidă", "Corectează sau atribuie individual o singură poziție.");
      return;
    }
    const blocked = parts.map((part) => assignmentBlockReason(part, mode, source, editIndex)).find(Boolean);
    if (blocked) {
      showToast("Atribuire blocată", blocked);
      return;
    }

    assignmentUi.mode = mode;
    assignmentUi.source = source;
    assignmentUi.allocationIndex = editIndex;
    assignmentUi.partIds = parts.sort(partSort).map((part) => part.id);
    assignmentUi.trigger = trigger && typeof trigger.focus === "function" ? trigger : document.activeElement;
    assignmentUi.saving = false;
    clearAssignmentError();
    renderAssignmentModal();
    els.assignmentModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleAssignmentModalKeydown);
    window.requestAnimationFrame(() => {
      if (!els.assignmentModal.hidden && !els.assignmentModal.contains(document.activeElement)) {
        els.assignmentPlate.focus({ preventScroll: true });
        if (mode === "reassign") els.assignmentPlate.select();
      }
    });
  };

  const closeAssignmentModal = ({ restoreFocus = true } = {}) => {
    if (assignmentUi.saving) return;
    if (!els.assignmentModal || els.assignmentModal.hidden) return;
    els.assignmentModal.hidden = true;
    assignmentUi.modelLookupVersion++;
    assignmentUi.modelLookupPromise = null;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleAssignmentModalKeydown);
    assignmentUi.saving = false;
    assignmentUi.partIds = [];
    els.assignmentSave.disabled = false;
    els.assignmentSave.textContent = "Confirmă atribuirea";
    if (restoreFocus && assignmentUi.trigger && document.contains(assignmentUi.trigger) && !assignmentUi.trigger.disabled) {
      assignmentUi.trigger.focus({ preventScroll: true });
    }
    assignmentUi.trigger = null;
  };

  const handleAssignmentModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeAssignmentModal();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = Array.from(els.assignmentModal.querySelectorAll(
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((element) => element.offsetParent !== null);
    if (!focusables.length) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const clearAssignmentErrorMessage = () => {
    if (!els.assignmentFormError) return;
    els.assignmentFormError.hidden = true;
    els.assignmentFormError.innerHTML = "";
  };

  const clearAssignmentError = () => {
    clearAssignmentErrorMessage();
    els.assignmentForm.querySelectorAll(".is-invalid").forEach((field) => {
      field.classList.remove("is-invalid");
      field.removeAttribute("aria-invalid");
    });
  };

  const showAssignmentErrors = (messages, firstInvalid = null) => {
    clearAssignmentErrorMessage();
    els.assignmentFormError.hidden = false;
    els.assignmentFormError.innerHTML = `<span aria-hidden="true">${ICONS.alert}</span>
      <div><strong>${API.pending ? "Salvarea necesită reverificare" : "Atribuirea nu a fost salvată"}</strong><ul>${messages.map((message) => `<li>${escapeHTML(message)}</li>`).join("")}</ul></div>`;
    els.assignmentBody.scrollTop = 0;
    if (firstInvalid) {
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.scrollIntoView({ block: "center", inline: "nearest" });
    }
  };

  const validateAssignmentDraft = () => {
    clearAssignmentError();
    syncAssignmentVehicleModel();
    const errors = [];
    const invalidFields = [];
    const addError = (message, field) => {
      errors.push(message);
      if (field && !invalidFields.includes(field)) invalidFields.push(field);
    };

    const parts = assignmentUi.partIds.map(partById);
    if (!parts.length) {
      addError("Selectează cel puțin o poziție pentru atribuire.", els.assignmentPlate);
    }
    parts.forEach((part, index) => {
      if (!part) {
        addError(`Poziția selectată ${index + 1} nu mai există în registrul HUB.`, els.assignmentPlate);
        return;
      }
      const reason = assignmentBlockReason(part, assignmentUi.mode, assignmentUi.source, assignmentUi.allocationIndex);
      if (reason) addError(reason, els.assignmentPlate);
    });

    const plate = normalizePlate(els.assignmentPlate.value);
    els.assignmentPlate.value = plate;
    if (!plate) {
      addError("Introdu numărul de înmatriculare.", els.assignmentPlate);
    } else if (!isValidAssignmentPlate(plate)) {
      addError("Numărul de înmatriculare nu este valid. Folosește 4–12 litere și cifre, de exemplu CT11AAA.", els.assignmentPlate);
    }

    const quantity = assignmentUi.source === "bulk" ? null : Number(els.assignmentQty.value);
    if (assignmentUi.source !== "bulk") {
      const capacity = parts[0] ? allocationCapacity(parts[0], assignmentUi.mode, assignmentUi.allocationIndex) : 0;
      if (!Number.isInteger(quantity) || quantity <= 0 || quantity > capacity) {
        addError(`Cantitate cerută: ${els.assignmentQty.value || "necompletată"} buc.; disponibilă: ${capacity} buc. Cantitatea trebuie să fie un număr întreg între 1 și ${capacity} buc.`, els.assignmentQty);
      }
    }
    const model = els.assignmentModel.value.trim();
    invalidFields.forEach((field) => {
      field.classList.add("is-invalid");
      field.setAttribute("aria-invalid", "true");
    });

    if (errors.length) {
      return { ok: false, errors, firstInvalid: invalidFields[0] || null };
    }
    return {
      ok: true,
      parts: parts.filter(Boolean),
      plate,
      model,
      quantity
    };
  };

  /* Leagă alocarea numai de un vehicul unic și vizibil în 'clienti_vehicule'; lipsa lui nu blochează atribuirea. */
  const lookupAssignmentVehicleId = async (value) => {
    const plate = normalizePlate(value);
    if (!plate) return null;
    try {
      const { data, error } = await supabaseClient.from("clienti_vehicule")
        .select("id").eq("nr_inmatriculare", plate).limit(2);
      if (error) throw error;
      return data?.length === 1 ? data[0].id : null;
    } catch (error) {
      console.warn("Vehiculul alocării nu a putut fi identificat; atribuirea continuă fără vehicle_id.", error);
      return null;
    }
  };

  /* Atribuirea individuală/bulk și corecția păstrează UUID-urile surselor. */
  const saveAssignment = async (event) => {
    event.preventDefault();
    if (assignmentUi.saving) return;
    const current = partById(assignmentUi.partIds[0]);
    if (assignmentUi.mode === "reassign" && current && allocationsForPart(current)[assignmentUi.allocationIndex]?.releasedQty > 0) {
      showAssignmentErrors(["Alocarea are istoric de eliberare. Resetează cantitatea rămasă și creează o atribuire nouă."]); return;
    }
    const v = validateAssignmentDraft();
    if (!v.ok) { showAssignmentErrors(v.errors, v.firstInvalid); return; }
    assignmentUi.saving = true; els.assignmentSave.disabled = true;
    try {
      /* Rezolvă o singură dată mașina pentru atribuirea individuală/bulk; numărul original rămâne în payload. */
      const vehicleId = await lookupAssignmentVehicleId(v.plate);
      const payload = { items: v.parts.map((part) => ({
        id: assignmentUi.mode === "reassign" ? allocationsForPart(part)[assignmentUi.allocationIndex].id : assignmentUi.ids.get(part.id),
        linie_id: part.id, expected_revision: assignmentUi.revisions.get(part.invoiceId),
        cantitate: v.quantity ?? remainingQty(part), nr_inmatriculare: v.plate, model: v.model,
        vehicle_id: vehicleId
      })) };
      await API.write("ep_save_allocations", payload);
      assignmentUi.saving = false; state.checkedPartIds.clear();
      closeAssignmentModal({ restoreFocus: false }); renderAll();
      showToast("Atribuire salvată", `Cantitățile au fost atribuite la ${v.plate}.`);
    } catch (error) { assignmentUi.saving = false; showAssignmentErrors([error.message], null); }
    finally { els.assignmentSave.disabled = false; }
  };

  /* Resetarea folosește cantitatea salvată, nu câmpurile nesalvate din modal. */
  const resetAssignment = async () => {
    if (assignmentUi.saving || API.busy || API.pending || API.stale || assignmentUi.mode !== "reassign") return;
    const part = partById(assignmentUi.partIds[0]);
    const reason = assignmentBlockReason(part, "reassign", "part", assignmentUi.allocationIndex);
    if (reason) { showAssignmentErrors([reason]); return; }
    const allocation = allocationsForPart(part)[assignmentUi.allocationIndex];
    if (!window.confirm(`Resetezi atribuirea pentru ${allocation.plate}? ${allocation.qty} buc. vor reveni în De atribuit. Poziția facturii se păstrează.`)) return;
    assignmentUi.saving = true; els.assignmentReset.disabled = true;
    try {
      await API.write("ep_release_quantity", {kind:"allocation",id:allocation.id,expected_revision:assignmentUi.revisions.get(part.invoiceId)});
      assignmentUi.saving = false; closeAssignmentModal({restoreFocus:false}); renderAll();
      showToast("Atribuire resetată", `${allocation.qty} buc. au revenit în De atribuit.`);
    } catch (error) { assignmentUi.saving = false; showAssignmentErrors([error.message]); }
    finally { els.assignmentReset.disabled = false; }
  };

  /* Anularea confirmată eliberează exact trimiterea salvată, inclusiv dintr-o alocare auto. */
  const cancelWarehouseTransfer = async (id) => {
    if (API.busy || API.pending || API.stale) return;
    const transfer = DATA.warehouseTransfers.find(t => t.id === id), part = transfer && partById(transfer.partId);
    if (!transfer || transfer.cancelledAt || !part || part.df) return;
    const revision = invoiceById(part.invoiceId).revision;
    if (!window.confirm(`Anulezi trimiterea ${transfer.reference}? ${transfer.qty} buc. vor reveni în De atribuit; istoricul se păstrează.`)) return;
    try {
      await API.write("ep_release_quantity", {kind:"warehouse",id,expected_revision:revision});
      renderAll(); showToast("Trimitere anulată", `${transfer.qty} buc. au revenit în De atribuit.`);
    } catch (error) { showToast("Trimiterea nu a fost anulată", error.message); }
  };

  const dfVehicles = () => [...new Set(DATA.parts
    .filter((part) => !dfUi.contextPartId || part.id === dfUi.contextPartId)
    .flatMap((part) => allocationsForPart(part)
      .filter((allocation, index) => dfEligibleQty(part, index) > 0)
      .map((allocation) => normalizePlate(allocation.plate))).filter(Boolean))].sort();
  const dfRowsForPlate = (plate) => DATA.parts.flatMap((part) => allocationsForPart(part)
    .map((allocation, index) => ({ key: allocationId(part, index), partId: part.id, invoiceId: part.invoiceId, allocationIndex: index, allocation }))
    .filter((row) => normalizePlate(row.allocation.plate) === normalizePlate(plate)));

  const clearDfErrors = () => {
    els.dfFormError.hidden = true;
    els.dfFormError.textContent = "";
    els.dfForm.querySelectorAll(".is-invalid").forEach((field) => {
      field.classList.remove("is-invalid"); field.removeAttribute("aria-invalid");
    });
  };
  const validateDfSelection = () => {
    const errors = [], lines = [];
    const plate = normalizePlate(els.dfPlate.value);
    if (!plate || plate !== dfUi.plate || !dfVehicles().includes(plate)) errors.push({ message: "Selectează o mașină existentă." });
    if (!dfUi.selection.size) errors.push({ message: "Selectează cel puțin o alocare pentru import." });
    for (const [key, qty] of dfUi.selection) {
      const row = dfUi.rows.get(key);
      const part = row && partById(row.partId);
      const allocation = part && allocationsForPart(part)[row.allocationIndex];
      if (!part || !allocation || key !== allocationId(part, row.allocationIndex) || part.invoiceId !== row.invoiceId || normalizePlate(allocation.plate) !== plate) {
        errors.push({ key, message: "Alocarea selectată nu mai corespunde mașinii sau facturii. Redeschide lista." });
        continue;
      }
      if (part.df) {
        errors.push({ key, message: `${part.name}: poziție protejată de referința istorică ${part.df}.` });
        continue;
      }
      const eligible = dfEligibleQty(part, row.allocationIndex);
      if (!Number.isInteger(qty) || qty <= 0 || qty > eligible) {
        errors.push({ key, message: `${part.name}: introdu între 1 și ${eligible} buc. Retururile, magazia și importurile anterioare sunt excluse.` });
        continue;
      }
      if (!Number.isFinite(part.price) || part.price <= 0 || !invoiceById(part.invoiceId)) {
        errors.push({ key, message: `${part.name}: datele facturii sau prețul de achiziție nu sunt valide.` });
        continue;
      }
      lines.push({ partId: part.id, invoiceId: part.invoiceId, allocationId: key, allocationIndex: row.allocationIndex,
        plate, qty, unitPriceWithVat: purchaseUnitGross(part), vatRate: partVatPercent(part) });
    }
    return { ok: !errors.length, errors, lines };
  };
  const updateDfPreview = () => {
    const validation = validateDfSelection();
    const total = validation.lines.reduce((sum, entry) => sum + entry.qty * entry.unitPriceWithVat, 0);
    const units = validation.lines.reduce((sum, entry) => sum + entry.qty, 0);
    const hasEligible = [...dfUi.rows.values()].some((row) => {
      const part = partById(row.partId);
      return part && dfEligibleQty(part, row.allocationIndex) > 0;
    });
    els.dfSelectionCount.textContent = `${dfUi.selection.size} alocări · ${units} buc. valide`;
    els.dfTotal.textContent = dfUi.selection.size && !validation.ok ? "—" : formatMoney(total);
    els.dfSave.disabled = !validation.ok || dfUi.saving;
    els.dfPreviewNote.textContent = validation.ok ? "Se creează o referință DEMO DF nouă."
      : !dfUi.selection.size ? hasEligible
        ? "Selectează alocările eligibile și verifică numărul de bucăți înainte de confirmare."
        : !dfUi.plate ? els.dfEmpty.textContent : "Mașina nu mai are cantități eligibile. Importurile existente, referințele DF istorice, retururile și magazia sunt excluse."
        : validation.errors.map((error) => error.message).join(" ");
    els.dfRows.querySelectorAll("[data-df-total]").forEach((element) => {
      const entry = validation.lines.find((line) => line.allocationId === element.dataset.dfTotal);
      element.textContent = formatMoney(entry ? entry.qty * entry.unitPriceWithVat : 0);
    });
    els.dfRows.querySelectorAll("[data-df-qty]").forEach((input) => {
      input.disabled = !dfUi.selection.has(input.dataset.dfQty);
    });
  };
  const renderDfPicker = (preferredPlate = dfUi.plate) => {
    clearDfErrors();
    const vehicles = dfVehicles();
    dfUi.plate = vehicles.includes(normalizePlate(preferredPlate)) ? normalizePlate(preferredPlate) : vehicles[0] || "";
    dfUi.selection.clear();
    dfUi.saving = false;
    setSelectOptions(els.dfPlate, vehicles.map((plate) => ({ value: plate, label: plate })), dfUi.plate);
    const rows = dfRowsForPlate(dfUi.plate);
    dfUi.rows = new Map(rows.map((row) => [row.key, row]));
    els.dfRows.innerHTML = rows.map((row) => {
      const part = partById(row.partId), invoice = invoiceById(row.invoiceId), supplier = supplierById(invoice.supplierId);
      const eligible = dfEligibleQty(part, row.allocationIndex), imported = allocationImportedQty(part, row.allocationIndex);
      const key = escapeHTML(row.key);
      return `<tr>
        <td data-label="Selectează" class="ep-df-select-cell"><input type="checkbox" class="ep-row-check" data-df-select="${key}" aria-label="Importă ${escapeHTML(part.name)} · alocarea ${row.allocationIndex + 1}"${eligible <= 0 ? " disabled" : ""}></td>
        <td data-label="Piesă / factură / furnizor" class="ep-df-part"><strong>${escapeHTML(part.name)}</strong><small>${escapeHTML(part.code || "—")} · ${escapeHTML(invoice.number)}</small><small>${escapeHTML(supplier.name)} · alocarea ${row.allocationIndex + 1}</small></td>
        <td data-label="Cantități"><small>Alocate: ${row.allocation.qty} buc.</small><small>Deja DEMO DF: ${imported} buc.</small>${allocationReturnQty(part, row.allocationIndex) > 0 ? `<small>Returnate: ${allocationReturnQty(part, row.allocationIndex)} buc.</small>` : ""}${allocationWarehouseQty(part, row.allocationIndex) > 0 ? `<small class="ep-warehouse-text">Trimis în magazie: ${allocationWarehouseQty(part, row.allocationIndex)} buc.</small>` : ""}<strong>Eligibile: ${eligible} buc.</strong>${part.df ? `<small>Protejat: ${escapeHTML(part.df)} (istoric)</small>` : ""}</td>
        <td data-label="Cant. import"><label class="ep-field ep-df-qty"><span class="ep-sr-only">Cantitate pentru ${escapeHTML(part.name)}, alocarea ${row.allocationIndex + 1}</span><input type="number" min="1" max="${eligible}" step="1" inputmode="numeric" value="${Math.max(0, eligible)}" data-df-qty="${key}" disabled></label></td>
        <td data-label="Achiziție / buc. cu TVA">${formatMoney(purchaseUnitGross(part))}</td>
        <td data-label="Valoare cu TVA"><strong data-df-total="${key}">${formatMoney(0)}</strong></td>
      </tr>`;
    }).join("");
    els.dfEmpty.hidden = rows.length > 0;
    els.dfEmpty.textContent = vehicles.length ? "Mașina nu are alocări în registrul HUB."
      : dfUi.contextPartId ? "Piesa nu mai are cantități eligibile pentru import." : "Nu există cantități eligibile pentru import.";
    els.dfPicker.hidden = false;
    els.dfSummary.hidden = true;
    els.dfNewImport.hidden = true;
    els.dfSave.hidden = false;
    els.dfCancel.textContent = "Anulează";
    els.dfModalTitle.textContent = "Importă în DF";
    updateDfPreview();
    els.dfBody.scrollTop = 0;
  };
  const showDfSummary = (reference) => {
    const records = DATA.dfImports.filter((entry) => entry.reference === reference);
    if (!records.length) return;
    clearDfErrors();
    dfUi.plate = records[0].plate;
    els.dfPicker.hidden = true;
    els.dfSummary.hidden = false;
    els.dfNewImport.hidden = false;
    els.dfSave.hidden = true;
    els.dfCancel.textContent = "Închide";
    els.dfModalTitle.textContent = `Import simulat · ${reference}`;
    const total = records.reduce((sum, entry) => sum + entry.qty * entry.unitPriceWithVat, 0);
    const units = records.reduce((sum, entry) => sum + entry.qty, 0);
    els.dfSummaryBody.innerHTML = `<div class="ep-detail-card">${detailRow("Referință fictivă", escapeHTML(reference))}${detailRow("Mașină", escapeHTML(records[0].plate))}${detailRow("Data simulării", formatDate(records[0].createdAt.slice(0, 10)))}${detailRow("Cantitate importată", `${units} buc. din ${records.length} alocări`)}</div>
      <div class="ep-df-table-wrap"><table class="ep-df-table"><thead><tr><th scope="col">Piesă / sursă</th><th scope="col">Cantitate</th><th scope="col">Achiziție / buc. cu TVA</th><th scope="col">Valoare cu TVA</th></tr></thead><tbody>${records.map((entry) => {
        const part = partById(entry.partId), invoice = invoiceById(entry.invoiceId), supplier = invoice && supplierById(invoice.supplierId);
        return `<tr><td data-label="Piesă / sursă" class="ep-df-part"><strong>${escapeHTML(part?.name || "Piesă indisponibilă")}</strong><small>${escapeHTML(part?.code || "—")} · ${escapeHTML(invoice?.number || "Factură indisponibilă")} · ${escapeHTML(supplier?.name || "—")}</small><small>Alocarea ${entry.allocationIndex + 1} · ${escapeHTML(entry.plate)}</small></td><td data-label="Cantitate">${entry.qty} buc.</td><td data-label="Achiziție / buc. cu TVA">${formatMoney(entry.unitPriceWithVat)}</td><td data-label="Valoare cu TVA">${formatMoney(entry.qty * entry.unitPriceWithVat)}</td></tr>`;
      }).join("")}</tbody></table></div><div class="ep-df-totals"><span>Achiziție · fără adaos</span><strong>Total cu TVA: ${formatMoney(total)}</strong></div><p class="ep-detail-note">Datele DEMO se resetează la refresh.</p>`;
    els.dfBody.scrollTop = 0;
  };
  const openDfModal = () => {
    showToast("Deviz Final", "Deschide Deviz Final și folosește Importă piese din facturi.");
  };

  const closeDfModal = () => {
    if (els.dfModal.hidden) return;
    els.dfModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleDfModalKeydown);
    const trigger = dfUi.trigger;
    dfUi.trigger = null; dfUi.contextPartId = null; dfUi.selection.clear(); dfUi.rows.clear(); dfUi.saving = false;
    (trigger && document.contains(trigger) && !trigger.disabled ? trigger
      : els.detailsPanel.classList.contains("is-open") ? els.closeDetails : els.searchInput).focus({ preventScroll: true });
  };
  const handleDfModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopImmediatePropagation(); closeDfModal(); return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(els.dfModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((element) => element.offsetParent !== null);
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (first && event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (last && !event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  /* Dialogul DEMO rămâne inactiv; importul real se confirmă numai din pagina DF. */
  const saveDfImport = (event) => { event.preventDefault(); openDfModal(); };

  const clearWarehouseError = () => {
    els.warehouseFormError.hidden = true;
    els.warehouseFormError.textContent = "";
  };
  const selectedWarehouseSource = () => warehouseUi.sources?.get(els.warehouseSource.value) || null;
  const updateWarehouseAvailability = ({ resetQty = false } = {}) => {
    const part = partById(warehouseUi.partId);
    const capacity = warehouseCapacity(part, selectedWarehouseSource());
    els.warehouseQty.max = String(capacity);
    if (resetQty) els.warehouseQty.value = capacity > 0 ? "1" : "";
    els.warehouseSave.disabled = capacity <= 0;
    els.warehouseAvailability.textContent = `${capacity} buc. eligibile din sursa selectată. Confirmarea le rezervă imediat pentru magazie.`;
  };
  const openWarehouseModal = ({ partId, trigger = document.activeElement } = {}) => {
    if (!els.warehouseModal.hidden) return;
    const part = partById(partId);
    if (warehouseEligibleQty(part) <= 0) {
      showToast("Magazie indisponibilă", part?.df ? `Poziție protejată de ${part.df}.` : "Nu există cantități eligibile pentru trimitere.");
      return;
    }
    warehouseUi.partId = part.id;
    warehouseUi.recordId = API.uuid();
    warehouseUi.expectedRevision = invoiceById(part.invoiceId).revision;
    warehouseUi.invoiceId = part.invoiceId;
    warehouseUi.trigger = trigger;
    warehouseUi.saving = false;
    /* Copia sursei păstrează mașina istorică și detectează schimbarea ei înainte de salvare. */
    warehouseUi.sources = new Map(warehouseSources(part).map(({ value, source }) => {
      const allocation = source.type === "allocation" ? allocationsForPart(part)[source.allocationIndex] : null;
      return [value, { ...source, ...(allocation ? { allocationId: allocationId(part, source.allocationIndex), plate: allocation.plate, model: allocation.model } : {}) }];
    }));
    els.warehouseForm.reset();
    clearWarehouseError();
    els.warehouseContext.innerHTML = detailRow("Piesă", escapeHTML(part.name))
      + detailRow("Factură", escapeHTML(invoiceById(part.invoiceId).number))
      + detailRow("Cantitate originală", `${part.qty} buc.`);
    els.warehouseSource.innerHTML = [...warehouseUi.sources].map(([value, source]) => {
      const capacity = warehouseCapacity(part, source);
      return `<option value="${value}"${capacity <= 0 ? " disabled" : ""}>${escapeHTML(returnSourceLabel({ source }))} · ${capacity} buc. eligibile</option>`;
    }).join("");
    els.warehouseSource.value = [...warehouseUi.sources].find(([, source]) => warehouseCapacity(part, source) > 0)[0];
    updateWarehouseAvailability({ resetQty: true });
    els.warehouseBody.scrollTop = 0;
    els.warehouseModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleWarehouseModalKeydown);
    /* Focalizarea inițială nu fură focusul unui câmp deja ales de utilizator. */
    window.requestAnimationFrame(() => {
      if (!els.warehouseModal.hidden && !els.warehouseModal.contains(document.activeElement)) els.warehouseQty.focus({ preventScroll: true });
    });
  };
  const closeWarehouseModal = ({ restoreFocus = true } = {}) => {
    if (warehouseUi.saving) return;
    if (els.warehouseModal.hidden) return;
    els.warehouseModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleWarehouseModalKeydown);
    if (restoreFocus && warehouseUi.trigger && document.contains(warehouseUi.trigger)) warehouseUi.trigger.focus({ preventScroll: true });
    warehouseUi.partId = null;
    warehouseUi.invoiceId = null;
    warehouseUi.sources = null;
    warehouseUi.trigger = null;
    warehouseUi.saving = false;
  };
  /* Escape închide formularul; Tab și Shift+Tab rămân în dialog. */
  const handleWarehouseModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeWarehouseModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = [...els.warehouseModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter((element) => element.offsetParent !== null);
    const first = focusables[0], last = focusables.at(-1);
    if (first && event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (last && !event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  /* Trimitere atomică din sursa selectată, fără recepție sau modificarea valorilor facturii. */
  const saveWarehouseTransfer = async (event) => {
    event.preventDefault();
    if (warehouseUi.saving || els.warehouseModal.hidden) return;
    clearWarehouseError();
    const part = partById(warehouseUi.partId), source = selectedWarehouseSource();
    const qty = Number(els.warehouseQty.value);
    if (!part || !source || !Number.isInteger(qty) || qty <= 0 || qty > warehouseCapacity(part, source)) {
      els.warehouseFormError.textContent = "Cantitatea sau sursa nu mai este eligibilă.";
      els.warehouseFormError.hidden = false; return;
    }
    const payload = { kind: "magazie", id: warehouseUi.recordId, linie_id: part.id,
      alocare_id: source.type === "allocation" ? allocationsForPart(part)[source.allocationIndex].id : null,
      expected_revision: warehouseUi.expectedRevision, cantitate: qty, data: localInvoiceToday(),
      observatii: els.warehouseNotes.value.trim() };
    warehouseUi.saving = true; els.warehouseSave.disabled = true;
    try {
      await API.write("ep_register_movement", payload);
      warehouseUi.saving = false; closeWarehouseModal({ restoreFocus: false }); renderAll();
      showToast("Trimis în magazie", `${qty} buc. înregistrate în HUB.`);
    } catch (error) {
      warehouseUi.saving = false; els.warehouseFormError.textContent = error.message; els.warehouseFormError.hidden = false;
    } finally { els.warehouseSave.disabled = false; }
  };

  const returnToday = () => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  };
  const selectedReturnSource = () => {
    if (els.returnSource.value === "unallocated") return { type: "unallocated" };
    const match = els.returnSource.value.match(/^allocation:(\d+)$/);
    return match ? { type: "allocation", allocationIndex: Number(match[1]) } : null;
  };
  const returnBlockReason = (part) => !part ? "Piesa nu mai există în registrul HUB."
    : part.df ? `Retur blocat de ${part.df}: modelul DEMO nu identifică separat cantitățile legate de DF.`
      : returnableQty(part) <= 0 ? "Nu mai există cantități disponibile pentru un retur nou." : "";

  const updateReturnAvailability = ({ resetQty = false } = {}) => {
    const part = partById(returnUi.partId);
    const source = selectedReturnSource();
    const available = part && source ? returnCapacity(part, source) : 0;
    els.returnQty.max = String(available);
    if (resetQty) els.returnQty.value = available > 0 ? "1" : "";
    els.returnAvailability.textContent = part
      ? [`${available} buc. disponibile din sursa selectată`, `${part.qty} buc. pe factură`,
        returnedQty(part) > 0 && `${returnedQty(part)} returnate`,
        demoImportedQty(part) > 0 && `${demoImportedQty(part)} importate în DF`
      ].filter(Boolean).join(" · ") + ". Returul se înregistrează imediat la confirmare." : "Piesă indisponibilă.";
  };
  const clearReturnErrors = () => {
    els.returnFormError.hidden = true;
    els.returnFormError.textContent = "";
    els.returnForm.querySelectorAll(".is-invalid").forEach((field) => {
      field.classList.remove("is-invalid");
      field.removeAttribute("aria-invalid");
    });
  };
  const showReturnErrors = (errors) => {
    els.returnFormError.textContent = errors.map((error) => error.message).join(" ");
    els.returnFormError.hidden = false;
    errors.forEach(({ field }) => {
      field?.classList.add("is-invalid");
      field?.setAttribute("aria-invalid", "true");
    });
    els.returnBody.scrollTop = 0;
    (errors.find((error) => error.field)?.field || els.returnFormError).focus({ preventScroll: true });
  };

  /* Returul se confirmă o singură dată, după revalidarea cantității eligibile. */
  const openReturnModal = ({ partId = null, trigger = document.activeElement } = {}) => {
    if (!els.returnModal.hidden) return;
    const part = partById(partId);
    const blocked = returnBlockReason(part);
    if (blocked) { showToast("Retur blocat", blocked); return; }
    returnUi.partId = part.id;
    returnUi.recordId = API.uuid();
    returnUi.expectedRevision = invoiceById(part.invoiceId).revision;
    returnUi.trigger = trigger;
    returnUi.saving = false;
    clearReturnErrors();
    const invoice = invoiceById(part.invoiceId);
    els.returnContext.innerHTML = detailRow("Piesă", escapeHTML(part.name)) + detailRow("Factură originală", escapeHTML(invoice.number)) + detailRow("Furnizor", escapeHTML(supplierById(invoice.supplierId).name));
    els.returnDate.min = invoice.date;
    els.returnDate.value = [returnToday(), invoice.date].sort().pop();
    const sources = [{ value: "unallocated", label: "Cantitate nealocată", source: { type: "unallocated" } },
      ...allocationsForPart(part).map((allocation, index) => ({ value: `allocation:${index}`, label: `Alocare ${index + 1} · ${allocation.plate}`, source: { type: "allocation", allocationIndex: index } }))];
    els.returnSource.innerHTML = sources.map(({ value, label, source }) => `<option value="${value}"${returnCapacity(part, source) <= 0 ? " disabled" : ""}>${escapeHTML(label)} · ${returnCapacity(part, source)} buc. disponibile</option>`).join("");
    els.returnSource.value = sources.find(({ source }) => returnCapacity(part, source) > 0).value;
    els.returnReason.value = "";
    els.returnReference.value = "";
    els.returnNotes.value = "";
    updateReturnAvailability({ resetQty: true });
    els.returnSave.disabled = false;
    els.returnBody.scrollTop = 0;
    els.returnModal.hidden = false;
    document.body.classList.add("ep-modal-open");
    document.addEventListener("keydown", handleReturnModalKeydown);
    /* Focalizarea inițială nu fură focusul unui câmp deja ales de utilizator. */
    window.requestAnimationFrame(() => {
      if (!els.returnModal.hidden && !els.returnModal.contains(document.activeElement)) els.returnQty.focus({ preventScroll: true });
    });
  };
  const closeReturnModal = ({ restoreFocus = true } = {}) => {
    if (returnUi.saving) return;
    if (els.returnModal.hidden) return;
    els.returnModal.hidden = true;
    document.body.classList.remove("ep-modal-open");
    document.removeEventListener("keydown", handleReturnModalKeydown);
    if (restoreFocus && returnUi.trigger && document.contains(returnUi.trigger)) returnUi.trigger.focus({ preventScroll: true });
    returnUi.partId = null;
    returnUi.trigger = null;
    returnUi.saving = false;
  };
  const handleReturnModalKeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeReturnModal();
      return;
    }
    if (event.key !== "Tab") return;
    const focusables = Array.from(els.returnModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter((element) => element.offsetParent !== null);
    const first = focusables[0], last = focusables[focusables.length - 1];
    if (first && event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (last && !event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  /* Returul se înregistrează imediat, fără stadii și fără mutarea alocărilor originale. */
  const saveReturn = async (event) => {
    event.preventDefault();
    if (returnUi.saving || els.returnModal.hidden) return;
    clearReturnErrors();
    const part = partById(returnUi.partId), source = selectedReturnSource();
    const qty = Number(els.returnQty.value), date = els.returnDate.value;
    const blocked = returnBlockReason(part);
    if (blocked || !source || !Number.isInteger(qty) || qty <= 0 || qty > returnCapacity(part, source)
      || !isValidISODate(date) || date < invoiceById(part.invoiceId).date) {
      showReturnErrors([{ message: blocked || "Verifică sursa, cantitatea și data returului." }]); return;
    }
    const payload = { kind: "retur", id: returnUi.recordId, linie_id: part.id,
      alocare_id: source.type === "allocation" ? allocationsForPart(part)[source.allocationIndex].id : null,
      expected_revision: returnUi.expectedRevision, cantitate: qty, data: date,
      referinta: els.returnReference.value.trim(), motiv: els.returnReason.value.trim(), observatii: els.returnNotes.value.trim() };
    returnUi.saving = true; els.returnSave.disabled = true;
    try {
      await API.write("ep_register_movement", payload);
      returnUi.saving = false; closeReturnModal({ restoreFocus: false }); renderAll();
      showToast("Retur înregistrat", `${qty} buc. returnate.`);
    } catch (error) { returnUi.saving = false; showReturnErrors([{ message: error.message }]); }
    finally { els.returnSave.disabled = false; }
  };

  const handleAction = (action, id, trigger = null) => {
    switch (action) {
      case "view-invoice":
      case "open-invoice": {
        const invoice = invoiceById(id);
        if (invoice) setTab("invoices", { selectedId: invoice.id });
        break;
      }
      case "open-invoice-parts": {
        const invoice = invoiceById(id);
        if (!invoice) break;
        const firstPart = partsForInvoice(invoice.id)[0];
        setTab("parts", { search: invoice.number, selectedId: firstPart?.id || null });
        break;
      }
      case "open-part": {
        if (partById(id)) setTab("parts", { selectedId: id });
        break;
      }
      case "supplier-invoices": {
        if (supplierById(id)) setTab("invoices", { supplier: id });
        break;
      }
      case "import-demo-df":
        openDfModal({ partId: id, plate: trigger?.dataset.plate || "", trigger });
        break;
      case "import-invoice-demo-df":
        openDfModal({ invoiceId: id, trigger });
        break;
      case "view-demo-df":
        openDfModal({ reference: id, trigger });
        break;
      case "assign-part":
      case "reassign-part":
        openAssignmentModal({
          mode: action === "reassign-part" ? "reassign" : "assign",
          partIds: [id],
          allocationIndex: trigger?.dataset.allocationIndex !== undefined ? Number(trigger.dataset.allocationIndex) : null,
          trigger
        });
        break;
      case "edit-invoice":
        openEditInvoice(id, trigger);
        break;
      case "delete-invoice":
        deleteInvoice(id);
        break;
      case "edit-supplier": {
        const supplier = supplierById(id);
        if (supplier) openSupplierModal(supplier, trigger);
        break;
      }
      case "return-part":
        openReturnModal({ partId: id, trigger });
        break;
      case "warehouse-part":
        openWarehouseModal({ partId: id, trigger });
        break;
      case "cancel-warehouse":
        cancelWarehouseTransfer(id);
        break;
      case "open-return":
        if (DATA.returns.some((item) => item.id === id)) setTab("returns", { selectedId: id });
        break;
      case "reset-filters":
        resetFilters();
        break;
      default:
        break;
    }
  };

  const cacheElements = () => {
    els.tabs = document.querySelector(".ep-tabs");
    els.kpiGrid = document.getElementById("kpiGrid");
    els.listPanel = document.getElementById("listPanel");
    els.listTitle = document.getElementById("listTitle");
    els.listSubtitle = document.getElementById("listSubtitle");
    els.resultCount = document.getElementById("resultCount");
    els.searchInput = document.getElementById("searchInput");
    els.statusFilter = document.getElementById("statusFilter");
    els.supplierFilter = document.getElementById("supplierFilter");
    els.assignmentFilter = document.getElementById("assignmentFilter");
    [
      "bulkBar", "bulkCount", "bulkAssignBtn", "bulkClearBtn", "partsSelectAll", "bulkAssociateBtn",
      "associationModal", "associationForm", "associationVehicle", "associationDf", "associationRows",
      "associationError", "associationStatus", "associationSave", "associationCancel", "associationClose",
      "assignmentModal", "assignmentForm", "assignmentBody", "assignmentFormError",
      "assignmentModalEyebrow", "assignmentModalTitle", "assignmentModalNote",
      "assignmentCount", "assignmentPartsList", "assignmentPlate", "assignmentModel", "assignmentModelWarning",
      "assignmentQty", "assignmentQtyField", "assignmentQuantityPreview", "assignmentSummaryNote",
      "assignmentModeNote", "assignmentModalClose", "assignmentCancel", "assignmentSave", "assignmentReset"
    ].forEach((id) => { els[id] = document.getElementById(id); });
    ["returnModal", "returnModalTitle", "returnForm", "returnBody", "returnFormError", "returnContext",
      "returnCreateFields", "returnSource", "returnQty", "returnReference", "returnReason",
      "returnNotes", "returnDate", "returnDateLabel", "returnAvailability",
      "returnModalClose", "returnCancel", "returnSave"].forEach((id) => { els[id] = document.getElementById(id); });
    ["warehouseModal", "warehouseForm", "warehouseBody", "warehouseFormError", "warehouseContext", "warehouseSource",
      "warehouseQty", "warehouseNotes", "warehouseAvailability", "warehouseModalClose", "warehouseCancel", "warehouseSave"]
      .forEach((id) => { els[id] = document.getElementById(id); });
    ["dfModal", "dfModalTitle", "dfForm", "dfBody", "dfFormError", "dfPicker", "dfPlate", "dfRows", "dfEmpty",
      "dfSelectionCount", "dfTotal", "dfPreviewNote", "dfSummary", "dfSummaryBody", "dfModalClose", "dfCancel", "dfNewImport", "dfSave"]
      .forEach((id) => { els[id] = document.getElementById(id); });
    els.resetFilters = document.getElementById("resetFilters");
    els.tableHead = document.getElementById("tableHead");
    els.tableBody = document.getElementById("tableBody");
    els.tableSummary = document.getElementById("tableSummary");
    els.footerHint = document.getElementById("footerHint");
    els.detailsPanel = document.getElementById("detailsPanel");
    els.detailsTitle = document.getElementById("detailsTitle");
    els.detailsEyebrow = document.getElementById("detailsEyebrow");
    els.detailsBody = document.getElementById("detailsBody");
    els.closeDetails = document.getElementById("closeDetails");
    els.detailBackdrop = document.getElementById("detailBackdrop");
    els.newInvoiceBtn = document.getElementById("newInvoiceBtn");
    els.infoModal = document.getElementById("infoModal");
    els.infoModalEyebrow = document.getElementById("infoModalEyebrow");
    els.infoModalTitle = document.getElementById("infoModalTitle");
    els.infoModalMessage = document.getElementById("infoModalMessage");
    els.infoModalClose = document.getElementById("infoModalClose");
    els.infoModalOk = document.getElementById("infoModalOk");
    els.invoiceModal = document.getElementById("invoiceModal");
    els.invoiceForm = document.getElementById("invoiceForm");
    /* Selectori pentru importul AI din modalul de factură nouă. */
    els.invoiceAiToggle = document.getElementById("invoiceAiToggle");
    els.invoiceAiPanel = document.getElementById("invoiceAiPanel");
    els.invoiceAiDrop = document.getElementById("invoiceAiDrop");
    els.invoiceAiImage = document.getElementById("invoiceAiImage");
    els.invoiceAiChoose = document.getElementById("invoiceAiChoose");
    els.invoiceAiFile = document.getElementById("invoiceAiFile");
    els.invoiceAiPlate = document.getElementById("invoiceAiPlate");
    els.invoiceAiVehicles = document.getElementById("invoiceAiVehicles");
    els.invoiceAiVehicleTemplate = document.getElementById("invoiceAiVehicleTemplate");
    els.invoiceAiAddVehicle = document.getElementById("invoiceAiAddVehicle");
    els.invoiceAiRead = document.getElementById("invoiceAiRead");
    els.invoiceAiStatus = document.getElementById("invoiceAiStatus");
    els.invoiceAiReview = document.getElementById("invoiceAiReview");
    els.invoiceBody = document.getElementById("invoiceBody");
    els.invoiceSupplier = document.getElementById("invoiceSupplier");
    els.invoiceNumber = document.getElementById("invoiceNumber");
    els.invoiceNumberDuplicate = document.getElementById("invoiceNumberDuplicate");
    els.invoiceDate = document.getElementById("invoiceDate");
    els.invoiceStatus = document.getElementById("invoiceStatus");
    els.invoiceDefaultPlate = document.getElementById("invoiceDefaultPlate");
    els.invoiceNotes = document.getElementById("invoiceNotes");
    els.invoiceFormError = document.getElementById("invoiceFormError");
    els.addInvoiceLine = document.getElementById("addInvoiceLine");
    els.invoiceLinesBody = document.getElementById("invoiceLinesBody");
    els.invoiceSubtotal = document.getElementById("invoiceSubtotal");
    els.invoiceVat = document.getElementById("invoiceVat");
    els.invoiceTotal = document.getElementById("invoiceTotal");
    els.invoiceDfSubtotal = document.getElementById("invoiceDfSubtotal");
    els.invoiceDfTotal = document.getElementById("invoiceDfTotal");
    els.invoiceVatRateSummary = document.getElementById("invoiceVatRateSummary");
    els.invoiceModalClose = document.getElementById("invoiceModalClose");
    els.invoiceCancel = document.getElementById("invoiceCancel");
    els.invoiceSave = document.getElementById("invoiceSave");
    els.addSupplierBtn = document.getElementById("addSupplierBtn");
    els.supplierModal = document.getElementById("supplierModal");
    els.supplierForm = document.getElementById("supplierForm");
    els.supplierBody = document.getElementById("supplierBody");
    els.supplierModalEyebrow = document.getElementById("supplierModalEyebrow");
    els.supplierModalTitle = document.getElementById("supplierModalTitle");
    els.supplierModalNote = document.getElementById("supplierModalNote");
    els.supplierFormError = document.getElementById("supplierFormError");
    els.supplierName = document.getElementById("supplierName");
    els.supplierCui = document.getElementById("supplierCui");
    els.supplierRegCom = document.getElementById("supplierRegCom");
    els.supplierContact = document.getElementById("supplierContact");
    els.supplierCity = document.getElementById("supplierCity");
    els.supplierPhone = document.getElementById("supplierPhone");
    els.supplierEmail = document.getElementById("supplierEmail");
    els.supplierAddress = document.getElementById("supplierAddress");
    els.supplierNotes = document.getElementById("supplierNotes");
    els.supplierBankList = document.getElementById("supplierBankList");
    els.supplierBankEmpty = document.getElementById("supplierBankEmpty");
    els.addSupplierBank = document.getElementById("addSupplierBank");
    els.supplierModalClose = document.getElementById("supplierModalClose");
    els.supplierCancel = document.getElementById("supplierCancel");
    els.supplierSave = document.getElementById("supplierSave");
    els.successToast = document.getElementById("successToast");
    els.successToastTitle = document.getElementById("successToastTitle");
    els.successToastMessage = document.getElementById("successToastMessage");
  };

  const initInvoiceDatePicker = () => {
    if (!window.flatpickr || !els.invoiceDate) return;
    const config = {
      dateFormat: "Y-m-d",
      altInput: true,
      altFormat: "d.m.Y",
      ariaDateFormat: "d.m.Y",
      allowInput: true,
      disableMobile: true,
      parseDate: (dateStr, format) => {
        if (format === "d.m.Y") {
          const iso = parseRomanianDate(dateStr);
          return iso ? window.flatpickr.parseDate(iso, "Y-m-d") : undefined;
        }
        return window.flatpickr.parseDate(dateStr, format);
      },
      onReady: (selectedDates, dateStr, instance) => {
        instance.calendarContainer.classList.add("ep-flatpickr");
        const altInput = instance.altInput;
        if (!altInput) return;
        altInput.id = "invoiceDateDisplay";
        altInput.setAttribute("autocomplete", "off");
        altInput.setAttribute("aria-required", "true");
        altInput.setAttribute("placeholder", "zz.ll.aaaa");
        const label = els.invoiceDate.closest(".ep-field");
        if (label) label.htmlFor = altInput.id;
      },
      onChange: (selectedDates, dateStr) => {
        /* Curăță marcajul vizual după alegerea unei date în calendar. */
        const altInput = invoiceUi.datePicker?.altInput;
        if (altInput) {
          altInput.classList.remove("is-invalid");
          altInput.removeAttribute("aria-invalid");
          altInput.removeAttribute("data-ai-review");
        }
        clearInvoiceErrorMessage();
      }
    };
    if (window.flatpickr.l10ns && window.flatpickr.l10ns.ro) {
      config.locale = window.flatpickr.l10ns.ro;
    }
    invoiceUi.datePicker = window.flatpickr(els.invoiceDate, config);
  };

  const bindEvents = () => {
    /* Navigarea prin taburi, cu săgeți pentru tastatură */
    els.tabs.addEventListener("click", (event) => {
      const tab = event.target.closest(".ep-tab");
      if (tab) setTab(tab.dataset.tab);
    });

    els.tabs.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) return;
      const tabs = Array.from(els.tabs.querySelectorAll(".ep-tab"));
      const currentIndex = tabs.indexOf(document.activeElement);
      if (currentIndex < 0) return;

      let nextIndex = currentIndex;
      if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
      if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = tabs.length - 1;

      event.preventDefault();
      tabs[nextIndex].focus();
      setTab(tabs[nextIndex].dataset.tab);
    });

    /* Căutarea și filtrele registrului activ */
    els.searchInput.addEventListener("input", (event) => {
      state.search = event.target.value;
      applyFilters();
    });

    [
      [els.statusFilter, "status"],
      [els.supplierFilter, "supplier"],
      [els.assignmentFilter, "assignment"]
    ].forEach(([select, key]) => {
      select.addEventListener("change", () => {
        state[key] = select.value;
        applyFilters();
      });
    });

    els.resetFilters.addEventListener("click", resetFilters);

    /* Selecția rândurilor din tabel */
    els.tableBody.addEventListener("click", (event) => {
      if (event.target.closest("[data-bulk-part]")) return;
      if (event.target.closest("[data-action]")) return;
      const row = event.target.closest("tr[data-id]");
      if (row) selectRow(row.dataset.id);
    });

    els.tableBody.addEventListener("keydown", (event) => {
      if (event.target.closest("[data-bulk-part]")) return;
      if (event.target.closest("[data-action]")) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      const row = event.target.closest("tr[data-id]");
      if (!row) return;
      event.preventDefault();
      selectRow(row.dataset.id);
    });

    els.tableBody.addEventListener("change", (event) => {
      const checkbox = event.target.closest("[data-bulk-part]");
      if (!checkbox || !["parts", "unassigned"].includes(state.tab)) return;
      if (checkbox.checked) state.checkedPartIds.add(checkbox.dataset.bulkPart);
      else state.checkedPartIds.delete(checkbox.dataset.bulkPart);
      pruneCheckedPartIds();
      syncBulkSelectionUI();
    });
    els.bulkAssignBtn.addEventListener("click", (event) => openAssignmentModal({
      source: "bulk",
      partIds: [...state.checkedPartIds],
      trigger: event.currentTarget
    }));
    els.bulkClearBtn.addEventListener("click", () => clearBulkSelection({ focus: true }));
    /* Selectarea rândurilor vizibile nu schimbă atribuirea din celălalt tab. */
    els.partsSelectAll.addEventListener("click", () => setVisiblePartsChecked(true));
    els.tableHead.addEventListener("change", event => {
      if (event.target.id === "partsSelectAllCheck") setVisiblePartsChecked(event.target.checked);
    });
    els.bulkAssociateBtn.addEventListener("click", openAssociationModal);
    els.associationVehicle.addEventListener("change", loadAssociationChoices);
    els.associationForm.addEventListener("submit", saveAssociation);
    [els.associationCancel, els.associationClose].forEach(button => button.addEventListener("click", closeAssociationModal));
    els.associationModal.addEventListener("cancel", event => { event.preventDefault(); closeAssociationModal(); });

    /* Formularul de atribuire: Enter trimite formularul; Escape și Tab sunt
       gestionate de funcția existentă cât timp dialogul este deschis. */
    els.assignmentForm.addEventListener("submit", saveAssignment);
    els.assignmentReset.addEventListener("click", resetAssignment);
    els.assignmentModalClose.addEventListener("click", () => closeAssignmentModal());
    els.assignmentCancel.addEventListener("click", () => closeAssignmentModal());
    els.assignmentModal.addEventListener("click", (event) => {
      if (event.target === els.assignmentModal) closeAssignmentModal();
    });
    els.assignmentForm.addEventListener("input", (event) => {
      if (event.target === els.assignmentPlate) syncAssignmentVehicleModel();
      if (event.target === els.assignmentModel) assignmentUi.modelManual = true;
      if (event.target === els.assignmentQty) updateAssignmentQuantityPreview();
      clearAssignmentErrorMessage();
      event.target.classList.remove("is-invalid");
      event.target.removeAttribute("aria-invalid");
    });
    els.assignmentPlate.addEventListener("change", lookupAssignmentVehicleModel);
    els.assignmentForm.addEventListener("focusout", (event) => {
      if (event.target === els.assignmentPlate) {
        lookupAssignmentVehicleModel();
      } else if (event.target === els.assignmentModel) {
        els.assignmentModel.value = els.assignmentModel.value.trim();
      }
    });

    /* Magazie: confirmarea rezervă cantitatea; închiderea nu produce mișcări. */
    els.warehouseForm.addEventListener("submit", saveWarehouseTransfer);
    els.warehouseModalClose.addEventListener("click", () => closeWarehouseModal());
    els.warehouseCancel.addEventListener("click", () => closeWarehouseModal());
    els.warehouseModal.addEventListener("click", (event) => {
      if (event.target === els.warehouseModal) closeWarehouseModal();
    });
    els.warehouseSource.addEventListener("change", () => {
      clearWarehouseError();
      updateWarehouseAvailability({ resetQty: true });
    });
    els.warehouseForm.addEventListener("input", clearWarehouseError);
    els.warehouseForm.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && event.target.matches("input") && !event.isComposing) event.preventDefault();
    });

    /* Retururi furnizor: o singură confirmare, cu revalidarea cantității disponibile. */
    els.returnForm.addEventListener("submit", saveReturn);
    els.returnModalClose.addEventListener("click", () => closeReturnModal());
    els.returnCancel.addEventListener("click", () => closeReturnModal());
    els.returnModal.addEventListener("click", (event) => {
      if (event.target === els.returnModal) closeReturnModal();
    });
    els.returnSource.addEventListener("change", () => {
      clearReturnErrors();
      updateReturnAvailability({ resetQty: true });
    });
    els.returnForm.addEventListener("input", () => clearReturnErrors());

    /* Import DF DEMO: selecția și cantitățile rămân locale formularului. */
    els.dfModalClose.addEventListener("click", closeDfModal);
    els.dfCancel.addEventListener("click", closeDfModal);
    els.dfModal.addEventListener("click", (event) => {
      if (event.target === els.dfModal) closeDfModal();
    });
    els.dfForm.addEventListener("submit", saveDfImport);
    els.dfPlate.addEventListener("change", () => renderDfPicker(els.dfPlate.value));
    els.dfNewImport.addEventListener("click", () => {
      renderDfPicker();
      window.requestAnimationFrame(() => els.dfPlate.focus({ preventScroll: true }));
    });
    els.dfRows.addEventListener("change", (event) => {
      const checkbox = event.target.closest("[data-df-select]");
      if (!checkbox) return;
      const key = checkbox.dataset.dfSelect;
      const row = dfUi.rows.get(key);
      const part = row && partById(row.partId);
      const eligible = part ? dfEligibleQty(part, row.allocationIndex) : 0;
      if (checkbox.checked && eligible > 0) dfUi.selection.set(key, eligible);
      else { dfUi.selection.delete(key); checkbox.checked = false; }
      const input = els.dfRows.querySelector(`[data-df-qty="${CSS.escape(key)}"]`);
      if (input) input.value = String(Math.max(0, eligible));
      clearDfErrors(); updateDfPreview();
    });
    els.dfRows.addEventListener("input", (event) => {
      const input = event.target.closest("[data-df-qty]");
      if (!input || !dfUi.selection.has(input.dataset.dfQty)) return;
      dfUi.selection.set(input.dataset.dfQty, Number(input.value));
      clearDfErrors(); updateDfPreview();
    });

    /* Acțiunile contextuale din panoul de detalii și stările goale */
    document.addEventListener("click", (event) => {
      const trigger = event.target.closest("[data-action]");
      if (!trigger) return;
      handleAction(trigger.dataset.action, trigger.dataset.id, trigger);
    });

    els.closeDetails.addEventListener("click", clearSelection);
    els.detailBackdrop.addEventListener("click", clearSelection);

    /* Dialogul informativ și formularul de factură nouă */
    els.newInvoiceBtn.addEventListener("click", (event) => openInvoiceModal(event.currentTarget));
    els.infoModalClose.addEventListener("click", closeInfoModal);
    els.infoModalOk.addEventListener("click", closeInfoModal);
    els.infoModal.addEventListener("click", (event) => {
      if (event.target === els.infoModal) closeInfoModal();
    });

    els.invoiceModalClose.addEventListener("click", () => closeInvoiceModal());
    els.invoiceCancel.addEventListener("click", () => closeInvoiceModal());
    els.invoiceForm.addEventListener("submit", saveInvoice);
    els.addInvoiceLine.addEventListener("click", () => addInvoiceLine(true));
    /* Selecție, drop și paste pentru aceeași imagine transmisă la cererea utilizatorului. */
    els.invoiceAiToggle.addEventListener("click", () => {
      if (!els.invoiceAiPanel.hidden) {
        hideInvoiceAiPanel();
        return;
      }
      if (invoiceUi.editingId || invoiceUi.saving || !API.profile || API.busy || API.stale || API.pending) return;
      els.invoiceAiPlate.value = els.invoiceDefaultPlate.value;
      els.invoiceAiPanel.hidden = false;
      els.invoiceAiToggle.setAttribute("aria-expanded", "true");
      els.invoiceAiChoose.focus();
    });
    /* Adaugă și elimină rânduri din panoul AI, fără să schimbe pozițiile facturii. */
    els.invoiceAiAddVehicle.addEventListener("click", () => addInvoiceAiVehicle(true));
    els.invoiceAiVehicles.addEventListener("click", (event) => {
      const remove = event.target.closest("[data-ai-remove-vehicle]");
      if (!remove || remove.disabled || remove.hidden) return;
      const row = remove.closest(".ep-invoice-ai-vehicle");
      const next = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      syncInvoiceAiVehicles();
      (next?.querySelector("[data-ai-vehicle-plate]") || els.invoiceAiAddVehicle).focus();
    });
    els.invoiceAiChoose.addEventListener("click", () => els.invoiceAiImage.click());
    els.invoiceAiImage.addEventListener("change", () => selectInvoiceAiImage([...els.invoiceAiImage.files]));
    els.invoiceAiDrop.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (!invoiceAi.request) els.invoiceAiDrop.classList.add("is-dragging");
    });
    els.invoiceAiDrop.addEventListener("dragleave", (event) => {
      if (!els.invoiceAiDrop.contains(event.relatedTarget)) els.invoiceAiDrop.classList.remove("is-dragging");
    });
    els.invoiceAiDrop.addEventListener("drop", (event) => {
      event.preventDefault();
      els.invoiceAiDrop.classList.remove("is-dragging");
      selectInvoiceAiImage([...event.dataTransfer.files]);
    });
    els.invoiceModal.addEventListener("paste", (event) => {
      if (els.invoiceAiPanel.hidden || !event.clipboardData?.files.length) return;
      event.preventDefault();
      selectInvoiceAiImage([...event.clipboardData.files]);
    });
    els.invoiceAiRead.addEventListener("click", readInvoiceWithAi);
    /* Schimbarea furnizorului reverifică numărul existent, inclusiv în modul de editare. */
    els.invoiceSupplier.addEventListener("change", () => {
      els.invoiceSupplier.removeAttribute("data-ai-review");
      updateInvoiceDuplicateFeedback();
    });

    /* Normalizează în timpul tastării; propagă numărul complet numai la ieșirea din câmp. */
    els.invoiceDefaultPlate.addEventListener("input", () => {
      els.invoiceDefaultPlate.value = normalizePlate(els.invoiceDefaultPlate.value);
    });
    els.invoiceDefaultPlate.addEventListener("change", applyInvoiceDefaultPlate);
    els.invoiceForm.addEventListener("input", (event) => {
      if (els.invoiceAiPanel.contains(event.target)) return;
      event.target.removeAttribute("data-ai-review");
      if (event.target.matches('[data-field="plate"]')) event.target.closest("tr").dataset.plateEdited = "true";
      if (event.target.matches('[data-field="markup"]')) event.target.closest("tr").dataset.markupEdited = "true";
      clearInvoiceErrorMessage();
      if (event.target.matches(".is-invalid")) {
        event.target.classList.remove("is-invalid");
        event.target.removeAttribute("aria-invalid");
      }
      /* După detectare, corectarea numărului șterge imediat avertizarea; echivalentele rămân invalide. */
      if (event.target === els.invoiceNumber && !els.invoiceNumberDuplicate.hidden) updateInvoiceDuplicateFeedback();
      updateInvoiceFormTotals();
    });

    els.invoiceForm.addEventListener("focusout", (event) => {
      /* Majuscule la ieșirea din cod: păstrează caracterele și cursorul în timpul editării. */
      if (event.target.matches('[data-field="code"]')) {
        event.target.value = event.target.value.toUpperCase();
        return;
      }
      if (event.target === els.invoiceNumber) {
        event.target.value = normalizeInvoiceNumber(event.target.value);
        updateInvoiceDuplicateFeedback();
        return;
      }
      if (event.target.matches('[data-field="name"]')) {
        event.target.value = formatPartName(event.target.value);
        return;
      }
      if (event.target.matches('[data-field="plate"]')) {
        event.target.value = normalizePlate(event.target.value);
      }
    });

    els.invoiceLinesBody.addEventListener("wheel", (event) => {
      const numericField = event.target.closest('input[data-field="price"], input[data-field="vat"], input[data-field="markup"]');
      if (!numericField || document.activeElement !== numericField) return;
      event.preventDefault();
    }, { passive: false });

    els.invoiceForm.addEventListener("keydown", (event) => {
      /* Enter avansează numai prin inputurile liniilor; Tab rămâne nativ. */
      if (event.key !== "Enter" || event.isComposing || event.defaultPrevented || !event.target.matches("input")) return;
      if (event.target === invoiceUi.datePicker?.altInput || event.target.closest(".flatpickr-calendar")) return;
      event.preventDefault();
      if (event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
      const row = event.target.closest("tr[data-line-id]");
      if (!row) return;
      const fields = [...row.querySelectorAll("input[data-field]:not([disabled])")];
      const nextField = fields[fields.indexOf(event.target) + 1];
      if (nextField) nextField.focus();
      else lineField(row.nextElementSibling || addInvoiceLine(false), "name")?.focus();
    });

    els.invoiceLinesBody.addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-line]");
      if (!removeButton) return;
      const rows = invoiceLineRows();
      if (rows.length <= 1 || removeButton.disabled) return;
      const row = removeButton.closest("tr");
      const nextRow = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      renumberInvoiceLines();
      updateInvoiceFormTotals();
      lineField(nextRow, "name")?.focus();
    });

    /* Formularul de furnizor */
    els.addSupplierBtn.addEventListener("click", (event) => openSupplierModal(null, event.currentTarget));
    els.supplierModalClose.addEventListener("click", () => closeSupplierModal());
    els.supplierCancel.addEventListener("click", () => closeSupplierModal());
    els.supplierForm.addEventListener("submit", saveSupplier);
    els.addSupplierBank.addEventListener("click", () => {
      clearSupplierErrorMessage();
      addSupplierBankRow({}, true);
    });

    els.supplierForm.addEventListener("input", (event) => {
      normalizeSupplierField(event.target, true);
      clearSupplierErrorMessage();
      if (event.target.matches(".is-invalid")) {
        event.target.classList.remove("is-invalid");
        event.target.removeAttribute("aria-invalid");
      }
    });

    els.supplierForm.addEventListener("focusout", (event) => {
      normalizeSupplierField(event.target, false);
      if (event.target.matches("input[data-trim], textarea[data-trim]")) {
        event.target.value = event.target.value.trim();
      }
    });

    els.supplierForm.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !event.target.matches("input")) return;
      event.preventDefault();
    });

    els.supplierBankList.addEventListener("click", (event) => {
      const removeButton = event.target.closest("[data-remove-bank]");
      if (!removeButton) return;
      const row = removeButton.closest("[data-bank-row]");
      const nextRow = row.nextElementSibling || row.previousElementSibling;
      clearSupplierErrorMessage();
      row.remove();
      renumberSupplierBanks();
      if (nextRow && nextRow.isConnected) {
        nextRow.querySelector('[data-bank-field="iban"]')?.focus();
      } else {
        els.addSupplierBank.focus();
      }
    });

    /* Escape închide drawer-ul mobil, dacă nu există un modal deschis */
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !els.infoModal.hidden || !els.invoiceModal.hidden || !els.supplierModal.hidden || !els.assignmentModal.hidden || !els.returnModal.hidden || !els.dfModal.hidden || !els.warehouseModal.hidden || els.associationModal.open) return;
      if (els.detailsPanel.classList.contains("is-open")) clearSelection();
    });
  };

  /* Starea conexiunii și setarea Admin folosesc controale compacte, în afara registrelor. */
  const init = async () => {
    cacheElements(); initInvoiceDatePicker(); bindEvents();
    const app = document.querySelector(".ep-app");
    const message = document.getElementById("epConnectionMessage");
    const notice = document.getElementById("epConnectionNotice");
    const refresh = document.getElementById("epRefresh");
    const recover = document.getElementById("epRecover");
    const login = document.getElementById("epLogin");
    const defaultsPanel = document.getElementById("epDefaultPanel");
    const defaultsInput = document.getElementById("epDefaultMarkup");
    let currentDefault = null;
    /* Nu păstrăm o bară goală la lucru; la acces pierdut rămâne disponibil același refresh. */
    const showError = (error) => {
      message.textContent = error.message; notice.hidden = false; refresh.hidden = false;
      if (app.hidden) message.after(refresh);
    };
    /* Recuperarea unei cereri incerte rămâne accesibilă și în dialogul care acoperă antetul. */
    const modalForms = [els.invoiceForm, els.supplierForm, els.assignmentForm, els.returnForm, els.warehouseForm, els.associationForm];
    modalForms.forEach((form) => {
      const button = document.createElement("button");
      button.type = "button"; button.className = "ep-button ep-button-ghost ep-recover-inline";
      button.textContent = "Reverifică salvarea anterioară"; button.hidden = true;
      button.addEventListener("click", () => API.recover().catch(showError));
      form.querySelector(".ep-modal-foot").append(button);
    });
    refresh.addEventListener("click", () => API.load().catch(showError));
    recover.addEventListener("click", () => API.recover().catch(showError));
    document.getElementById("epDefaultForm").addEventListener("submit", async (event) => {
      event.preventDefault();
      const value = readFormNumber(defaultsInput.value), button = event.currentTarget.querySelector("button");
      if (!Number.isFinite(value) || value <= 0) { showError(new Error("Coeficientul trebuie să fie pozitiv.")); return; }
      button.disabled = true;
      try {
        await API.write("ep_set_default", { coeficient_df: formNumberText(defaultsInput.value), expected_coeficient_df: currentDefault });
        showToast("Implicit actualizat", "Se aplică numai liniilor nou create.");
      } catch (error) { showError(error); }
      finally { button.disabled = false; }
    });
    window.addEventListener("ep:recovered", () => {
      [invoiceUi,supplierUi,assignmentUi,warehouseUi,returnUi,associationUi].forEach((ui) => { ui.saving = false; });
      [closeInvoiceModal,closeSupplierModal,closeAssignmentModal,closeWarehouseModal,closeReturnModal,closeAssociationModal].forEach((close) => close({ restoreFocus: false }));
      showToast("Salvare reverificată", "Rezultatul cererii anterioare a fost confirmat în HUB.");
    });
    try {
      await API.init({
        onData: (data) => { Object.assign(DATA, data); renderAll(); },
        onState: (status) => {
          /* cât se încarcă registrul: structura este vizibilă, comenzile care depind de date rămân blocate */
          const wasLoading = app.classList.contains("is-loading");
          app.classList.toggle("is-loading", status.loading);
          app.querySelectorAll(".ep-tabbar, .ep-toolbar, #partsSelectAll, .ep-list-head-actions, #epDefaultPanel")
            .forEach((area) => { area.inert = status.loading; });
          if (status.loading) { renderToolbar(); renderKpis(); }
          else if (wasLoading && status.stale) els.kpiGrid.replaceChildren(); /* eșec: fără indicatori cu zero */
          app.hidden = !status.profile; app.inert = !status.profile;
          modalForms.forEach((form) => {
            form.inert = status.busy || !status.profile;
            form.querySelector(".ep-recover-inline").hidden = !status.pending || status.busy || !status.profile;
            form.querySelectorAll("input,select,textarea").forEach((input) => {
              if (status.pending && !status.busy) {
                if (!("epDisabled" in input.dataset)) input.dataset.epDisabled = String(input.disabled);
                input.disabled = true;
              } else if (!status.pending && "epDisabled" in input.dataset) {
                input.disabled = input.dataset.epDisabled === "true"; delete input.dataset.epDisabled;
              }
            });
          });
          if (!status.profile) {
            [invoiceUi,supplierUi,assignmentUi,warehouseUi,returnUi,associationUi].forEach((ui) => { ui.saving = false; });
            [closeInvoiceModal,closeSupplierModal,closeAssignmentModal,closeWarehouseModal,closeReturnModal,closeAssociationModal].forEach((close) => close({ restoreFocus: false }));
          }
          message.textContent = status.message;
          notice.hidden = Boolean(status.profile) && (status.loading || (!status.stale && !status.pending));
          if (status.profile) { if (refresh.parentElement !== els.tabs.parentElement) els.tabs.after(refresh); }
          else message.after(refresh);
          refresh.hidden = false; refresh.disabled = status.busy || status.loading;
          recover.hidden = !status.pending || status.busy || status.loading; recover.disabled = status.busy;
          login.hidden = Boolean(status.profile);
          defaultsPanel.hidden = Number(status.profile?.rol_id) !== 1;
          els.newInvoiceBtn.disabled = status.busy || status.stale || status.pending;
          els.addSupplierBtn.disabled = status.busy || status.stale || status.pending;
          renderBulkBar();
          if (currentDefault !== status.defaults.coeficient_df) {
            currentDefault = status.defaults.coeficient_df; defaultsInput.value = currentDefault;
          }
          document.querySelector(".ep-tabbar-note span").textContent = new Date().toLocaleString("ro-RO");
        }
      });
    } catch (error) { app.hidden = true; showError(error); }
  };
  init();
})();
