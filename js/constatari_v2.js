const cars = [];
let selectedId = 1,
  activeTab = "general",
  activeFilter = "all",
  editing = false,
  creating = false;
/* draft local primit din C&N; nu este scris în Supabase înainte de salvare */
let cnConstatareDraft = null;
/* starea lookup-ului manual rămâne locală și nu scrie nimic înainte de Salvare */
let manualPlateLookupLinks = null;
let manualPlateAutofill = null;
let manualPlateLookupPromise = null;
let manualPlateLookupGeneration = 0;
let listErrorMessage = "";
/* Diagnostic HUB: raportare non-blocantă; trimite doar modul, operație, cod și mesajul erorii Supabase (fără câmpuri de formular, VIN, număr de înmatriculare sau date client) */
function reportConstatariDiagnostic(operatie, error, severitate, rezumat) {
  try {
    if (!window.HubDiag) return;
    const code = error && typeof error.code === "string" ? error.code : "";
    /* mesajul se trimite numai pentru erori cu cod (Supabase/Postgres); celelalte pot conține text liber */
    const detalii = { code: code || undefined, message: code ? String(error.message || "").slice(0, 200) : undefined };
    window.HubDiag.report({ modul: "Constatări v2", operatie, severitate: severitate || "medium", rezumat, detalii });
  } catch (_) { /* diagnosticul nu afectează fluxul */ }
}
let servicePeople = [];
let servicePeopleLoaded = false;
let servicePeopleError = false;
let detailMessage = "";
let constatariV2AccessGranted = false;
let canGenerateFinalEstimate = false;
let auditActorPromise = null;
let refreshTimer = null;
let localTimeTimer = null;
let hasUnsavedChanges = false;
let activeLoadCarsPromise = null;
let loadCarsGeneration = 0;
let _selectionInFlight = false;
let _detailDirtyListenerAttached = false;
let _beforeunloadHandler = null;
let finalEstimatePreview = null;
let finalEstimatePreviewDirty = false;
let finalEstimateModalOpen = false;
let finalEstimateLastFocus = null;
let finalEstimateOpenGeneration = 0;
let finalEstimateItemSequence = 0;
let finalEstimateSaving = false;
let finalEstimateSavedId = null;
let finalEstimateLookupGeneration = 0;
const finalEstimateByConstatare = new Map();
const departmentRows = new Map();
const loadedDepartmentCarIds = new Set();
const departmentAssignments = new Map();
const waitingIntervals = new Map();
const auditLogsByCar = new Map();
const deptData = {
  mechanic: { title: "Mecanică", db: "Mecanica", hasElements: false },
  electric: { title: "Electrică", db: "Electrica", hasElements: false },
  paint: { title: "Vopsitorie", db: "Vopsitorie", hasElements: true },
  prep: { title: "Pregătire", db: "Tinichigerie/Pregatire", hasElements: true },
  /* configurarea departamentului Detailing; formularul compact nu expune piese sau elemente */
  detailing: {
    title: "Detailing",
    db: "Detailing",
    hasElements: false,
    compactFields: true,
  },
};
const assignmentDepartments = {
  mechanic: ["Mecanica"],
  electric: ["Electrica"],
  paint: ["Vopsitorie"],
  prep: ["Tinichigerie/Pregatire"],
  /* denumirea exactă folosită în service_personal pentru Detailing */
  detailing: ["Detailing"],
};
function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
function statusClass(s) {
  return s === "work"
    ? "work"
    : s === "wait"
      ? "wait"
      : s === "done"
        ? "done"
        : "archived";
}
function formatDateRO(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ro-RO");
}
function formatDateTimeRO(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ro-RO", {
    dateStyle: "short",
    timeStyle: "short",
  });
}
function formatCompactDuration(ms) {
  const totalMinutes = Math.max(0, Math.floor(Number(ms || 0) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days) return `${days} ${days === 1 ? "zi" : "zile"} ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return `${minutes} min`;
}
function formatServiceDuration(startValue, endValue) {
  if (!startValue) return "—";
  const start = new Date(startValue);
  const end = endValue ? new Date(endValue) : new Date();
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "—";
  return formatCompactDuration(end - start);
}
function formatKm(value) {
  if (value === null || value === undefined || value === "") return "";
  const nr = Number(value);
  return Number.isFinite(nr) ? nr.toLocaleString("ro-RO") : String(value);
}
function formatServiceDays(startValue, endValue) {
  return formatServiceDuration(startValue, endValue);
}
function normalizePlate(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}
function normalizeUpperTrim(value) {
  return String(value || "").trim().toUpperCase();
}
function parseNullableKm(value) {
  const digits = String(value || "").replace(/\D+/g, "");
  return digits ? Number(digits) : null;
}
function getWaitingMs(constatareId) {
  return (waitingIntervals.get(Number(constatareId)) || []).reduce(
    (total, interval) => {
      const start = new Date(interval.inceput);
      const end = interval.sfarsit ? new Date(interval.sfarsit) : new Date();
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()))
        return total;
      return total + Math.max(0, end - start);
    },
    0,
  );
}
function isTextEntryActive() {
  const active = document.activeElement;
  if (!active) return false;
  const tag = active.tagName?.toLowerCase();
  return tag === "input" || tag === "textarea";
}
function limitAuditText(value, max = 150) {
  const text = String(value || "")
    .replace(/[{}[\]"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
/* config pentru textarea-urile cu linii multiple: placeholder cu \n pentru exemple vizibile */
const MULTILINE_FIELD_CONFIG = {
  complaint: {
    placeholder:
      "Introduceți fiecare defecțiune reclamată pe un rând separat:\n\nMotorul nu mai trage\nSe aude o bătaie pe față\nMartor motor aprins",
  },
  mechanic_constatari: {
    placeholder:
      "Introduceți fiecare defecțiune pe un rând separat:\n\nBucșă braț dreapta cu joc\nDPF colmatat\nPierdere ulei motor",
  },
  mechanic_lucrari: {
    placeholder:
      "Introduceți fiecare lucrare pe un rând separat:\n\nDPF demontat și trimis la curățat\nBucșă braț înlocuită\nRevizie motor efectuată",
  },
  mechanic_piese: {
    placeholder:
      "Introduceți fiecare piesă sau material pe un rând separat:\n\nBucșă braț dreapta\nUlei motor 5W30\nFiltru de ulei",
  },
  electric_constatari: {
    placeholder:
      "Introduceți fiecare defecțiune pe un rând separat:\n\nAlternatorul nu încarcă\nEroare senzor ABS dreapta\nBec poziție stânga nefuncțional",
  },
  electric_lucrari: {
    placeholder:
      "Introduceți fiecare lucrare pe un rând separat:\n\nAlternator verificat\nSenzor ABS înlocuit\nInstalație electrică reparată",
  },
  electric_piese: {
    placeholder:
      "Introduceți fiecare piesă sau material pe un rând separat:\n\nSenzor ABS dreapta\nBec poziție\nCablu electric",
  },
  paint_elemente: {
    placeholder:
      "Introduceți fiecare element sau lucrare pe un rând separat:\n\nAripă dreapta față îndoită\nBară față zgâriată\nPortieră stânga lovită",
  },
  paint_constatari: {
    placeholder:
      "Introduceți fiecare defecțiune pe un rând separat:\n\nAripă dreapta față îndoită\nBară față zgâriată\nPortieră stânga lovită",
  },
  paint_lucrari: {
    placeholder:
      "Introduceți fiecare lucrare pe un rând separat:\n\nAripă dreapta față îndreptată\nBară față vopsită\nPortieră stânga reparată",
  },
  paint_piese: {
    placeholder:
      "Introduceți fiecare piesă sau material pe un rând separat:\n\nChit auto\nGrund\nVopsea și lac",
  },
  prep_elemente: {
    placeholder:
      "Introduceți fiecare problemă pe un rând separat:\n\nSuprafață cu zgârieturi\nStrat vechi de vopsea deteriorat\nElement nepregătit pentru vopsire",
  },
  prep_constatari: {
    placeholder:
      "Introduceți fiecare problemă pe un rând separat:\n\nSuprafață cu zgârieturi\nStrat vechi de vopsea deteriorat\nElement nepregătit pentru vopsire",
  },
  prep_lucrari: {
    placeholder:
      "Introduceți fiecare operațiune pe un rând separat:\n\nSuprafață șlefuită\nGrund aplicat\nElement pregătit pentru vopsire",
  },
  prep_piese: {
    placeholder:
      "Introduceți fiecare material pe un rând separat:\n\nHârtie abrazivă\nGrund\nBandă de mascare",
  },
  /* exemplele Detailing rămân exclusiv placeholder și nu sunt salvate */
  detailing_constatari: {
    placeholder:
      "Introduceți fiecare problemă pe un rând separat:\n\nUșă șofer zgâriată, necesită polish\nJantele necesită polish\nPlasticele interioare prezintă zgârieturi",
  },
  detailing_lucrari: {
    placeholder:
      "Introduceți fiecare serviciu sau lucrare pe un rând separat:\n\nPolish ușă șofer\nPolish faruri\nAplicare folie geamuri spate și lunetă",
  },
};

/* normalizează liniile de text: trim, elimină markere listă, spații duplicate, uppercase ro-RO */
function normalizeMultilineItems(value) {
  const lines = String(value || "")
    .split("\n")
    .map((line) => {
      let trimmed = line.trim();
      /* elimină markere de listă de la începutul liniei: •, -, –, — */
      trimmed = trimmed.replace(/^[\s•\-–—]+/, "");
      /* elimină spațiile redundante în interiorul liniei */
      trimmed = trimmed.replace(/\s+/g, " ").trim();
      return trimmed;
    })
    .filter((line) => line.length > 0)
    .map((line) => line.toLocaleUpperCase("ro-RO"));
  return lines.join("\n");
}

/* generează doar containerul de avertisment pentru virgule (fără exemple permanente) */
function buildMultilineHelperHtml(configKey) {
  if (!configKey) return "";
  return `<div class="multiline-comma-warning hidden" data-ml-warning="${configKey}">Dacă sunt poziții diferite, introduceți fiecare poziție pe un rând separat.</div>`;
}

/* verifică dacă există mai multe virgule pe același rând și arată/ascunde avertismentul */
function checkCommaWarning(textareaEl, warningEl) {
  if (!warningEl) return;
  const lines = String(textareaEl.value || "").split("\n");
  const hasMultipleCommas = lines.some(
    (line) => (line.match(/,/g) || []).length >= 2,
  );
  warningEl.classList.toggle("hidden", !hasMultipleCommas);
}

/* atributează blur pentru normalizare și input pentru avertismentul de virgulă la un textarea */
function attachMultilineListeners(textareaEl, configKey) {
  if (!textareaEl) return;
  const warningEl = document.querySelector(
    `[data-ml-warning="${configKey}"]`,
  );

  /* avertisment virgule - la input */
  textareaEl.addEventListener("input", () => {
    checkCommaWarning(textareaEl, warningEl);
  });
  /* verificare inițială în cazul în care se încarcă date salvate cu virgule */
  checkCommaWarning(textareaEl, warningEl);

  /* normalizare la blur - fără a reseta dirty state */
  textareaEl.addEventListener("blur", () => {
    const original = textareaEl.value;
    const normalized = normalizeMultilineItems(original);
    if (original !== normalized) {
      textareaEl.value = normalized;
      checkCommaWarning(textareaEl, warningEl);
    }
  });
}

/* atașează listeneri pentru toate textarea-urile cu linii multiple din panoul de detalii */
function attachAllMultilineListeners() {
  const pane = document.querySelector("#detailPane");
  if (!pane) return;

  /* sesizarea clientului - tab general */
  const complaintTa = pane.querySelector('[data-key="complaint"]');
  if (complaintTa) attachMultilineListeners(complaintTa, "complaint");

  /* departamente - în funcție de tabul activ (incl. piese_materiale acum) */
  const deptKeyMap = {
    mechanic: {
      constatari: "mechanic_constatari",
      lucrari: "mechanic_lucrari",
      piese: "mechanic_piese",
    },
    electric: {
      constatari: "electric_constatari",
      lucrari: "electric_lucrari",
      piese: "electric_piese",
    },
    paint: {
      elemente: "paint_elemente",
      constatari: "paint_constatari",
      lucrari: "paint_lucrari",
      piese: "paint_piese",
    },
    prep: {
      elemente: "prep_elemente",
      constatari: "prep_constatari",
      lucrari: "prep_lucrari",
      piese: "prep_piese",
    },
    /* listenerii comuni pentru cele două câmpuri Detailing */
    detailing: {
      constatari: "detailing_constatari",
      lucrari: "detailing_lucrari",
    },
  };

  if (deptKeyMap[activeTab]) {
    const map = deptKeyMap[activeTab];
    const constatariTa = pane.querySelector('[data-dept-key="constatari"]');
    const lucrariTa = pane.querySelector('[data-dept-key="lucrari_efectuate"]');
    const elementeTa = pane.querySelector(
      '[data-dept-key="elemente_lucrate"]',
    );
    const pieseTa = pane.querySelector('[data-dept-key="piese_materiale"]');

    if (map.constatari && constatariTa)
      attachMultilineListeners(constatariTa, map.constatari);
    if (map.lucrari && lucrariTa)
      attachMultilineListeners(lucrariTa, map.lucrari);
    if (map.elemente && elementeTa)
      attachMultilineListeners(elementeTa, map.elemente);
    if (map.piese && pieseTa)
      attachMultilineListeners(pieseTa, map.piese);
  }
}

const CONFIRM_DIRTY_MESSAGE = "Există modificări nesalvate. Doriți să renunțați la ele?";
function confirmDiscardUnsaved() {
  if (!hasUnsavedChanges) return true;
  return window.confirm(CONFIRM_DIRTY_MESSAGE);
}
function removeBeforeunload() {
  if (_beforeunloadHandler) {
    window.removeEventListener("beforeunload", _beforeunloadHandler);
    _beforeunloadHandler = null;
  }
}
function ensureBeforeunload() {
  if (!_beforeunloadHandler) {
    _beforeunloadHandler = (event) => {
      event.preventDefault();
      event.returnValue = "";
      return "";
    };
    window.addEventListener("beforeunload", _beforeunloadHandler);
  }
}
function updateDirtyUI() {
  const label = document.getElementById("dirtyLabel");
  if (label) {
    label.classList.toggle("hidden", !hasUnsavedChanges);
  }
  if (hasUnsavedChanges) {
    ensureBeforeunload();
  } else {
    removeBeforeunload();
  }
}
function markDirty() {
  if (hasUnsavedChanges) return;
  hasUnsavedChanges = true;
  updateDirtyUI();
}
function clearDirtyState() {
  hasUnsavedChanges = false;
  updateDirtyUI();
}
function attachDirtyListener() {
  if (_detailDirtyListenerAttached) return;
  const pane = document.querySelector("#detailPane");
  if (!pane) return;
  _detailDirtyListenerAttached = true;
  const handler = (event) => {
    const target = event.target;
    if (!target || typeof target.matches !== "function") return;
    if (!target.matches("input, textarea, select")) return;
    if (!event.isTrusted) return;
    if (target.closest(".permission-gated"));
    markDirty();
  };
  pane.addEventListener("input", handler);
  pane.addEventListener("change", handler);
}
async function getAuditActor() {
  if (!auditActorPromise) {
    auditActorPromise = (async () => {
      try {
        const { data: sessionData, error: sessionError } =
          await supabaseClient.auth.getSession();
        if (sessionError) throw sessionError;
        const user = sessionData?.session?.user;
        if (!user?.id) return { user_id: null, user_name: "" };
        const { data: profile, error: profileError } = await supabaseClient
          .from("auth_profiles")
          .select("porecla, email")
          .eq("id", user.id)
          .maybeSingle();
        if (profileError) throw profileError;
        return {
          user_id: user.id,
          user_name: profile?.porecla || profile?.email || user.email || "",
        };
      } catch (error) {
        console.error(error);
        return { user_id: null, user_name: "" };
      }
    })();
  }
  return auditActorPromise;
}
/* numărul auto citit din fișă pentru audit; lipsa lui nu blochează operația */
async function readAuditPlate(constatareId) {
  try {
    const { data } = await supabaseClient.from("constatari").select("nr_inmatriculare").eq("id", constatareId).maybeSingle();
    return data?.nr_inmatriculare || "";
  } catch (error) {
    console.error("Audit Constatari:", error);
    return "";
  }
}
/* descrierea păstrează numărul auto de la momentul operației și identificatorul fișei */
async function logConstatariAudit(constatareId, actiune, descriere, plate = "") {
  try {
    if (!constatareId) return;
    const actor = await getAuditActor();
    const payload = {
      modul: "Constatari",
      actiune,
      descriere: `${plate ? `${limitAuditText(plate, 20)} · ` : ""}constatare #${constatareId} · ${limitAuditText(descriere, 180)}`,
      entitate: "constatare",
      entitate_id: String(constatareId),
      user_id: actor.user_id,
      user_name: actor.user_name,
    };
    if (typeof window.addAuditLog === "function") {
      await window.addAuditLog(payload);
      return;
    }
    const { error } = await supabaseClient.from("audit_logs").insert(payload);
    if (error) throw error;
  } catch (error) {
    console.error("Audit Constatari:", error);
  }
}
function mapDepartmentStatusToDb(value) {
  const normalized = String(value || "").replace(/[⚪🔵🟠🟢]/g, "").trim();
  if (normalized === "În lucru") return "În lucru";
  if (normalized === "Așteptare piese") return "Așteptare piese";
  if (normalized === "Finalizat") return "Finalizat";
  return "De făcut";
}
function mapDepartmentStatusToUi(value) {
  const normalized = String(value || "").replace(/[⚪🔵🟠🟢]/g, "").trim();
  if (normalized === "În lucru") return "🔵 În lucru";
  if (normalized === "Așteptare piese") return "🟠 Așteptare piese";
  if (normalized === "Finalizat") return "🟢 Finalizat";
  return "⚪ De făcut";
}
function mapStatusToDb(value) {
  const normalized = String(value || "").replace(/[🔵🟠🟢⚫]/g, "").trim();
  if (normalized === "Așteptare piese") return "Asteptare piese";
  if (normalized === "Finalizat") return "Finalizat";
  if (normalized === "Arhivat") return "Arhivat";
  return "In lucru";
}
function getServicePeopleForAssignment(key) {
  const departments = assignmentDepartments[key] || [];
  return servicePeople.filter((person) =>
    departments.includes(String(person.departament || "")),
  );
}
function normalizeDepartmentLabel(value) {
  const normalized = String(value || "")
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (normalized === "mecanica") return "mechanic";
  if (normalized === "electrica") return "electric";
  if (normalized === "vopsitorie") return "paint";
  if (
    normalized === "pregatire" ||
    normalized === "tinichigerie/pregatire" ||
    normalized === "tinichigerie/pregătire"
  ) {
    return "prep";
  }
  if (normalized === "detailing") return "detailing";
  return "";
}
function getDepartmentKeyFromDb(value) {
  return normalizeDepartmentLabel(value);
}
function getDepartmentRowsForCar(constatareId) {
  return departmentRows.get(Number(constatareId)) || {};
}
function getDepartmentRow(constatareId, key) {
  return getDepartmentRowsForCar(constatareId)[deptData[key]?.db] || null;
}
function getDepartmentAssignmentsForCar(constatareId, key) {
  const all = departmentAssignments.get(Number(constatareId)) || {};
  return all[deptData[key]?.db] || [];
}
function parseFallbackResponsibleNames(value, key) {
  return String(value || "")
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .reduce((names, item) => {
      const [department, ...nameParts] = item.split(":");
      const name = nameParts.join(":").trim();
      if (normalizeDepartmentLabel(department) === key && name) names.push(name);
      return names;
    }, []);
}
function getDepartmentResponsibleNames(c, key) {
  const assignedNames = getDepartmentAssignmentsForCar(c.id, key)
    .map((person) => String(person?.nume || "").trim())
    .filter(Boolean);
  return assignedNames.length
    ? assignedNames
    : parseFallbackResponsibleNames(c.responsabili, key);
}
function parseFallbackAssignedDepartmentKeys(value) {
  return String(value || "")
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => normalizeDepartmentLabel(item.split(":")[0]))
    .filter(Boolean);
}
function getAssignedDepartmentKeys(constatareId, fallbackResponsabili = "") {
  const all = departmentAssignments.get(Number(constatareId)) || {};
  const assignedKeys = Object.values(deptData)
    .filter((dept) => (all[dept.db] || []).length)
    .map((dept) => getDepartmentKeyFromDb(dept.db))
    .filter(Boolean);
  return assignedKeys.length
    ? assignedKeys
    : parseFallbackAssignedDepartmentKeys(fallbackResponsabili);
}
function isReadyForFinalization(constatareId, fallbackResponsabili = "") {
  const assignedKeys = getAssignedDepartmentKeys(
    constatareId,
    fallbackResponsabili,
  );
  if (!assignedKeys.length) return false;
  return assignedKeys.every(
    (key) => getDepartmentRow(constatareId, key)?.status === "Finalizat",
  );
}
function parseResponsabiliAssignments(value) {
  return String(value || "")
    .split("|")
    .map((item) => item.trim())
    .filter(Boolean)
    .reduce((acc, item) => {
      const [department, ...nameParts] = item.split(":");
      const name = nameParts.join(":").trim();
      const deptKey = normalizeDepartmentLabel(department);
      if (deptKey && name) acc[deptKey] = name;
      return acc;
    }, {});
}
function buildResponsabiliValue() {
  return Object.keys(deptData)
    .map((key) => {
      const select = document.querySelector(`[data-assignment="${key}"]`);
      const selectedId = String(select?.value || "").trim();
      if (!selectedId) return "";
      const personName =
        servicePeople.find((person) => String(person.id) === selectedId)?.nume || "";
      if (!personName) return "";
      return `${deptData[key].title}: ${personName}`;
    })
    .filter(Boolean)
    .join(" | ");
}
/* ID-urile service_personal selectate în formular (cele din option value), fără parsare de nume; null dacă personalul nu e încărcat */
function getSelectedAssignmentPersonIds() {
  if (!servicePeopleLoaded || servicePeopleError) return null;
  const ids = Object.keys(deptData)
    .map((key) => Number(document.querySelector(`[data-assignment="${key}"]`)?.value))
    .filter((id) => Number.isFinite(id) && id > 0);
  return [...new Set(ids)];
}
/* sincronizează constatari_repartizari cu selecțiile din formular (toate departamentele); constatari.responsabili rămâne neschimbat */
async function syncConstatareAssignments(constatareId, personIds) {
  if (!Array.isArray(personIds)) {
    throw new Error("lista personalului nu a putut fi încărcată");
  }
  const cid = Number(constatareId);
  const desired = new Set(personIds.map(Number));
  const actor = await getAuditActor();
  const nowIso = new Date().toISOString();
  const readRows = async () => {
    const { data, error } = await supabaseClient
      .from("constatari_repartizari")
      .select("id, service_personal_id, activ, retras_la, repartizat_la")
      .eq("constatare_id", cid);
    if (error) throw error;
    return data || [];
  };
  const rows = await readRows();
  const activeByPerson = new Map();
  rows.filter((r) => r.activ).forEach((r) => {
    const list = activeByPerson.get(Number(r.service_personal_id)) || [];
    list.push(r);
    activeByPerson.set(Number(r.service_personal_id), list);
  });

  /* retrage repartizările active care nu mai sunt în formular */
  const toRetire = rows
    .filter((r) => r.activ && !desired.has(Number(r.service_personal_id)))
    .map((r) => r.id);
  if (toRetire.length) {
    const { data, error } = await supabaseClient
      .from("constatari_repartizari")
      .update({ activ: false, retras_la: nowIso })
      .in("id", toRetire)
      .select("id");
    if (error) throw error;
    if ((data || []).length !== toRetire.length) {
      throw new Error("retragerea repartizărilor nu a fost confirmată");
    }
  }

  for (const personId of desired) {
    if (activeByPerson.has(personId)) continue; /* deja activ: nu se dublează */
    /* reactivează cea mai recentă repartizare inactivă, altfel inserează una nouă */
    const inactive = rows
      .filter((r) => !r.activ && Number(r.service_personal_id) === personId)
      .sort((a, b) => String(b.repartizat_la).localeCompare(String(a.repartizat_la)))[0];
    if (inactive) {
      const { data, error } = await supabaseClient
        .from("constatari_repartizari")
        .update({
          activ: true,
          retras_la: null,
          repartizat_la: nowIso,
          repartizat_de: actor.user_id || null,
        })
        .eq("id", inactive.id)
        .select("id");
      if (error && error.code !== "23505") throw error;
      if (!error && !(data || []).length) {
        throw new Error("reactivarea repartizării nu a fost confirmată");
      }
    } else {
      const { error } = await supabaseClient
        .from("constatari_repartizari")
        .insert({
          constatare_id: cid,
          service_personal_id: personId,
          activ: true,
          repartizat_la: nowIso,
          repartizat_de: actor.user_id || null,
        });
      /* 23505 = există deja o repartizare activă (index unic parțial): nu se dublează */
      if (error && error.code !== "23505") throw error;
    }
  }

  /* verificare finală: setul activ trebuie să fie exact cel selectat */
  const activeNow = (await readRows()).filter((r) => r.activ);
  const activeIds = activeNow.map((r) => Number(r.service_personal_id));
  const exact =
    activeIds.length === desired.size &&
    new Set(activeIds).size === activeIds.length &&
    activeIds.every((id) => desired.has(id));
  if (!exact) throw new Error("repartizările active nu corespund selecției");
}
/* rulează sincronizarea fără să arunce; întoarce textul erorii sau "" */
async function trySyncConstatareAssignments(constatareId, personIds) {
  try {
    await syncConstatareAssignments(constatareId, personIds);
    return "";
  } catch (error) {
    console.error("Sincronizare constatari_repartizari:", error);
    reportConstatariDiagnostic("sincronizare_repartizari", error, "medium", "Sincronizarea repartizărilor a eșuat");
    return `Repartizările structurate (constatari_repartizari) nu au putut fi sincronizate: ${error?.message || "eroare necunoscută"}. Textul „Responsabili” a fost salvat; verifică repartizarea.`;
  }
}
function renderAssignmentOptions(key, selectedName = "") {
  if (servicePeopleError) {
    return `<option value="">Nu s-a putut încărca personalul</option>`;
  }
  if (!servicePeopleLoaded) {
    return `<option value="">Se încarcă personalul...</option>`;
  }
  const people = getServicePeopleForAssignment(key);
  if (!people.length) {
    return `<option value="">— Fără persoane active —</option>`;
  }
  return `<option value="">— Nerepartizat —</option>${people
    .map((person) => {
      const name = String(person.nume || "").trim();
      const selected = name === selectedName ? "selected" : "";
      return `<option value="${person.id}" data-name="${escapeHtml(name)}" ${selected}>${escapeHtml(name)}</option>`;
    })
    .join("")}`;
}
function renderAssignmentSelect(key, selectedAssignments = {}) {
  return `<select class="control" data-assignment="${key}">${renderAssignmentOptions(key, selectedAssignments[key] || "")}</select>`;
}
function getEditableCarPayload(options = {}) {
  const { includeKmOut = true } = options;
  const currentCar = cars.find((car) => car.id === selectedId) || {};
  const getValue = (key, fallback = "") => {
    const element = document.querySelector(`[data-key="${key}"]`);
    return element ? element.value.trim() : fallback;
  };
  const normalizedPlate = normalizePlate(getValue("plate"));
  /* normalizează câmpul complaint la salvare și actualizează textarea-ul vizibil */
  const complaintEl = document.querySelector('[data-key="complaint"]');
  const normalizedComplaint = normalizeMultilineItems(
    complaintEl ? complaintEl.value : getValue("complaint"),
  );
  if (complaintEl && complaintEl.value !== normalizedComplaint) {
    complaintEl.value = normalizedComplaint;
  }
  const payload = {
    nr_inmatriculare: normalizedPlate,
    model_masina: normalizeUpperTrim(getValue("model")),
    serie_vin: normalizeUpperTrim(getValue("vin")),
    kilometraj: parseNullableKm(getValue("kmIn")),
    client: normalizeUpperTrim(getValue("client")),
    telefon: getValue("phone"),
    status: mapStatusToDb(document.querySelector("#statusSelect")?.value || ""),
    este_urgent: !!document.querySelector('.check-line input[type="checkbox"]')
      ?.checked,
    responsabili: buildResponsabiliValue(),
    defectiuni_client: normalizedComplaint || null,
    defectiuni_mecanic: getValue("mechanicDefects", currentCar.mechanicDefects || ""),
    observatii: getValue("observations"),
    /* constatare finală redactată de birou - coloana constatari.constatare_finala */
    constatare_finala: getValue("finalFinding") || null,
  };
  if (includeKmOut) {
    payload.km_iesire = parseNullableKm(getValue("kmOut"));
  }
  const plateInput = document.querySelector('[data-key="plate"]');
  if (plateInput) plateInput.value = normalizedPlate;
  const modelInput = document.querySelector('[data-key="model"]');
  if (modelInput) modelInput.value = payload.model_masina;
  const vinInput = document.querySelector('[data-key="vin"]');
  if (vinInput) vinInput.value = payload.serie_vin;
  const clientInput = document.querySelector('[data-key="client"]');
  if (clientInput) clientInput.value = payload.client;
  return payload;
}
/* normalizează valorile folosite numai pentru identificarea sigură în Clienți & Notificări */
function normalizeCnVin(value) {
  return normalizeUpperTrim(value).replace(/[^A-Z0-9]/g, "");
}
function normalizeCnPhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.startsWith("00") ? digits.slice(2) : digits;
}

/* același număr scris cu 0 sau cu prefixul 40 */
const cnPhoneKey = (value) => {
  const digits = normalizeCnPhone(value);
  return digits.startsWith("40") && digits.length === 11 ? "0" + digits.slice(2) : digits;
};
/* numerele dintr-un contact, inclusiv dintr-un câmp vechi de forma „a / b” */
const cnPhoneParts = (value) => String(value || "").split(/[\/;,]/).map(cnPhoneKey).filter(Boolean);
/* numărul există deja la client ca secundar sau într-un câmp combinat: principalul nu se suprascrie */
function cnPhoneMustKeepPrimary(contacts, phone) {
  const key = cnPhoneKey(phone);
  return (contacts || []).some((contact) => {
    const parts = cnPhoneParts(contact.valoare);
    return parts.includes(key) && (contact.este_principal !== true || parts.length > 1);
  });
}

/* citește toate paginile necesare pentru comparații normalizate în browser */
async function fetchAllCnRows(table, columns) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseClient
      .from(table)
      .select(columns)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < pageSize) return rows;
  }
}

/* confirmă explicit update-ul pentru ca un rând blocat de permisiuni să nu pară salvat */
async function updateCnRow(table, id, values) {
  const { data, error } = await supabaseClient
    .from(table)
    .update(values)
    .eq("id", id)
    .select("id")
    .single();
  if (error) throw error;
  if (!data?.id) throw new Error(`Update-ul din ${table} nu a fost confirmat.`);
  return data;
}

/* generează următorul cod CL-xxxxx și reîncearcă numai coliziunile de cod */
async function createCnClient(payload) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clients = await fetchAllCnRows("clienti", "id, cod_client");
    const maxCode = clients.reduce((max, row) => {
      const match = String(row.cod_client || "").match(/^CL-(\d{5})$/i);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);
    const clientPayload = {
      cod_client: `CL-${String(maxCode + 1).padStart(5, "0")}`,
      nume: payload.client || null,
      tip_client: "persoana",
      sursa_creare: "constatare",
      status_profil: [payload.client, payload.telefon, payload.nr_inmatriculare, payload.serie_vin, payload.model_masina].every((value) => String(value || "").trim()) ? "complet" : "de_completat",
    };
    const { data, error } = await supabaseClient
      .from("clienti")
      .insert(clientPayload)
      .select("id, cod_client")
      .single();
    if (!error) return data;
    if (error.code !== "23505") throw error;
  }
  throw new Error("Nu s-a putut genera un cod client unic după 3 încercări.");
}

/* leagă numai avansurile vechi fără vehicul care au același număr auto după normalizare */
async function linkUnassignedAdvancesToNewVehicle(vehicleId, vehiclePlate) {
  const normalizedPlate = normalizePlate(vehiclePlate);
  if (!vehicleId || !normalizedPlate) return 0;

  const pageSize = 1000;
  const matches = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabaseClient
      .from("evidente_avansuri")
      .select("id, nr_inmatriculare")
      .is("vehicle_id", null)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw error;
    const rows = data || [];
    rows.forEach((advance) => {
      if (normalizePlate(advance.nr_inmatriculare) === normalizedPlate) {
        matches.push(advance.id);
      }
    });
    if (rows.length < pageSize) break;
  }
  if (!matches.length) return 0;

  /* filtrul repetat pe NULL protejează rândurile legate concurent între citire și UPDATE */
  const { data: linkedRows, error: linkError } = await supabaseClient
    .from("evidente_avansuri")
    .update({ vehicle_id: vehicleId })
    .in("id", matches)
    .is("vehicle_id", null)
    .select("id, vehicle_id");
  if (linkError) throw linkError;
  if ((linkedRows || []).length !== matches.length) {
    throw new Error("Nu toate avansurile potrivite au fost confirmate după legare.");
  }
  return linkedRows.length;
}

/* rezolvă relațiile fără duplicate; conflictele cer verificare manuală */
async function resolveCnClientVehicle(payload) {
  const plate = normalizePlate(payload.nr_inmatriculare);
  const vin = normalizeCnVin(payload.serie_vin);
  if (!plate) {
    return { warning: "Integrarea Clienți & Notificări a fost oprită: lipsește numărul de înmatriculare. Verifică manual constatarea." };
  }

  const vehicles = await fetchAllCnRows(
    "clienti_vehicule",
    "id, client_id, nr_inmatriculare, serie_vin",
  );
  const plateMatches = vehicles.filter((row) => normalizePlate(row.nr_inmatriculare) === plate);
  if (plateMatches.length > 1) {
    return { warning: `Integrarea Clienți & Notificări a fost oprită: numărul ${plate} corespunde mai multor vehicule. Verifică manual.` };
  }
  if (plateMatches.length === 1) {
    const vehicle = plateMatches[0];
    const savedVin = normalizeCnVin(vehicle.serie_vin);
    if (vin && savedVin && vin !== savedVin) {
      return { warning: `Integrarea Clienți & Notificări a fost oprită: VIN-ul introdus nu corespunde vehiculului ${plate}. Verifică manual.` };
    }
    if (!vehicle.client_id) {
      return { warning: `Integrarea Clienți & Notificări a fost oprită: vehiculul ${plate} nu are client asociat. Verifică manual.` };
    }
    return { clientId: vehicle.client_id, vehicleId: vehicle.id, warnings: [] };
  }

  if (vin) {
    const vinMatches = vehicles.filter((row) => normalizeCnVin(row.serie_vin) === vin);
    if (vinMatches.length) {
      return { warning: `Integrarea Clienți & Notificări a fost oprită: VIN-ul ${vin} există deja pe alt vehicul. Verifică manual.` };
    }
  }

  const phone = normalizeCnPhone(payload.telefon);
  let clientId = null;
  let createdClient = false;
  if (phone) {
    const contacts = await fetchAllCnRows(
      "clienti_contacte",
      "id, client_id, tip, valoare, este_principal",
    );
    const matchingClientIds = [...new Set(contacts
      .filter((row) => String(row.tip || "").toLowerCase() === "telefon" && normalizeCnPhone(row.valoare) === phone)
      .map((row) => row.client_id)
      .filter((value) => value !== null && value !== undefined)
      .map(String))];
    if (matchingClientIds.length > 1) {
      return { warning: "Integrarea Clienți & Notificări a fost oprită: telefonul corespunde mai multor clienți. Verifică manual." };
    }
    if (matchingClientIds.length === 1) clientId = matchingClientIds[0];
  }

  const warnings = [];
  if (!clientId) {
    const client = await createCnClient(payload);
    clientId = client.id;
    createdClient = true;
    if (phone) {
      const { error: contactError } = await supabaseClient
        .from("clienti_contacte")
        .insert({ client_id: clientId, tip: "telefon", valoare: String(payload.telefon || "").trim(), este_principal: true, eticheta: "Principal" });
      if (contactError) {
        console.error("Contactul principal nu a putut fi creat:", contactError);
        warnings.push("Clientul a fost creat, dar telefonul principal nu a putut fi salvat; verifică manual contactele.");
      }
    }
  }

  const vehiclePayload = {
    client_id: clientId,
    nr_inmatriculare: plate,
    serie_vin: vin || null,
    marca_model: payload.model_masina || null,
  };
  if (Number.isFinite(payload.kilometraj) && payload.kilometraj >= 0) {
    vehiclePayload.kilometraj_curent = payload.kilometraj;
  }
  const { data: vehicle, error: vehicleError } = await supabaseClient
    .from("clienti_vehicule")
    .insert(vehiclePayload)
    .select("id, client_id")
    .single();
  if (vehicleError) {
    if (vehicleError.code === "23505") {
      return { warning: `Integrarea Clienți & Notificări a fost oprită: a apărut un conflict concurent pentru ${plate} sau VIN. Verifică manual.` };
    }
    throw vehicleError;
  }
  try {
    await linkUnassignedAdvancesToNewVehicle(vehicle.id, plate);
  } catch (advanceLinkError) {
    console.error("Legarea avansurilor vechi la vehiculul nou:", advanceLinkError);
    warnings.push(`Vehiculul a fost creat, dar avansurile vechi pentru ${plate} nu au putut fi legate automat; verifică manual.`);
  }
  return { clientId: vehicle.client_id, vehicleId: vehicle.id, warnings, createdClient };
}

/* completează legăturile numai după ce clientul și vehiculul au fost rezolvate sigur */
async function integrateNewConstatareWithCn(constatareId, payload) {
  let resolution;
  /* când ID-urile vin din dosarul C&N, validează relația fără o căutare după text */
  if (payload.client_id && payload.vehicle_id) {
    const { data: linkedVehicle, error: linkedVehicleError } = await supabaseClient
      .from("clienti_vehicule")
      .select("id, client_id")
      .eq("id", payload.vehicle_id)
      .eq("client_id", payload.client_id)
      .maybeSingle();
    if (linkedVehicleError) throw linkedVehicleError;
    if (!linkedVehicle) throw new Error("Vehiculul selectat nu mai aparține clientului C&N.");
    resolution = { clientId: linkedVehicle.client_id, vehicleId: linkedVehicle.id, warnings: [] };
  } else {
    resolution = await resolveCnClientVehicle(payload);
    if (resolution.warning) return resolution.warning;
  }
  const { data, error } = await supabaseClient
    .from("constatari")
    .update({ client_id: resolution.clientId, vehicle_id: resolution.vehicleId })
    .eq("id", constatareId)
    .select("id, client_id, vehicle_id")
    .single();
  if (error) throw error;
  if (!data?.client_id || !data?.vehicle_id) {
    throw new Error("Legăturile client_id și vehicle_id nu au fost confirmate.");
  }
  return resolution.warnings?.join(" ") || "";
}

/* validează numărul și VIN-ul înainte ca snapshot-ul constatării să fie actualizat */
async function validateLinkedVehicleIdentity(linkedCar, payload) {
  const vehicleId = linkedCar?.vehicleId;
  if (!linkedCar?.clientId || !vehicleId) {
    return { payload: { ...payload }, warnings: [] };
  }

  const { data: currentVehicle, error: currentVehicleError } = await supabaseClient
    .from("clienti_vehicule")
    .select("id, nr_inmatriculare, serie_vin")
    .eq("id", vehicleId)
    .maybeSingle();
  if (currentVehicleError) throw currentVehicleError;
  if (!currentVehicle) {
    return {
      payload: { ...payload },
      warnings: ["Vehiculul legat nu mai există în Clienți & Notificări. Verifică manual legătura."],
    };
  }

  const safePayload = { ...payload };
  const warnings = [];
  const requestedPlate = normalizePlate(payload.nr_inmatriculare);
  const currentPlate = normalizePlate(currentVehicle.nr_inmatriculare);
  const requestedVin = normalizeCnVin(payload.serie_vin);
  const currentVin = normalizeCnVin(currentVehicle.serie_vin);
  if (
    (requestedPlate && requestedPlate !== currentPlate)
    || (requestedVin && requestedVin !== currentVin)
  ) {
    const vehicles = await fetchAllCnRows(
      "clienti_vehicule",
      "id, nr_inmatriculare, serie_vin",
    );
    const otherVehicles = vehicles.filter(
      (row) => String(row.id) !== String(vehicleId),
    );

    if (
      requestedPlate
      && requestedPlate !== currentPlate
      && otherVehicles.some((row) => normalizePlate(row.nr_inmatriculare) === requestedPlate)
    ) {
      safePayload.nr_inmatriculare = currentPlate;
      warnings.push(`Numărul ${requestedPlate} este deja asociat altui vehicul.`);
    }
    if (
      requestedVin
      && requestedVin !== currentVin
      && otherVehicles.some((row) => normalizeCnVin(row.serie_vin) === requestedVin)
    ) {
      safePayload.serie_vin = currentVin;
      warnings.push(`VIN-ul ${requestedVin} este deja asociat altui vehicul.`);
    }
  }
  return { payload: safePayload, warnings };
}

/* sincronizează o constatare legată cu datele master, fără a șterge valori când formularul este gol */
async function syncLinkedConstatareToCn(linkedCar, payload) {
  const clientId = linkedCar?.clientId;
  const vehicleId = linkedCar?.vehicleId;
  if (!clientId || !vehicleId) return [];

  const now = new Date().toISOString();
  const warnings = [];
  const [{ data: client, error: clientError }, { data: vehicle, error: vehicleError }] = await Promise.all([
    supabaseClient
      .from("clienti")
      .select("id, nume, status_profil")
      .eq("id", clientId)
      .maybeSingle(),
    supabaseClient
      .from("clienti_vehicule")
      .select("id, client_id, nr_inmatriculare, serie_vin, marca_model, kilometraj_curent")
      .eq("id", vehicleId)
      .maybeSingle(),
  ]);
  if (clientError) throw clientError;
  if (vehicleError) throw vehicleError;
  if (!client) {
    return ["Clientul legat nu mai există în Clienți & Notificări. Verifică manual legătura."];
  }
  if (!vehicle) {
    return ["Vehiculul legat nu mai există în Clienți & Notificări. Verifică manual legătura."];
  }
  if (String(vehicle.client_id || "") !== String(clientId)) {
    return ["Vehiculul legat aparține altui client. Sincronizarea C&N a fost oprită pentru verificare manuală."];
  }

  const vehicles = await fetchAllCnRows(
    "clienti_vehicule",
    "id, nr_inmatriculare, serie_vin",
  );
  const otherVehicles = vehicles.filter((row) => String(row.id) !== String(vehicleId));
  const requestedPlate = normalizePlate(payload.nr_inmatriculare);
  const requestedVin = normalizeCnVin(payload.serie_vin);
  const vehicleUpdate = {};

  /* verifică unicitatea numărului și a VIN-ului înaintea oricărui update de vehicul */
  if (requestedPlate) {
    const plateConflict = otherVehicles.find(
      (row) => normalizePlate(row.nr_inmatriculare) === requestedPlate,
    );
    if (plateConflict) {
      warnings.push(`Numărul ${requestedPlate} există deja pe alt vehicul; numărul auto nu a fost sincronizat.`);
    } else if (requestedPlate !== normalizePlate(vehicle.nr_inmatriculare)) {
      vehicleUpdate.nr_inmatriculare = requestedPlate;
    }
  }
  if (requestedVin) {
    const vinConflict = otherVehicles.find(
      (row) => normalizeCnVin(row.serie_vin) === requestedVin,
    );
    if (vinConflict) {
      warnings.push(`VIN-ul ${requestedVin} există deja pe alt vehicul; VIN-ul nu a fost sincronizat.`);
    } else if (requestedVin !== normalizeCnVin(vehicle.serie_vin)) {
      vehicleUpdate.serie_vin = requestedVin;
    }
  }
  if (warnings.length) {
    return warnings;
  }
  const requestedModel = String(payload.model_masina || "").trim();
  if (requestedModel && requestedModel !== String(vehicle.marca_model || "").trim()) {
    vehicleUpdate.marca_model = requestedModel;
  }
  if (
    Number.isFinite(payload.kilometraj)
    && payload.kilometraj >= 0
    && Number(payload.kilometraj) !== Number(vehicle.kilometraj_curent)
  ) {
    vehicleUpdate.kilometraj_curent = payload.kilometraj;
  }

  const requestedName = String(payload.client || "").trim();
  if (requestedName && requestedName !== String(client.nume || "").trim()) {
    await updateCnRow("clienti", clientId, {
      nume: requestedName,
      updated_at: now,
    });
  }

  /* actualizează sau creează telefonul principal, fără contacte identice ori ambigue */
  const requestedPhone = String(payload.telefon || "").trim();
  const normalizedPhone = normalizeCnPhone(requestedPhone);
  if (requestedPhone && normalizedPhone) {
    const { data: principal, error: principalError } = await supabaseClient
      .from("clienti_contacte")
      .select("id, valoare, eticheta")
      .eq("client_id", clientId)
      .eq("tip", "telefon")
      .eq("este_principal", true)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (principalError) throw principalError;
    const { data: knownPhones, error: knownPhonesError } = await supabaseClient
      .from("clienti_contacte")
      .select("id, valoare, este_principal")
      .eq("client_id", clientId)
      .eq("tip", "telefon");
    if (knownPhonesError) throw knownPhonesError;
    /* un principal identic rămâne pe fluxul obișnuit; altfel un număr deja cunoscut nu schimbă nimic */
    const keepPrimary = Boolean(principal)
      && normalizeCnPhone(principal.valoare) !== normalizedPhone
      && cnPhoneMustKeepPrimary(knownPhones, requestedPhone);
    let phoneAction = "NONE";
    console.log("[C&N sync telefon]", {
      client_id: clientId,
      telefon_formular: requestedPhone,
      telefon_cn_gasit: principal?.valoare || null,
      actiune: phoneAction,
    });

    if (keepPrimary) {
      phoneAction = "KEEP_PRIMARY";
    } else if (principal) {
      if (normalizeCnPhone(principal.valoare) !== normalizedPhone) {
        await updateCnRow("clienti_contacte", principal.id, {
          valoare: requestedPhone,
          updated_at: now,
        });
        phoneAction = "UPDATE";
      }
    } else {
      const { data: clientPhones, error: phonesError } = await supabaseClient
        .from("clienti_contacte")
        .select("id, valoare, eticheta")
        .eq("client_id", clientId)
        .eq("tip", "telefon")
        .order("id", { ascending: true });
      if (phonesError) throw phonesError;
      const identical = (clientPhones || []).find(
        (row) => normalizeCnPhone(row.valoare) === normalizedPhone,
      );
      const reusableContact = identical || clientPhones?.[0] || null;
      if (reusableContact) {
        await updateCnRow("clienti_contacte", reusableContact.id, {
          valoare: requestedPhone,
          este_principal: true,
          eticheta: reusableContact.eticheta || "Principal",
          updated_at: now,
        });
        phoneAction = "UPDATE";
      } else {
        const { data: insertedContact, error: insertError } = await supabaseClient
          .from("clienti_contacte")
          .insert({
            client_id: clientId,
            tip: "telefon",
            valoare: requestedPhone,
            este_principal: true,
            eticheta: "Principal",
            updated_at: now,
          })
          .select("id")
          .single();
        if (insertError) throw insertError;
        if (!insertedContact?.id) {
          throw new Error("Contactul telefonic nou nu a fost confirmat.");
        }
        phoneAction = "INSERT";
      }
    }
    const { data: verifiedPhone, error: verifyPhoneError } = await supabaseClient
      .from("clienti_contacte")
      .select("id, valoare")
      .eq("client_id", clientId)
      .eq("tip", "telefon")
      .eq("este_principal", true)
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (verifyPhoneError) throw verifyPhoneError;
    console.log("[C&N sync telefon]", {
      client_id: clientId,
      telefon_formular: requestedPhone,
      telefon_cn_gasit: verifiedPhone?.valoare || null,
      actiune: phoneAction,
    });
    if (!keepPrimary && normalizeCnPhone(verifiedPhone?.valoare) !== normalizedPhone) {
      throw new Error(
        "Telefonul principal C&N nu corespunde telefonului din constatare după sincronizare.",
      );
    }
  }

  if (Object.keys(vehicleUpdate).length) {
    vehicleUpdate.updated_at = now;
    await updateCnRow("clienti_vehicule", vehicleId, vehicleUpdate);
  }

  /* recitește masterul și recalculează statusul exclusiv din cele cinci date de profil */
  const [{ data: currentClient, error: currentClientError }, { data: currentVehicle, error: currentVehicleError }, { data: currentPhones, error: currentPhonesError }] = await Promise.all([
    supabaseClient.from("clienti").select("id, nume, status_profil").eq("id", clientId).single(),
    supabaseClient.from("clienti_vehicule").select("id, nr_inmatriculare, serie_vin, marca_model").eq("id", vehicleId).single(),
    supabaseClient.from("clienti_contacte").select("id, valoare").eq("client_id", clientId).eq("tip", "telefon"),
  ]);
  if (currentClientError) throw currentClientError;
  if (currentVehicleError) throw currentVehicleError;
  if (currentPhonesError) throw currentPhonesError;
  const hasPhone = (currentPhones || []).some((row) => normalizeCnPhone(row.valoare));
  const isComplete = [
    currentClient?.nume,
    hasPhone,
    currentVehicle?.nr_inmatriculare,
    currentVehicle?.serie_vin,
    currentVehicle?.marca_model,
  ].every((value) => value === true || String(value || "").trim());
  const nextProfileStatus = isComplete ? "complet" : "de_completat";
  if (currentClient.status_profil !== nextProfileStatus) {
    await updateCnRow("clienti", clientId, {
      status_profil: nextProfileStatus,
      updated_at: now,
    });
  }
  return warnings;
}

async function getNextNrFisa() {
  const { data, error } = await supabaseClient
    .from("constatari")
    .select("nr_fisa")
    .not("nr_fisa", "is", null)
    .order("nr_fisa", { ascending: false })
    .limit(1);
  if (error) throw error;
  const currentMax = parseInt(data?.[0]?.nr_fisa || "0", 10);
  return String((Number.isFinite(currentMax) ? currentMax : 0) + 1).padStart(4, "0");
}
/* creează o fișă prin mecanismul unic de numerotare și integrare existent */
async function createNewConstatareRecord(payload) {
  const insertPayload = { ...payload, nr_fisa: await getNextNrFisa() };
  const { data, error } = await supabaseClient
    .from("constatari")
    .insert(insertPayload)
    .select("id")
    .single();
  if (error) throw error;
  if (!data?.id) throw new Error("Insert fără ID returnat.");

  /* integrarea păstrează sincronizarea C&N atât pentru formular, cât și pentru ruta directă */
  let cnWarning = "";
  try {
    cnWarning = await integrateNewConstatareWithCn(data.id, insertPayload);
  } catch (integrationError) {
    console.error("Integrarea Constatări → Clienți & Notificări:", integrationError);
    cnWarning = `Integrarea Clienți & Notificări nu a putut fi finalizată: ${integrationError?.message || "eroare necunoscută"}. Verifică manual legăturile.`;
  }
  await logConstatariAudit(data.id, "CREATE", "Mașină introdusă în service", insertPayload.nr_inmatriculare);
  if (insertPayload.responsabili) {
    await logConstatariAudit(data.id, "ASSIGNMENT_CHANGE", `Repartizare: ${insertPayload.responsabili}`, insertPayload.nr_inmatriculare);
  }
  return { id: data.id, cnWarning };
}

/* consumă o singură dată cererea venită din C&N, prevenind recrearea la refresh */
function consumeCnConstatareRequest() {
  const params = new URLSearchParams(window.location.search);
  if (params.get("action") !== "new-from-cn") return null;
  const request = {
    clientId: Number(params.get("client_id")),
    vehicleId: Number(params.get("vehicle_id")),
  };
  params.delete("action");
  params.delete("client_id");
  params.delete("vehicle_id");
  const remaining = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${remaining ? `?${remaining}` : ""}${window.location.hash}`);
  if (!Number.isInteger(request.clientId) || request.clientId <= 0 || !Number.isInteger(request.vehicleId) || request.vehicleId <= 0) {
    throw new Error("Cererea C&N nu conține ID-uri valide.");
  }
  return request;
}

/* citește masterul C&N și completează numai datele stabile ale noii vizite */
async function buildConstatarePayloadFromCn(request) {
  const [{ data: client, error: clientError }, { data: vehicle, error: vehicleError }, { data: contacts, error: contactsError }] = await Promise.all([
    supabaseClient.from("clienti").select("id, nume").eq("id", request.clientId).maybeSingle(),
    supabaseClient.from("clienti_vehicule").select("id, client_id, nr_inmatriculare, marca_model, serie_vin, kilometraj_curent").eq("id", request.vehicleId).maybeSingle(),
    supabaseClient.from("clienti_contacte").select("id, tip, valoare, este_principal").eq("client_id", request.clientId).eq("tip", "telefon").order("id", { ascending: true }),
  ]);
  if (clientError) throw clientError;
  if (vehicleError) throw vehicleError;
  if (contactsError) throw contactsError;
  if (!client) throw new Error("Clientul C&N nu mai există.");
  if (!vehicle || String(vehicle.client_id) !== String(client.id)) throw new Error("Vehiculul C&N nu mai aparține clientului selectat.");
  const phoneRows = contacts || [];
  const primaryPhone = phoneRows.find((contact) => contact.este_principal === true || contact.este_principal === 1 || contact.este_principal === "true") || phoneRows[0];
  return {
    client_id: client.id,
    vehicle_id: vehicle.id,
    client: normalizeUpperTrim(client.nume),
    telefon: String(primaryPhone?.valoare || "").trim(),
    nr_inmatriculare: normalizePlate(vehicle.nr_inmatriculare),
    model_masina: normalizeUpperTrim(vehicle.marca_model),
    serie_vin: normalizeCnVin(vehicle.serie_vin),
    kilometraj: parseNullableKm(vehicle.kilometraj_curent),
    status: "In lucru",
    este_urgent: false,
  };
}

/* adaptează datele master C&N la câmpurile formularului de constatare nouă */
function mapCnPayloadToDraft(payload) {
  return {
    clientId: payload.client_id,
    vehicleId: payload.vehicle_id,
    plate: payload.nr_inmatriculare || "",
    model: payload.model_masina || "",
    vin: payload.serie_vin || "",
    kmIn: formatKm(payload.kilometraj),
    kmOut: "",
    date: formatDateRO(new Date()),
    client: payload.client || "",
    phone: payload.telefon || "",
    status: "work",
    urgent: false,
    complaint: "",
    mechanicDefects: "",
    observations: "",
    finalFinding: "",
    responsabili: "",
  };
}


/* actualizează mesajul compact al căutării C&N din formularul de draft */
function setManualPlateLookupMessage(message = "", tone = "") {
  const status = document.getElementById("plateLookupStatus");
  if (!status) return;
  status.textContent = message;
  status.className = "plate-lookup-status" + (tone ? " is-" + tone : "") + (message ? "" : " hidden");
}

/* elimină legăturile vechi și curăță doar valorile care au fost completate automat */
function clearManualPlateLookup({ clearAutofill = true } = {}) {
  manualPlateLookupGeneration += 1;
  manualPlateLookupLinks = null;
  if (cnConstatareDraft) {
    cnConstatareDraft.clientId = null;
    cnConstatareDraft.vehicleId = null;
  }
  if (clearAutofill && manualPlateAutofill) {
    Object.entries(manualPlateAutofill.values).forEach(([key, oldValue]) => {
      const input = document.querySelector("[data-key=\"" + key + "\"]");
      if (input && input.value === oldValue) input.value = "";
    });
  }
  manualPlateAutofill = null;
  setManualPlateLookupMessage();
}

/* citește exact vehiculul, clientul și telefonul principal fără INSERT sau UPDATE */
async function lookupNewConstatareVehicle(plateInput) {
  const normalizedPlate = normalizePlate(plateInput?.value);
  if (plateInput) plateInput.value = normalizedPlate;
  if (!normalizedPlate) {
    clearManualPlateLookup();
    return;
  }
  if (manualPlateLookupLinks?.plate !== normalizedPlate) clearManualPlateLookup();
  const generation = ++manualPlateLookupGeneration;
  setManualPlateLookupMessage("Se caută vehiculul în C&N…", "loading");
  try {
    const { data: vehicles, error: vehicleError } = await supabaseClient
      .from("clienti_vehicule")
      .select("id, client_id, nr_inmatriculare, marca_model, serie_vin, kilometraj_curent")
      .eq("nr_inmatriculare", normalizedPlate)
      .limit(2);
    if (vehicleError) throw vehicleError;
    if (generation !== manualPlateLookupGeneration || normalizePlate(plateInput?.value) !== normalizedPlate) return;
    if ((vehicles || []).length > 1) {
      setManualPlateLookupMessage("Numărul " + normalizedPlate + " corespunde mai multor vehicule în C&N. Verifică manual datele.", "warning");
      return;
    }
    const vehicle = vehicles?.[0];
    if (!vehicle) {
      setManualPlateLookupMessage();
      return;
    }
    if (!vehicle.client_id) {
      setManualPlateLookupMessage("Vehiculul " + normalizedPlate + " nu are un client asociat în C&N. Verifică manual datele.", "warning");
      return;
    }
    const [{ data: client, error: clientError }, { data: contacts, error: contactsError }] = await Promise.all([
      supabaseClient.from("clienti").select("id, nume").eq("id", vehicle.client_id).maybeSingle(),
      supabaseClient.from("clienti_contacte").select("id, valoare, este_principal").eq("client_id", vehicle.client_id).eq("tip", "telefon").order("id", { ascending: true }),
    ]);
    if (clientError) throw clientError;
    if (contactsError) throw contactsError;
    if (generation !== manualPlateLookupGeneration || normalizePlate(plateInput?.value) !== normalizedPlate) return;
    if (!client) {
      setManualPlateLookupMessage("Clientul asociat vehiculului " + normalizedPlate + " nu mai există. Verifică manual datele.", "warning");
      return;
    }
    const primaryPhones = (contacts || []).filter((contact) => contact.este_principal === true || contact.este_principal === 1 || contact.este_principal === "true");
    const values = {
      model: normalizeUpperTrim(vehicle.marca_model),
      vin: normalizeCnVin(vehicle.serie_vin),
      client: normalizeUpperTrim(client.nume),
      phone: primaryPhones.length === 1 ? String(primaryPhones[0].valoare || "").trim() : "",
      kmIn: formatKm(parseNullableKm(vehicle.kilometraj_curent)),
    };
    Object.entries(values).forEach(([key, value]) => {
      const input = document.querySelector("[data-key=\"" + key + "\"]");
      if (input) input.value = value;
    });
    manualPlateLookupLinks = { clientId: client.id, vehicleId: vehicle.id, plate: normalizedPlate };
    manualPlateAutofill = { plate: normalizedPlate, values };
    if (cnConstatareDraft) {
      cnConstatareDraft.clientId = client.id;
      cnConstatareDraft.vehicleId = vehicle.id;
    }
    if (primaryPhones.length > 1) {
      setManualPlateLookupMessage("Vehicul găsit, dar clientul are mai multe telefoane principale. Verifică telefonul manual.", "warning");
      return;
    }
    setManualPlateLookupMessage("Datele existente au fost precompletate din C&N.", "success");
  } catch (error) {
    if (generation !== manualPlateLookupGeneration) return;
    console.error("Lookup vehicul C&N pentru constatarea nouă:", error);
    setManualPlateLookupMessage("Datele C&N nu au putut fi verificate. Completează și verifică manual formularul.", "warning");
  }
}

/* atașează normalizarea și lookup-ul numai câmpului din constatarea nouă */
function attachNewConstatarePlateLookup() {
  const plateInput = document.querySelector('[data-key="plate"]');
  if (!creating || !plateInput) return;
  if (cnConstatareDraft?.clientId && cnConstatareDraft?.vehicleId && !manualPlateLookupLinks) {
    const values = {};
    ["model", "vin", "client", "phone", "kmIn"].forEach((key) => {
      values[key] = document.querySelector("[data-key=\"" + key + "\"]")?.value || "";
    });
    manualPlateLookupLinks = { clientId: cnConstatareDraft.clientId, vehicleId: cnConstatareDraft.vehicleId, plate: normalizePlate(plateInput.value) };
    manualPlateAutofill = { plate: normalizePlate(plateInput.value), values };
  }
  const runLookup = () => {
    const promise = lookupNewConstatareVehicle(plateInput);
    manualPlateLookupPromise = promise;
    promise.finally(() => {
      if (manualPlateLookupPromise === promise) manualPlateLookupPromise = null;
    });
    return promise;
  };
  plateInput.addEventListener("input", () => {
    const nextPlate = normalizePlate(plateInput.value);
    if (manualPlateLookupLinks && nextPlate !== manualPlateLookupLinks.plate) clearManualPlateLookup();
    else manualPlateLookupGeneration += 1;
  });
  plateInput.addEventListener("blur", runLookup);
  plateInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    runLookup();
  });
}

async function getOpenAsteptareInterval(constatareId) {
  const { data, error } = await supabaseClient
    .from("constatari_asteptare_piese")
    .select("id")
    .eq("constatare_id", constatareId)
    .is("sfarsit", null)
    .order("inceput", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data || null;
}
async function closeOpenAsteptareIntervals(constatareId, nowIso) {
  const { error } = await supabaseClient
    .from("constatari_asteptare_piese")
    .update({ sfarsit: nowIso })
    .eq("constatare_id", constatareId)
    .is("sfarsit", null);
  if (error) throw error;
}
async function applyExistingCarStatusRules(constatareId, nextStatus, previous = {}) {
  const nowIso = new Date().toISOString();
  const { data: currentRow, error: currentError } = await supabaseClient
    .from("constatari")
    .select("id, status, data_finalizarii")
    .eq("id", constatareId)
    .single();
  if (currentError) throw currentError;
  previous.status = currentRow?.status || ""; // statusul din DB dinaintea salvării, pentru audit

  const payload = { status: nextStatus };

  if (nextStatus === "Finalizat") {
    payload.data_finalizarii = currentRow?.data_finalizarii || nowIso;
    await closeOpenAsteptareIntervals(constatareId, nowIso);
    return payload;
  }

  if (nextStatus === "In lucru") {
    payload.data_finalizarii = null;
    await closeOpenAsteptareIntervals(constatareId, nowIso);
    return payload;
  }

  if (nextStatus === "Asteptare piese") {
    payload.data_finalizarii = null;
    const openInterval = await getOpenAsteptareInterval(constatareId);
    if (!openInterval) {
      const { error: insertError } = await supabaseClient
        .from("constatari_asteptare_piese")
        .insert({ constatare_id: constatareId, inceput: nowIso, sfarsit: null });
      if (insertError) throw insertError;
    }
    return payload;
  }

  if (nextStatus === "Arhivat") {
    await closeOpenAsteptareIntervals(constatareId, nowIso);
    return payload;
  }

  return payload;
}
async function applyDepartmentStatusRules(constatareId, nextStatus, nowIso) {
  if (nextStatus === "În lucru") {
    await closeOpenAsteptareIntervals(constatareId, nowIso);
    const { error } = await supabaseClient
      .from("constatari")
      .update({ status: "In lucru", data_finalizarii: null })
      .eq("id", constatareId);
    if (error) throw error;
    return;
  }

  if (nextStatus === "Așteptare piese") {
    const openInterval = await getOpenAsteptareInterval(constatareId);
    if (!openInterval) {
      const { error: insertError } = await supabaseClient
        .from("constatari_asteptare_piese")
        .insert({ constatare_id: constatareId, inceput: nowIso, sfarsit: null });
      if (insertError) throw insertError;
    }
    const { error } = await supabaseClient
      .from("constatari")
      .update({ status: "Asteptare piese", data_finalizarii: null })
      .eq("id", constatareId);
    if (error) throw error;
  }
}
function getEditableDepartmentPayload(constatareId, key) {
  const dept = deptData[key];
  const status = mapDepartmentStatusToDb(
    document.querySelector("#deptStatus")?.value || "",
  );
  /* normalizează și actualizează vizual câmpurile prezente în departamentul activ */
  const normalizeAndSync = (field) => {
    const el = document.querySelector(`[data-dept-key="${field}"]`);
    const raw = el ? el.value : "";
    const normalized = normalizeMultilineItems(raw);
    if (el && el.value !== normalized) {
      el.value = normalized;
    }
    return normalized || null;
  };
  const constatariVal = normalizeAndSync("constatari");
  const lucrariVal = normalizeAndSync("lucrari_efectuate");
  const nowIso = new Date().toISOString();
  const payload = {
    constatare_id: constatareId,
    departament: dept.db,
    constatari: constatariVal,
    lucrari_efectuate: lucrariVal,
    status,
    updated_at: nowIso,
    finalizat_la: status === "Finalizat" ? nowIso : null,
  };

  /* departamentele clasice păstrează câmpurile existente; Detailing nu le suprascrie */
  if (!dept.compactFields) {
    payload.piese_materiale = normalizeAndSync("piese_materiale");
    payload.elemente_lucrate = dept.hasElements
      ? normalizeAndSync("elemente_lucrate")
      : null;
  }
  return payload;
}
async function saveDepartment(constatareId, key) {
  const payload = getEditableDepartmentPayload(constatareId, key);
  const dept = deptData[key];
  /* atribuie salvarea Detailing utilizatorului autentificat, fără a afecta celelalte departamente */
  if (key === "detailing") {
    const actor = await getAuditActor();
    payload.actualizat_de = actor.user_id || null;
  }
  const { data: existingRow, error: lookupError } = await supabaseClient
    .from("constatari_departamente")
    .select("id, status")
    .eq("constatare_id", constatareId)
    .eq("departament", payload.departament)
    .maybeSingle();
  if (lookupError) throw lookupError;

  /* deschiderea și salvarea formularului Detailing gol nu creează un rând inutil */
  const isEmptyDefaultDetailing =
    key === "detailing" &&
    !existingRow?.id &&
    !payload.constatari &&
    !payload.lucrari_efectuate &&
    payload.status === "De făcut";
  if (isEmptyDefaultDetailing) return;

  if (existingRow?.id) {
    const { error } = await supabaseClient
      .from("constatari_departamente")
      .update(payload)
      .eq("id", existingRow.id);
    if (error) throw error;
  } else {
    const { error } = await supabaseClient
      .from("constatari_departamente")
      .insert(payload);
    if (error) throw error;
  }

  await applyDepartmentStatusRules(
    constatareId,
    payload.status,
    payload.updated_at,
  );
  const plate = await readAuditPlate(constatareId);
  await logConstatariAudit(
    constatareId,
    "DEPARTMENT_SAVE",
    `Secțiunea ${dept.title} actualizată`,
    plate,
  );
  if (existingRow?.status !== payload.status) {
    await logConstatariAudit(
      constatareId,
      "DEPARTMENT_STATUS",
      existingRow?.status
        ? `Status ${dept.title}: ${existingRow.status} → ${payload.status}`
        : `Status ${dept.title}: ${payload.status}`,
      plate,
    );
    if (payload.status === "Finalizat") {
      await logConstatariAudit(
        constatareId,
        "DEPARTMENT_DONE",
        `Secțiunea ${dept.title} finalizată`,
        plate,
      );
    } else if (existingRow?.status === "Finalizat") {
      await logConstatariAudit(
        constatareId,
        "DEPARTMENT_REOPEN",
        `Secțiunea ${dept.title} redeschisă`,
        plate,
      );
    }
  }
}
function mapStatus(status) {
  const value = String(status || "")
    .trim()
    .toLowerCase();
  if (value === "finalizat") return { status: "done", statusText: "Finalizat" };
  if (value === "asteptare piese" || value === "așteptare piese")
    return { status: "wait", statusText: "Așteptare piese" };
  if (value === "arhivat") return { status: "archived", statusText: "Arhivat" };
  return { status: "work", statusText: "În lucru" };
}
function mapCar(row) {
  const mappedStatus = mapStatus(row.status);
  return {
    id: row.id,
    clientId: row.client_id || null,
    vehicleId: row.vehicle_id || null,
    plate: row.nr_inmatriculare || "—",
    model: row.model_masina || "—",
    client: row.client || "—",
    phone: row.telefon || "",
    vin: row.serie_vin || "",
    kmIn: formatKm(row.kilometraj),
    kmOut: formatKm(row.km_iesire),
    date: formatDateRO(row.created_at),
    days: formatServiceDays(row.created_at, row.data_finalizarii),
    status: mappedStatus.status,
    statusText: mappedStatus.statusText,
    file: row.nr_fisa || "—",
    urgent: !!row.este_urgent,
    teams: row.responsabili || "—",
    complaint: row.defectiuni_client || "",
    mechanicDefects: row.defectiuni_mecanic || "",
    observations: row.observatii || "",
    finalFinding: row.constatare_finala || "",
    exit: formatDateRO(row.data_finalizarii),
    created_at: row.created_at || "",
    completed_at: row.data_finalizarii || "",
    responsabili: row.responsabili || "",
    readyForFinalization: isReadyForFinalization(row.id, row.responsabili),
  };
}
function buildConstatarePrintPayload(c) {
  return {
    nrFisa: c.file === "—" ? "" : c.file || "",
    data: c.created_at || c.date || "",
    client: c.client === "—" ? "" : c.client || "",
    telefon: c.phone || "",
    nrAuto: c.plate === "—" ? "" : c.plate || "",
    marcaAuto: c.model === "—" ? "" : c.model || "",
    vin: c.vin || "",
    kmIntrare: c.kmIn || "",
    kmIesire: c.kmOut || "",
    defectiuniClient: c.complaint || "",
  };
}
/* payload pentru fișa tehnică electronică: aceleași date + textele completate de birou */
function buildElectronicPrintPayload(c) {
  return {
    ...buildConstatarePrintPayload(c),
    /* constatari.constatare_finala → DEFECȚIUNI CONSTATATE ÎN TIMPUL REPARAȚIEI */
    constatareFinala: c.finalFinding || "",
    /* constatari.observatii → RECOMANDĂRI PENTRU CLIENT */
    recomandari: c.observations || "",
  };
}

/* actualizează iconițele Lucide după randarea conținutului dinamic */
function refreshLucideIcons() {
  if (window.lucide?.createIcons) window.lucide.createIcons();
}

/* formatează identificatorul exact ca editorul existent de Deviz final */
function formatFinalEstimateId(id) {
  const numericId = Number(id);
  return Number.isFinite(numericId) && numericId > 0
    ? `DF-${String(numericId).padStart(3, "0")}`
    : "";
}

/* calea relativă reală de la formular către editorul de Deviz final */
function getFinalEstimateUrl(id) {
  return `../devize/deviz_final.html?id=${encodeURIComponent(String(id))}`;
}

/* deschide documentul existent folosind parametrul ?id deja suportat de editor */
function openFinalEstimateById(id) {
  const numericId = Number(id);
  if (!Number.isFinite(numericId) || numericId <= 0) return;
  window.location.href = getFinalEstimateUrl(numericId);
}

/* sincronizează acțiunea din antet exclusiv cu vizita selectată în acest moment */
function updateFinalEstimateButtonState(constatareId, { checking = false, lookupError = false } = {}) {
  const button = document.querySelector("#finalEstimateBtn");
  if (!button || Number(selectedId) !== Number(constatareId)) return;
  const existing = finalEstimateByConstatare.get(Number(constatareId));
  const formattedId = formatFinalEstimateId(existing?.id_deviz_final);
  button.disabled = checking || finalEstimateSaving;
  button.removeAttribute("aria-busy");
  button.title = "";

  if (checking) {
    button.setAttribute("aria-busy", "true");
    button.innerHTML = '<i data-lucide="loader-circle" aria-hidden="true"></i>Se verifică...';
  } else if (formattedId) {
    button.innerHTML = `<i data-lucide="external-link" aria-hidden="true"></i>Deschide devizul ${formattedId}`;
  } else {
    button.innerHTML = '<i data-lucide="receipt-text" aria-hidden="true"></i>Generează deviz final';
    if (lookupError) {
      button.title = "Verificarea devizului existent a eșuat. Apasă pentru reîncercare.";
    }
  }
  refreshLucideIcons();
}

/* verifică duplicatele numai după constatare_id și ignoră răspunsurile selecțiilor vechi */
async function refreshFinalEstimateForSelected({ force = false } = {}) {
  const constatareId = Number(selectedId);
  if (!Number.isFinite(constatareId) || constatareId <= 0) return undefined;
  if (!force && finalEstimateByConstatare.has(constatareId)) {
    updateFinalEstimateButtonState(constatareId);
    return finalEstimateByConstatare.get(constatareId);
  }

  const generation = ++finalEstimateLookupGeneration;
  updateFinalEstimateButtonState(constatareId, { checking: true });
  try {
    const { data, error } = await supabaseClient
      .from("deviz_final_header")
      .select("id_deviz_final, constatare_id")
      .eq("constatare_id", constatareId)
      .maybeSingle();
    if (error) throw error;
    if (generation !== finalEstimateLookupGeneration || Number(selectedId) !== constatareId) {
      return undefined;
    }
    const existing = data || null;
    finalEstimateByConstatare.set(constatareId, existing);
    updateFinalEstimateButtonState(constatareId);
    return existing;
  } catch (error) {
    if (generation !== finalEstimateLookupGeneration || Number(selectedId) !== constatareId) {
      return undefined;
    }
    finalEstimateByConstatare.delete(constatareId);
    console.error("Verificare deviz final existent:", error);
    updateFinalEstimateButtonState(constatareId, { lookupError: true });
    return undefined;
  }
}

/* decide la click între deschiderea documentului existent și previzualizarea unuia nou */
async function handleFinalEstimateAction() {
  const constatareId = Number(selectedId);
  if (!Number.isFinite(constatareId) || constatareId <= 0) return;
  let existing = finalEstimateByConstatare.get(constatareId);
  if (!finalEstimateByConstatare.has(constatareId)) {
    existing = await refreshFinalEstimateForSelected({ force: true });
    if (existing === undefined) return;
  }
  if (existing?.id_deviz_final) {
    openFinalEstimateById(existing.id_deviz_final);
    return;
  }
  await openFinalEstimatePreview();
}

/* data locală stabilă YYYY-MM-DD, afișată de browser în formatul local */
function getLocalDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/* transformă data internă ISO în afișarea românească ZZ.LL.AAAA */
function formatStableDateForPreview(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "";
}

/* validează data românească și întoarce forma internă stabilă YYYY-MM-DD */
function parseRomanianPreviewDate(value) {
  const match = String(value || "").trim().match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!match) return "";
  const [, day, month, year] = match;
  const date = new Date(`${year}-${month}-${day}T00:00:00`);
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== Number(year) ||
    date.getMonth() + 1 !== Number(month) ||
    date.getDate() !== Number(day)
  ) {
    return "";
  }
  return `${year}-${month}-${day}`;
}

/* separă pozițiile numai pe linii și elimină markerii manuali de listă */
function splitFinalEstimateLines(value) {
  return String(value || "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(/^[•\-–—]+\s*/, "").trim())
    .filter(Boolean);
}

/* creează o poziție independentă de obiectele încărcate din Supabase */
function createFinalEstimateItem(text, departament) {
  finalEstimateItemSequence += 1;
  return {
    id: `preview-${finalEstimateItemSequence}`,
    text: String(text || ""),
    departament: String(departament || "Adăugat manual"),
  };
}

/* ordonează departamentele ca taburile, apoi păstrează orice valoare DB suplimentară */
function getOrderedDepartmentRowsForPreview(constatareId) {
  const rowsByDepartment = getDepartmentRowsForCar(constatareId);
  const ordered = [];
  const consumed = new Set();
  Object.values(deptData).forEach((dept) => {
    const row = rowsByDepartment[dept.db];
    if (!row) return;
    ordered.push({ row, label: dept.title, key: getDepartmentKeyFromDb(dept.db) });
    consumed.add(dept.db);
  });
  Object.values(rowsByDepartment).forEach((row) => {
    if (!row || consumed.has(row.departament)) return;
    ordered.push({
      row,
      label: String(row.departament || "Departament"),
      key: getDepartmentKeyFromDb(row.departament),
    });
  });
  return ordered;
}

/* construiește snapshot-ul editabil fără referințe către datele formularului original */
function buildFinalEstimatePreview(selectedConstatare, constatareId) {
  const requestedSource = "Date mașină & constatări";
  const preview = {
    constatareId: Number(constatareId),
    header: {
      client: selectedConstatare.client === "—" ? "" : String(selectedConstatare.client || ""),
      auto: selectedConstatare.model === "—" ? "" : String(selectedConstatare.model || ""),
      nrInmatriculare:
        selectedConstatare.plate === "—" ? "" : String(selectedConstatare.plate || ""),
      serieVin: String(selectedConstatare.vin || ""),
      serieMotor: "",
      km:
        selectedConstatare.kmOut !== "" && selectedConstatare.kmOut != null
          ? String(selectedConstatare.kmOut)
          : String(selectedConstatare.kmIn ?? ""),
      dataDeviz: getLocalDateValue(),
      termenExecutie: "",
    },
    pieseClient: "",
    lucrariSolicitate: splitFinalEstimateLines(selectedConstatare.complaint).map(
      (text) => createFinalEstimateItem(text, requestedSource),
    ),
    defecteSuplimentare: [],
    lucrariExecutate: [],
    pieseMateriale: [],
  };

  getOrderedDepartmentRowsForPreview(constatareId).forEach(({ row, label, key }) => {
    splitFinalEstimateLines(row.constatari).forEach((text) => {
      preview.defecteSuplimentare.push(createFinalEstimateItem(text, label));
    });
    splitFinalEstimateLines(row.lucrari_efectuate).forEach((text) => {
      preview.lucrariExecutate.push(createFinalEstimateItem(text, label));
    });
    /* materialele Detailing rămân intenționat în afara devizului */
    if (key !== "detailing") {
      splitFinalEstimateLines(row.piese_materiale).forEach((text) => {
        preview.pieseMateriale.push(createFinalEstimateItem(text, label));
      });
    }
  });
  return preview;
}

/* încarcă punctual departamentele numai dacă lista curentă nu le-a încărcat deja */
async function ensureDepartmentRowsForPreview(constatareId) {
  const numericId = Number(constatareId);
  if (loadedDepartmentCarIds.has(numericId)) return;
  const { data, error } = await supabaseClient
    .from("constatari_departamente")
    .select(
      "id, constatare_id, departament, constatari, lucrari_efectuate, status, updated_at, finalizat_la, piese_materiale, elemente_lucrate",
    )
    .eq("constatare_id", numericId);
  if (error) throw error;
  const byDept = {};
  (data || []).forEach((row) => {
    if (!byDept[row.departament]) byDept[row.departament] = row;
  });
  departmentRows.set(numericId, byDept);
  loadedDepartmentCarIds.add(numericId);
}

/* marchează exclusiv snapshot-ul devizului ca modificat */
function markFinalEstimatePreviewDirty() {
  finalEstimatePreviewDirty = true;
}

/* creează un buton accesibil cu iconiță pentru rândurile devizului */
function createFinalEstimateIconButton(icon, label, action, disabled = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "final-estimate-icon-btn";
  button.dataset.previewAction = action;
  button.disabled = disabled;
  button.setAttribute("aria-label", label);
  button.title = label;
  const iconElement = document.createElement("i");
  iconElement.setAttribute("data-lucide", icon);
  iconElement.setAttribute("aria-hidden", "true");
  button.appendChild(iconElement);
  return button;
}

/* randează sigur o secțiune folosind value și textContent, fără HTML din baza de date */
function renderFinalEstimateSection(sectionKey) {
  const container = document.querySelector(
    `[data-preview-section="${sectionKey}"]`,
  );
  const count = document.querySelector(`[data-preview-count="${sectionKey}"]`);
  if (!container || !finalEstimatePreview) return;
  const items = finalEstimatePreview[sectionKey] || [];
  container.replaceChildren();
  if (count) count.textContent = `${items.length} ${items.length === 1 ? "poziție" : "poziții"}`;

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "final-estimate-empty";
    empty.textContent = "Nu există poziții importate.";
    container.appendChild(empty);
    return;
  }

  items.forEach((item, index) => {
    const row = document.createElement("div");
    row.className = "final-estimate-row";
    row.dataset.previewItemId = item.id;

    const badge = document.createElement("span");
    badge.className = "final-estimate-source";
    badge.textContent = item.departament;
    badge.title = item.departament;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "final-estimate-row-input";
    input.value = item.text;
    input.dataset.previewRowInput = sectionKey;
    input.dataset.previewItemId = item.id;
    input.setAttribute("aria-label", `Poziție ${index + 1} din ${sectionKey}`);

    const actions = document.createElement("div");
    actions.className = "final-estimate-row-actions";
    actions.append(
      createFinalEstimateIconButton("arrow-up", "Mută poziția în sus", "up", index === 0),
      createFinalEstimateIconButton(
        "arrow-down",
        "Mută poziția în jos",
        "down",
        index === items.length - 1,
      ),
      createFinalEstimateIconButton("trash-2", "Șterge poziția", "delete"),
    );
    row.append(badge, input, actions);
    container.appendChild(row);
  });
}

/* completează toate câmpurile și listele modalului din snapshot */
function renderFinalEstimatePreview() {
  if (!finalEstimatePreview) return;
  const subtitle = document.querySelector("#finalEstimateSubtitle");
  const car = cars.find((item) => item.id === finalEstimatePreview.constatareId);
  if (subtitle) {
    subtitle.textContent = `${finalEstimatePreview.header.nrInmatriculare || "—"} · Fișa ${car?.file || "—"}`;
  }
  document.querySelectorAll("[data-preview-header]").forEach((input) => {
    const value = finalEstimatePreview.header[input.dataset.previewHeader] ?? "";
    input.value = input.dataset.previewDate === "true"
      ? formatStableDateForPreview(value)
      : value;
  });
  const clientParts = document.querySelector('[data-preview-field="pieseClient"]');
  if (clientParts) clientParts.value = finalEstimatePreview.pieseClient;
  ["lucrariSolicitate", "defecteSuplimentare", "lucrariExecutate", "pieseMateriale"].forEach(
    renderFinalEstimateSection,
  );
  refreshLucideIcons();
}

/* mesajul din subsol oferă feedback fără să reconstruiască sau să închidă previzualizarea */
function setFinalEstimateStatus(message, state = "") {
  const status = document.querySelector("#finalEstimateStatus");
  if (!status) return;
  status.textContent = message;
  status.classList.toggle("is-error", state === "error");
  status.classList.toggle("is-saving", state === "saving");
}

/* readuce modalul în starea editabilă înaintea fiecărei previzualizări noi */
function resetFinalEstimateModalView() {
  finalEstimateSavedId = null;
  const body = document.querySelector("#finalEstimateModal .final-estimate-body");
  const footer = document.querySelector("#finalEstimateModal .final-estimate-footer");
  const success = document.querySelector("#finalEstimateSuccess");
  body?.classList.remove("hidden");
  footer?.classList.remove("hidden");
  success?.classList.add("hidden");
  setFinalEstimateStatus("Verifică datele înainte de salvare.");
  const saveButton = document.querySelector("#saveFinalEstimateBtn");
  if (saveButton) {
    saveButton.disabled = false;
    saveButton.textContent = "Salvează Deviz final";
  }
}

/* blochează închiderea și editarea accidentală cât timp apelul RPC este în curs */
function setFinalEstimateSavingState(isSaving) {
  finalEstimateSaving = isSaving;
  const body = document.querySelector("#finalEstimateModal .final-estimate-body");
  if (body) body.inert = isSaving;
  const saveButton = document.querySelector("#saveFinalEstimateBtn");
  const cancelButton = document.querySelector("#cancelFinalEstimateBtn");
  const closeButton = document.querySelector("#closeFinalEstimateBtn");
  if (saveButton) {
    saveButton.disabled = isSaving;
    saveButton.textContent = isSaving ? "Se salvează..." : "Salvează Deviz final";
  }
  if (cancelButton) cancelButton.disabled = isSaving;
  if (closeButton) closeButton.disabled = isSaving;
  if (isSaving) setFinalEstimateStatus("Se salvează antetul și liniile...", "saving");
}

/* normalizează payload-ul final fără a reîncărca datele și fără a inventa prețuri */
function buildFinalEstimateSavePayload() {
  const constatareId = Number(selectedId);
  if (
    !finalEstimatePreview ||
    !Number.isFinite(constatareId) ||
    constatareId <= 0 ||
    constatareId !== Number(finalEstimatePreview.constatareId)
  ) {
    throw new Error("Constatarea selectată nu este validă pentru această previzualizare.");
  }

  const header = finalEstimatePreview.header || {};
  const dateInput = document.querySelector('[data-preview-date="true"]');
  const dataDeviz = parseRomanianPreviewDate(dateInput?.value || "");
  if (!dataDeviz) throw new Error("Data devizului trebuie completată în formatul ZZ.LL.AAAA.");

  const registration = normalizePlate(String(header.nrInmatriculare || "").trim());
  if (!registration) throw new Error("Numărul de înmatriculare este obligatoriu.");

  const lines = [];
  const appendLines = (items, section, options = {}) => {
    const normalizedItems = (items || [])
      .map((item) => ({
        denumire: String(item?.text || "").trim(),
        detalii: String(item?.departament || "").trim(),
      }))
      .filter((item) => item.denumire);
    normalizedItems.forEach((item, index) => {
      const line = {
        sectiune: section,
        nr_crt: index + 1,
        denumire: item.denumire,
      };
      if (options.keepSource && item.detalii) line.detalii = item.detalii;
      if (options.um) line.um = options.um;
      lines.push(line);
    });
  };

  appendLines(finalEstimatePreview.lucrariSolicitate, "lucrari");
  appendLines(finalEstimatePreview.defecteSuplimentare, "constatari", { keepSource: true });
  appendLines(finalEstimatePreview.lucrariExecutate, "manopera", { keepSource: true });
  appendLines(finalEstimatePreview.pieseMateriale, "piese", { keepSource: true, um: "buc" });
  if (!lines.length) throw new Error("Devizul trebuie să conțină cel puțin o poziție completată.");

  return {
    constatareId,
    header: {
      data_deviz: dataDeviz,
      client: String(header.client || "").trim(),
      auto: String(header.auto || "").trim(),
      nr_inmatriculare: registration,
      serie_vin: String(header.serieVin || "").trim(),
      serie_motor: String(header.serieMotor || "").trim(),
      km: String(header.km || "").trim(),
      termen_executie: String(header.termenExecutie || "").trim(),
    },
    lines,
  };
}

/* afișează confirmarea compactă și păstrează ID-ul pentru acțiunea de deschidere */
function showFinalEstimateSuccess(id, alreadyExisted = false) {
  const numericId = Number(id);
  const formattedId = formatFinalEstimateId(numericId);
  if (!formattedId) return;
  finalEstimateSavedId = numericId;
  finalEstimatePreviewDirty = false;
  document.querySelector("#finalEstimateModal .final-estimate-body")?.classList.add("hidden");
  document.querySelector("#finalEstimateModal .final-estimate-footer")?.classList.add("hidden");
  document.querySelector("#finalEstimateSuccess")?.classList.remove("hidden");
  const message = document.querySelector("#finalEstimateSuccessMessage");
  if (message) {
    message.textContent = alreadyExisted
      ? `Devizul final ${formattedId} există deja pentru această constatare.`
      : `Devizul final ${formattedId} a fost creat.`;
  }
  refreshLucideIcons();
}

/* salvează atomic prin RPC; orice eroare PostgreSQL anulează antetul și liniile */
async function saveFinalEstimate() {
  if (finalEstimateSaving || !finalEstimatePreview) return;
  let payload;
  try {
    payload = buildFinalEstimateSavePayload();
  } catch (error) {
    setFinalEstimateStatus(error.message, "error");
    alert(error.message);
    return;
  }

  setFinalEstimateSavingState(true);
  let resolvedExisting = false;
  try {
    const { data, error } = await supabaseClient.rpc(
      "create_deviz_final_from_constatare",
      {
        p_constatare_id: payload.constatareId,
        p_header: payload.header,
        p_lines: payload.lines,
      },
    );
    if (error) throw error;
    const savedId = Number(data);
    if (!Number.isFinite(savedId) || savedId <= 0) {
      throw new Error("RPC-ul nu a returnat un id_deviz_final valid.");
    }
    const linkedEstimate = {
      id_deviz_final: savedId,
      constatare_id: payload.constatareId,
    };
    finalEstimateByConstatare.set(payload.constatareId, linkedEstimate);
    updateFinalEstimateButtonState(payload.constatareId);
    showFinalEstimateSuccess(savedId);
    resolvedExisting = true;
  } catch (error) {
    console.error("Salvare atomică Deviz final:", error);
    const duplicateConflict =
      error?.code === "23505" || /deja|duplicate|unique/i.test(String(error?.message || ""));
    if (duplicateConflict) {
      const existing = await refreshFinalEstimateForSelected({ force: true });
      if (existing?.id_deviz_final) {
        showFinalEstimateSuccess(existing.id_deviz_final, true);
        resolvedExisting = true;
      }
    }
    if (!resolvedExisting) {
      /* conflictele de duplicat sunt rezolvate sau așteptate; restul sunt raportate */
      reportConstatariDiagnostic("salvare_deviz_final", error, duplicateConflict ? "low" : "medium", "Salvarea devizului final din Constatări a eșuat");
      const message = error?.message || "Devizul final nu a putut fi salvat.";
      setFinalEstimateStatus(message, "error");
      alert(`Devizul final nu a fost salvat. ${message}`);
    }
  } finally {
    setFinalEstimateSavingState(false);
    updateFinalEstimateButtonState(payload.constatareId);
    if (resolvedExisting) {
      document.querySelector("#finalEstimateModal .final-estimate-footer")?.classList.add("hidden");
    }
  }
}

/* închide modalul și avertizează numai când snapshot-ul a fost editat */
function closeFinalEstimatePreview() {
  if (!finalEstimateModalOpen) return;
  if (finalEstimateSaving) return;
  if (
    finalEstimatePreviewDirty &&
    !window.confirm("Previzualizarea conține modificări nesalvate. Doriți să o închideți?")
  ) {
    return;
  }
  finalEstimateOpenGeneration += 1;
  finalEstimateModalOpen = false;
  finalEstimatePreviewDirty = false;
  finalEstimatePreview = null;
  finalEstimateSavedId = null;
  const modal = document.querySelector("#finalEstimateModal");
  modal?.classList.add("hidden");
  modal?.setAttribute("aria-hidden", "true");
  document.body.classList.remove("final-estimate-open");
  if (finalEstimateLastFocus?.isConnected) finalEstimateLastFocus.focus();
  finalEstimateLastFocus = null;
}

/* deschide previzualizarea pentru ID-ul numeric selectat, nu pentru numărul auto */
async function openFinalEstimatePreview() {
  const constatareId = Number(selectedId);
  if (!Number.isFinite(constatareId)) return;
  if (hasUnsavedChanges) {
    const shouldReload = window.confirm(
      "Există modificări nesalvate. Reîncărcați datele salvate înainte de generarea previzualizării?",
    );
    if (!shouldReload) return;
    clearDirtyState();
    editing = false;
    await loadCars(constatareId);
  }

  const generation = ++finalEstimateOpenGeneration;
  const button = document.querySelector("#finalEstimateBtn");
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  }
  try {
    await ensureDepartmentRowsForPreview(constatareId);
    if (generation !== finalEstimateOpenGeneration) return;
    if (Number(selectedId) !== constatareId) return;
    const selectedConstatare = cars.find((item) => item.id === constatareId);
    if (!selectedConstatare) throw new Error(`Constatarea ${constatareId} nu mai este disponibilă.`);
    finalEstimatePreview = buildFinalEstimatePreview(selectedConstatare, constatareId);
    finalEstimatePreviewDirty = false;
    finalEstimateModalOpen = true;
    finalEstimateLastFocus = button || document.activeElement;
    resetFinalEstimateModalView();
    renderFinalEstimatePreview();
    const modal = document.querySelector("#finalEstimateModal");
    modal?.classList.remove("hidden");
    modal?.setAttribute("aria-hidden", "false");
    document.body.classList.add("final-estimate-open");
    document.querySelector("#closeFinalEstimateBtn")?.focus();
  } catch (error) {
    console.error("Previzualizare deviz final:", error);
    alert("Nu s-au putut încărca datele pentru previzualizarea devizului final.");
  } finally {
    if (button?.isConnected) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
}

/* evenimente delegate unice pentru editare, adăugare, ștergere și reordonare */
function setupFinalEstimatePreview() {
  const modal = document.querySelector("#finalEstimateModal");
  if (!modal || modal.dataset.listenersReady === "true") return;
  modal.dataset.listenersReady = "true";
  document.querySelector("#closeFinalEstimateBtn")?.addEventListener("click", closeFinalEstimatePreview);
  document.querySelector("#cancelFinalEstimateBtn")?.addEventListener("click", closeFinalEstimatePreview);
  document.querySelector("#saveFinalEstimateBtn")?.addEventListener("click", saveFinalEstimate);
  document.querySelector("#stayInConstatariBtn")?.addEventListener("click", closeFinalEstimatePreview);
  document.querySelector("#openSavedFinalEstimateBtn")?.addEventListener("click", () => {
    openFinalEstimateById(finalEstimateSavedId);
  });

  modal.addEventListener("input", (event) => {
    if (!finalEstimatePreview) return;
    const target = event.target;
    if (target.matches("[data-preview-header]")) {
      if (target.dataset.previewDate === "true") {
        const stableDate = parseRomanianPreviewDate(target.value);
        target.classList.toggle("is-invalid", !stableDate);
        target.setAttribute("aria-invalid", stableDate ? "false" : "true");
        if (stableDate) finalEstimatePreview.header.dataDeviz = stableDate;
      } else {
        finalEstimatePreview.header[target.dataset.previewHeader] = target.value;
      }
      markFinalEstimatePreviewDirty();
      return;
    }
    if (target.matches('[data-preview-field="pieseClient"]')) {
      finalEstimatePreview.pieseClient = target.value;
      markFinalEstimatePreviewDirty();
      return;
    }
    if (target.matches("[data-preview-row-input]")) {
      const items = finalEstimatePreview[target.dataset.previewRowInput] || [];
      const item = items.find((entry) => entry.id === target.dataset.previewItemId);
      if (item) item.text = target.value;
      markFinalEstimatePreviewDirty();
    }
  });

  /* normalizează vizual data validă la ieșirea din câmp */
  modal.addEventListener("focusout", (event) => {
    const target = event.target;
    if (!finalEstimatePreview || target.dataset?.previewDate !== "true") return;
    const stableDate = parseRomanianPreviewDate(target.value);
    if (!stableDate) return;
    finalEstimatePreview.header.dataDeviz = stableDate;
    target.value = formatStableDateForPreview(stableDate);
    target.classList.remove("is-invalid");
    target.setAttribute("aria-invalid", "false");
  });

  modal.addEventListener("click", (event) => {
    if (event.target === modal) {
      closeFinalEstimatePreview();
      return;
    }
    const addButton = event.target.closest("[data-preview-add]");
    if (addButton && finalEstimatePreview) {
      const sectionKey = addButton.dataset.previewAdd;
      finalEstimatePreview[sectionKey].push(createFinalEstimateItem("", "Adăugat manual"));
      markFinalEstimatePreviewDirty();
      renderFinalEstimateSection(sectionKey);
      refreshLucideIcons();
      const inputs = modal.querySelectorAll(`[data-preview-row-input="${sectionKey}"]`);
      inputs[inputs.length - 1]?.focus();
      return;
    }

    const actionButton = event.target.closest("[data-preview-action]");
    const row = actionButton?.closest("[data-preview-item-id]");
    if (!actionButton || !row || !finalEstimatePreview) return;
    const section = row.closest("[data-preview-section]");
    const sectionKey = section?.dataset.previewSection;
    const items = finalEstimatePreview[sectionKey] || [];
    const index = items.findIndex((item) => item.id === row.dataset.previewItemId);
    if (index < 0) return;
    const action = actionButton.dataset.previewAction;
    if (action === "delete") items.splice(index, 1);
    if (action === "up" && index > 0) [items[index - 1], items[index]] = [items[index], items[index - 1]];
    if (action === "down" && index < items.length - 1)
      [items[index + 1], items[index]] = [items[index], items[index + 1]];
    markFinalEstimatePreviewDirty();
    renderFinalEstimateSection(sectionKey);
    refreshLucideIcons();
  });

  modal.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeFinalEstimatePreview();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      modal.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"]'),
    ).filter((element) => element.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}
/* regula comună a taburilor: „Toate” include numai fișele nearhivate */
function matchesConstatariFilter(car, filter) {
  if (filter === "all") return car.status !== "archived";
  return car.status === filter;
}

function updateFilterCounts() {
  const counts = {
    all: cars.filter((c) => matchesConstatariFilter(c, "all")).length,
    work: cars.filter((c) => c.status === "work").length,
    wait: cars.filter((c) => c.status === "wait").length,
    done: cars.filter((c) => c.status === "done").length,
    archived: cars.filter((c) => c.status === "archived").length,
  };
  document.querySelectorAll(".filter").forEach((btn) => {
    const badge = btn.querySelector("b");
    if (badge) badge.textContent = counts[btn.dataset.filter] ?? 0;
  });
}
function renderList() {
  const q = document.querySelector("#search").value.toLowerCase();
  const shown = cars.filter(
    (c) =>
      matchesConstatariFilter(c, activeFilter) &&
      [
        c.plate,
        c.model,
        c.client,
        c.file,
        c.teams,
        c.complaint,
        c.statusText,
        c.date,
        c.exit,
        c.days,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q),
  );
  if (activeFilter === "all") {
    shown.sort((a, b) => {
      if (a.status === "done" && b.status !== "done") return 1;
      if (a.status !== "done" && b.status === "done") return -1;
      return 0;
    });
  }
  const listEl = document.querySelector("#vehicleList");
  if (listErrorMessage) {
    listEl.innerHTML = `<div class="empty"><div><strong>${listErrorMessage}</strong><div>Datele nu au putut fi încărcate.</div></div></div>`;
    document.querySelector("#listFoot").textContent = "";
    return;
  }
  if (!shown.length) {
    listEl.innerHTML = `<div class="empty"><div><strong>${cars.length ? "Nicio mașină găsită" : "Nu există constatări"}</strong><div>${cars.length ? "Modifică filtrul sau căutarea." : "Lista este goală."}</div></div></div>`;
    document.querySelector("#listFoot").textContent =
      `Afișate ${shown.length} din ${cars.length} mașini`;
    return;
  }
  listEl.innerHTML = shown
    .map(
      (c) =>
        `<article class="vehicle-row ${c.id === selectedId && !creating ? "selected" : ""} ${c.urgent ? "urgent" : ""}" data-id="${c.id}"><div><div class="plate">${c.plate} ${c.urgent ? '<small class="urgent-label">URGENT</small>' : ""}</div><div class="model">${c.model}</div><div class="client">${c.client}</div></div><div class="date">${c.status === "done" ? `Ieșire: ${c.exit || "—"}<small>Total: ${c.days}</small>` : `Intrare: ${c.date || "—"}<small>${c.days} în service</small>`}<small>${c.teams}</small></div><div class="row-state"><div class="status-line"><span class="status ${statusClass(c.status)}">${c.statusText}</span>${c.readyForFinalization ? '<span class="ready-badge">Gata de finalizare</span>' : ""}</div><span class="file-no">Fișa ${c.file}</span></div></article>`,
    )
    .join("");
  document.querySelector("#listFoot").textContent =
    `Afișate ${shown.length} din ${cars.length} mașini`;
  document.querySelectorAll(".vehicle-row").forEach(
    (r) =>
      (r.onclick = async () => {
        const nextId = +r.dataset.id;
        if (nextId === selectedId && !creating) return;
        if (_selectionInFlight) return;
        if (!confirmDiscardUnsaved()) return;
        _selectionInFlight = true;
        try {
          clearDirtyState();
          selectedId = nextId;
          /* o selecție explicită cere o verificare nouă, fără starea vehiculului anterior */
          finalEstimateByConstatare.delete(nextId);
          clearManualPlateLookup();
          cnConstatareDraft = null;
          creating = false;
          editing = false;
          activeTab = "general";
          try {
            await loadAuditLogsForCar(selectedId);
          } catch (error) {
            console.error(error);
          }
          render();
        } finally {
          _selectionInFlight = false;
        }
      }),
  );
}
function generalContent(c, isNew = false) {
  const disabled = editing || isNew ? "" : "disabled";
  const selectedAssignments = parseResponsabiliAssignments(c.responsabili);
  const val = (label, key, type = "input", extra = "") =>
    `<div class="field ${extra}"><label>${label}</label>${type === "textarea" ? `<textarea class="control" data-key="${key}" ${disabled}>${c[key] || ""}</textarea>` : `<input class="control" data-key="${key}" value="${c[key] || ""}" ${disabled}>`}</div>`;

  /* textarea special pentru complaint cu placeholder + helper + warning */
  const complaintPlaceholder = MULTILINE_FIELD_CONFIG.complaint.placeholder;
  const complaintFieldHtml = `<div class="field full"><label>Defecțiuni reclamate</label><textarea class="control" data-key="complaint" placeholder="${escapeHtml(complaintPlaceholder)}" ${disabled}>${c.complaint || ""}</textarea>${buildMultilineHelperHtml("complaint")}</div>`;

  /* secțiunea Constatare finală: textarea legată de constatari.constatare_finala + import din Mecanică */
  const finalFindingSectionHtml = `<div class="section"><div class="section-title">Constatare finală</div><div class="grid two"><div class="field full"><label>Constatare finală</label><textarea class="control" data-key="finalFinding" ${disabled}>${escapeHtml(c.finalFinding || "")}</textarea><div class="helper-text">Text verificat și reformulat de birou pentru fișa tehnică.</div><div><button type="button" class="btn btn-ghost" id="importMechanicFinding" ${editing && !isNew ? "" : "disabled"}>Importă din Mecanică</button></div></div></div></div>`;

  return `<div class="general-top-grid"><div class="section general-vehicle-card"><div class="section-title">Date vehicul ${!isNew && !editing ? '<button class="btn btn-ghost" id="editBtn">Editează</button>' : ""}</div><div class="grid">${val("Nr. înmatriculare", "plate")}${val("Marcă / Model", "model")}${val("Serie VIN", "vin")}${val("KM intrare", "kmIn")}${val("KM ieșire", "kmOut")}${val("Data intrării", "date")}</div>${isNew ? '<div id="plateLookupStatus" class="plate-lookup-status hidden" role="status" aria-live="polite"></div>' : ""}</div><div class="section general-client-card"><div class="section-title">Client și fișă</div><div class="grid client-grid">${val("Nume client", "client")}${val("Telefon", "phone")}<div class="field"><label>Număr fișă</label><div class="value">${isNew ? "Se generează la salvare" : "Fișa " + c.file}</div></div><div class="field"><label>Status general</label><select class="control" id="statusSelect" ${disabled}><option ${c.status === "work" ? "selected" : ""}>🔵 În lucru</option><option ${c.status === "wait" ? "selected" : ""}>🟠 Așteptare piese</option><option ${c.status === "done" ? "selected" : ""}>🟢 Finalizat</option><option ${c.status === "archived" ? "selected" : ""}>⚫ Arhivat</option></select></div><div class="field client-urgent"><label>Regim</label><div class="check-line"><input type="checkbox" ${c.urgent ? "checked" : ""} ${disabled}> Urgent</div></div></div></div></div><div class="section"><div class="section-title">Sesizarea clientului</div><div class="grid two">${complaintFieldHtml}</div></div><div class="general-notes-grid">${finalFindingSectionHtml}<div class="section"><div class="section-title">Observații</div><div class="grid two"><div class="field full"><label>Observații</label><textarea class="control" data-key="observations" ${disabled}>${c.observations || ""}</textarea><div class="helper-text">Acest text apare pe fișa tehnică la Recomandări pentru client.</div></div></div></div></div>${isNew || editing ? `<div class="section"><div class="section-title">Repartizare inițială</div><div class="grid two"><div class="field"><label>Mecanică</label>${renderAssignmentSelect("mechanic", selectedAssignments)}</div><div class="field"><label>Electrică</label>${renderAssignmentSelect("electric", selectedAssignments)}</div><div class="field"><label>Vopsitorie</label>${renderAssignmentSelect("paint", selectedAssignments)}</div><div class="field"><label>Pregătire</label>${renderAssignmentSelect("prep", selectedAssignments)}</div></div></div>` : ""}`;
}
function deptContent(key, c) {
  const d = deptData[key];
  const row = getDepartmentRow(c.id, key) || {};
  const people = getDepartmentResponsibleNames(c, key);
  const statusUi = mapDepartmentStatusToUi(row.status);
  const message =
    detailMessage && detailMessage.constatareId === c.id && detailMessage.tab === key
      ? `<div class="dept-note">${escapeHtml(detailMessage.text)}</div>`
      : "";

  /* mapare câmp → config key pentru MULTILINE_FIELD_CONFIG (incl. piese_materiale acum) */
  const deptFieldConfigMap = {
    mechanic: {
      constatari: "mechanic_constatari",
      lucrari_efectuate: "mechanic_lucrari",
      piese_materiale: "mechanic_piese",
    },
    electric: {
      constatari: "electric_constatari",
      lucrari_efectuate: "electric_lucrari",
      piese_materiale: "electric_piese",
    },
    paint: {
      elemente_lucrate: "paint_elemente",
      constatari: "paint_constatari",
      lucrari_efectuate: "paint_lucrari",
      piese_materiale: "paint_piese",
    },
    prep: {
      elemente_lucrate: "prep_elemente",
      constatari: "prep_constatari",
      lucrari_efectuate: "prep_lucrari",
      piese_materiale: "prep_piese",
    },
    /* etichetele și placeholder-ele specifice formularului Detailing */
    detailing: {
      constatari: "detailing_constatari",
      lucrari_efectuate: "detailing_lucrari",
    },
  };
  const fieldConfig = deptFieldConfigMap[key] || {};

  /* generează field cu multiline placeholder + helper + warning dacă e țintit */
  const field = (label, dataKey, extra = "") => {
    const cfgKey = fieldConfig[dataKey];
    const cfg = cfgKey ? MULTILINE_FIELD_CONFIG[cfgKey] : null;
    const placeholderAttr = cfg ? ` placeholder="${escapeHtml(cfg.placeholder)}"` : "";
    const helperHtml = cfgKey ? buildMultilineHelperHtml(cfgKey) : "";
    return `<div class="field ${extra}"><label>${label}</label><textarea class="control" data-dept-key="${dataKey}"${placeholderAttr}>${escapeHtml(row[dataKey] || "")}</textarea>${helperHtml}</div>`;
  };

  /* eticheta câmpului piese_materiale; numai Mecanica folosește „Piese necesare / de înlocuit” */
  const pieseLabel = key === "mechanic" ? "Piese necesare / de înlocuit" : "Piese / materiale folosite";
  const fields = d.compactFields
    ? `${field("Starea vehiculului / Defecțiuni constatate", "constatari")}${field("Servicii / lucrări efectuate", "lucrari_efectuate")}`
    : d.hasElements
      ? `${field("Elemente lucrate", "elemente_lucrate")}${field("Defecțiuni constatate", "constatari")}${field("Lucrare efectuată", "lucrari_efectuate")}${field(pieseLabel, "piese_materiale")}`
      : `${field("Defecțiuni constatate", "constatari")}${field("Lucrare efectuată", "lucrari_efectuate")}${field(pieseLabel, "piese_materiale", "parts-half")}`;
  /* Detailing afișează numai controalele departamentale cerute, fără date generale sau poze */
  const complaintNote = d.compactFields
    ? ""
    : `<div class="dept-note">Sesizare client: ${escapeHtml(c.complaint || "—").replaceAll("\n", " · ")}</div>`;
  const photosSection = d.compactFields
    ? ""
    : '<div class="section photos-row"><div class="photos-title">Poze</div><div class="photos-soon">În curând</div><button class="btn btn-ghost" disabled>Adaugă poze</button></div>';
  return `${message}${complaintNote}<div class="section dept-header-section"><div class="dept-header-row"><div class="dept-header-title">${d.title}</div><div class="dept-responsibles">Responsabili: ${people.length ? escapeHtml(people.join(" | ")) : "Nerepartizat"}</div><div class="section-status"><select class="control dept-status-select" id="deptStatus"><option ${statusUi === "⚪ De făcut" ? "selected" : ""}>⚪ De făcut</option><option ${statusUi === "🔵 În lucru" ? "selected" : ""}>🔵 În lucru</option><option ${statusUi === "🟠 Așteptare piese" ? "selected" : ""}>🟠 Așteptare piese</option><option ${statusUi === "🟢 Finalizat" ? "selected" : ""}>🟢 Finalizat</option></select></div></div></div><div class="section"><div class="section-title">Constatare și lucrare</div><div class="dept-fields ${d.hasElements ? "dept-fields-four" : "dept-fields-three"}">${fields}</div></div>${photosSection}`;
}
function historyContent(c) {
  const logs = auditLogsByCar.get(Number(c.id)) || [];
  const events = logs.length
    ? `<div class="timeline">${logs
        .map((row) => {
          const title = limitAuditText(row.actiune || "Activitate", 70);
          /* în istoricul fișei, prefixul cu număr și identificator este redundant */
          const description = limitAuditText(String(row.descriere || "").replace(/^(?:[^·]{1,24} · )?constatare #\d+ · /, ""), 180);
          const user = limitAuditText(row.user_name || "Utilizator necunoscut", 80);
          return `<div class="event"><b>${escapeHtml(title)}</b>${description ? `<div>${escapeHtml(description)}</div>` : ""}<small>${formatDateTimeRO(row.created_at)} · ${escapeHtml(user)}</small></div>`;
        })
        .join("")}</div>`
    : `<div class="value">Nu există activitate înregistrată pentru această mașină.</div>`;
  return `<div class="section"><div class="section-title">Rezumat timp</div><div class="history-summary"><div><label>Intrare</label><strong>${formatDateTimeRO(c.created_at)}</strong></div><div><label>Timp în service</label><strong>${formatServiceDuration(c.created_at, c.completed_at)}</strong></div><div><label>Așteptare piese</label><strong>${formatCompactDuration(getWaitingMs(c.id))}</strong></div></div></div><div class="section"><div class="section-title">Istoric activitate</div>${events}</div>`;
}
function departmentTabClass(constatareId, key) {
  const status = getDepartmentRow(constatareId, key)?.status || "";
  if (status === "Finalizat") return "done-tab";
  if (status === "Așteptare piese") return "progress-tab";
  if (status === "În lucru") return "work-tab";
  return "";
}
function renderDetail() {
  const pane = document.querySelector("#detailPane");
  if (creating) {
    pane.innerHTML = `<div class="detail-header"><div class="vehicle-title-line"><div><div class="vehicle-title">Constatare nouă</div><div class="vehicle-summary">Completează datele vizitei; numărul fișei se generează numai la salvare</div></div></div></div><div class="content">${generalContent(cnConstatareDraft || { status: "work" }, true)}<div class="form-actions"><span id="dirtyLabel" class="dirty-label ${hasUnsavedChanges ? "" : "hidden"}">Modificări nesalvate</span><button class="btn btn-ghost" id="cancelBtn">Anulează</button><button class="btn btn-primary" id="createBtn">Salvează</button></div></div>`;
    document.querySelector("#cancelBtn").onclick = () => {
      if (!confirmDiscardUnsaved()) return;
      clearDirtyState();
      clearManualPlateLookup();
      cnConstatareDraft = null;
      creating = false;
      render();
    };
    const createBtn = document.querySelector("#createBtn");
    createBtn.onclick = async () => {
      const originalText = createBtn.textContent;
      createBtn.disabled = true;
      createBtn.textContent = "Se salvează...";
      try {
        if (manualPlateLookupPromise) await manualPlateLookupPromise;
        const payload = getEditableCarPayload({ includeKmOut: false });
        /* ID-urile personalului selectat, citite înainte de re-randare */
        const assignmentPersonIds = getSelectedAssignmentPersonIds();
        /* păstrează legăturile exacte primite din dosarul C&N, fără identificare după text */
        const draftLinks = manualPlateLookupLinks || cnConstatareDraft;
        if (draftLinks?.clientId && draftLinks?.vehicleId) {
          payload.client_id = draftLinks.clientId;
          payload.vehicle_id = draftLinks.vehicleId;
        }
        const { id, cnWarning } = await createNewConstatareRecord(payload);
        /* repartizările structurate pentru toate departamentele */
        const assignmentWarning = await trySyncConstatareAssignments(id, assignmentPersonIds);
        clearDirtyState();
        clearManualPlateLookup();
        cnConstatareDraft = null;
        creating = false;
        editing = false;
        activeTab = "general";
        await loadCars(id);
        if (cnWarning) {
          alert(`Constatarea a fost salvată, dar necesită verificare manuală. ${cnWarning}`);
        }
        if (assignmentWarning) {
          alert(`Constatarea a fost salvată, dar sincronizarea repartizărilor a eșuat. ${assignmentWarning}`);
        }
      } catch (error) {
        console.error(error);
        reportConstatariDiagnostic("creare_fisa", error, "medium", "Generarea sau salvarea fișei a eșuat");
        alert("Nu s-a putut genera sau salva fișa.");
        createBtn.disabled = false;
        createBtn.textContent = originalText;
      }
    };
    attachNewConstatarePlateLookup();
    attachAllMultilineListeners();
    return;
  }
  const c = cars.find((x) => x.id === selectedId);
  if (!c) {
    /* fără selecție, acțiunea de deviz rămâne vizibilă dar dezactivată pentru utilizatorii autorizați */
    const disabledFinalEstimateButton = canGenerateFinalEstimate
      ? '<div class="detail-header"><div class="header-tools"><button class="btn btn-primary final-estimate-trigger" type="button" disabled><i data-lucide="receipt-text" aria-hidden="true"></i>Generează deviz final</button></div></div>'
      : "";
    pane.innerHTML = `${disabledFinalEstimateButton}<div class="empty"><div><strong>${listErrorMessage ? "Nu s-au putut încărca detaliile" : "Nicio mașină selectată"}</strong><div>${listErrorMessage ? "Verifică consola pentru detalii." : "Selectează o constatare din listă."}</div></div></div>`;
    refreshLucideIcons();
    return;
  }
  const tabNames = [
    ["general", "Date mașină & constatări"],
    ["mechanic", "Mecanică"],
    ["electric", "Electrică"],
    ["paint", "Vopsitorie"],
    ["prep", "Pregătire"],
    ["detailing", "Detailing"],
    ["history", "Istoric"],
  ];
  /* actiunea de deviz este vizibilă numai cu permisiunea existentă deviz_final */
  const linkedFinalEstimate = finalEstimateByConstatare.get(Number(c.id));
  const linkedFinalEstimateLabel = formatFinalEstimateId(linkedFinalEstimate?.id_deviz_final);
  const finalEstimateButton = canGenerateFinalEstimate
    ? `<button class="btn btn-primary final-estimate-trigger" id="finalEstimateBtn" type="button" ${Number.isFinite(Number(c.id)) ? "" : "disabled"}><i data-lucide="${linkedFinalEstimateLabel ? "external-link" : "receipt-text"}" aria-hidden="true"></i>${linkedFinalEstimateLabel ? `Deschide devizul ${linkedFinalEstimateLabel}` : "Generează deviz final"}</button>`
    : "";
  pane.innerHTML = `<div class="detail-header"><div class="vehicle-title-line"><div><div class="vehicle-title">${c.plate} · ${c.model}</div><div class="vehicle-summary">${c.client} · Intrare: ${c.date} · ${c.days} în service</div></div><span class="status ${statusClass(c.status)}">${c.statusText}</span><span class="file-no">Fișa ${c.file}</span><div class="header-tools">${finalEstimateButton}<div class="print-menu-wrap"><button class="btn btn-ghost" id="printMenuBtn">Tipărește fișa</button><div class="print-menu hidden" id="printMenu"><button type="button" data-print="rar">Fișă RAR – intrare</button><button type="button" data-print="electronic">Fișă tehnică electronică</button></div></div></div></div></div><nav class="tabs">${tabNames.map(([k, n]) => `<button class="tab ${activeTab === k ? "active" : ""} ${deptData[k] ? departmentTabClass(c.id, k) : ""}" data-tab="${k}">${n}</button>`).join("")}</nav><div class="content">${activeTab === "general" ? generalContent(c) : activeTab === "history" ? historyContent(c) : deptContent(activeTab, c)}</div><div class="footer-actions"><span id="dirtyLabel" class="dirty-label ${hasUnsavedChanges ? "" : "hidden"}">Modificări nesalvate</span>${activeTab === "general" ? (editing ? '<button class="btn btn-ghost" id="cancelEdit">Anulează</button><button class="btn btn-primary" id="saveEdit">Salvează modificările</button>' : "") : activeTab !== "history" ? '<button class="btn btn-primary" id="saveDept">Salvează</button>' : ""}</div>`;
  const finalEstimateBtn = document.querySelector("#finalEstimateBtn");
  if (finalEstimateBtn) {
    finalEstimateBtn.onclick = handleFinalEstimateAction;
    void refreshFinalEstimateForSelected();
  }
  const printBtn = document.querySelector("#printMenuBtn");
  const printMenu = document.querySelector("#printMenu");
  if (printBtn && printMenu) {
    printBtn.onclick = (event) => {
      event.stopPropagation();
      printMenu.classList.toggle("hidden");
    };
    printMenu.onclick = (event) => {
      event.stopPropagation();
      const printKind = event.target.closest("[data-print]")?.dataset.print;
      if (!printKind) return;
      const selectedCar = cars.find((car) => car.id === selectedId);
      if (!selectedCar) {
        alert("Nu există mașină selectată pentru printare.");
        return;
      }
      printMenu.classList.add("hidden");
      if (printKind === "rar") {
        /* Fișă RAR – intrare: payload neschimbat, secțiunile mecanicului rămân goale */
        localStorage.setItem(
          "currentConstatarePrint",
          JSON.stringify(buildConstatarePrintPayload(selectedCar)),
        );
        window.open("constatare-print.html?mode=intrare", "_blank");
      } else if (printKind === "electronic") {
        /* Fișă tehnică electronică: blochează printarea dacă o secțiune depășește 14 linii */
        const printPayload = buildElectronicPrintPayload(selectedCar);
        const countLines = (text) => String(text || "").split(/\r?\n/).filter((line) => line.trim()).length;
        const overflow = [
          ["Defecțiuni constatate în timpul reparației (Constatare finală)", countLines(printPayload.constatareFinala)],
          ["Recomandări pentru client (Observații)", countLines(printPayload.recomandari)],
        ].filter(([, n]) => n > 14);
        if (overflow.length) {
          const details = overflow.map(([name, n]) => `• ${name}: ${n} linii`).join("\n");
          alert(`Fișa tehnică electronică nu poate fi tipărită: maximum 14 linii nevide pe secțiune.\n${details}\n\nScurtează textul și încearcă din nou.`);
          return;
        }
        localStorage.setItem("currentConstatarePrint", JSON.stringify(printPayload));
        window.open("constatare-print.html?mode=electronic", "_blank");
      }
    };
  }
  document.querySelectorAll(".tab").forEach(
    (t) =>
      (t.onclick = async () => {
        if (t.dataset.tab === activeTab) return;
        if (!confirmDiscardUnsaved()) return;
        clearDirtyState();
        activeTab = t.dataset.tab;
        editing = false;
        if (activeTab === "history") {
          try {
            await loadAuditLogsForCar(selectedId);
          } catch (error) {
            console.error(error);
          }
        }
        renderDetail();
      }),
  );
  /* import manual din Mecanică: citește constatari_departamente (departament Mecanica, coloana constatari), fără salvare automată */
  const importBtn = document.querySelector("#importMechanicFinding");
  if (importBtn) {
    importBtn.onclick = async () => {
      const target = document.querySelector('[data-key="finalFinding"]');
      if (!target || !selectedId) return;
      importBtn.disabled = true;
      try {
        const { data, error } = await supabaseClient
          .from("constatari_departamente")
          .select("constatari")
          .eq("constatare_id", selectedId)
          .eq("departament", deptData.mechanic.db)
          .limit(1)
          .maybeSingle();
        if (error) throw error;
        const mechanicText = String(data?.constatari || "");
        if (!mechanicText.trim()) {
          alert("Nu există text de importat în departamentul Mecanică.");
          return;
        }
        if (
          target.value.trim() &&
          !confirm("Constatarea finală conține deja text. Îl înlocuiești cu textul din Mecanică?")
        ) {
          return;
        }
        target.value = mechanicText;
        markDirty();
      } catch (error) {
        console.error(error);
        alert("Nu s-a putut citi textul din Mecanică.");
      } finally {
        importBtn.disabled = false;
      }
    };
  }
  const eb = document.querySelector("#editBtn");
  if (eb)
    eb.onclick = () => {
      editing = true;
      renderDetail();
    };
  const ce = document.querySelector("#cancelEdit");
  if (ce)
    ce.onclick = () => {
      if (!confirmDiscardUnsaved()) return;
      clearDirtyState();
      editing = false;
      renderDetail();
    };
  const se = document.querySelector("#saveEdit");
  if (se)
    se.onclick = async () => {
      const currentId = selectedId;
      const previousCar = cars.find((car) => car.id === currentId) || {};
      const previousStatus = previousCar.statusText || "";
      const previousResponsabili = previousCar.responsabili || "";
      const originalText = se.textContent;
      se.disabled = true;
      se.textContent = "Se salvează...";
      try {
        /* recitește legăturile pentru ca validarea să nu depindă de un obiect UI rămas în memorie */
        const { data: currentLinks, error: linksError } = await supabaseClient
          .from("constatari")
          .select("client_id, vehicle_id")
          .eq("id", currentId)
          .single();
        if (linksError) throw linksError;
        const linkedCar = {
          ...previousCar,
          clientId: currentLinks?.client_id || previousCar.clientId || null,
          vehicleId: currentLinks?.vehicle_id || previousCar.vehicleId || null,
        };
        const formPayload = getEditableCarPayload();
        /* ID-urile personalului selectat, citite înainte de re-randare */
        const assignmentPersonIds = getSelectedAssignmentPersonIds();
        const validation = await validateLinkedVehicleIdentity(
          linkedCar,
          formPayload,
        );
        const payload = validation.payload;
        if (validation.warnings.length) {
          alert(validation.warnings.join(" "));
          se.disabled = false;
          se.textContent = originalText;
          return;
        }

        /* sincronizează masterul înaintea snapshot-ului; orice problemă oprește salvarea constatării */
        let cnSyncWarnings = [];
        try {
          cnSyncWarnings = await syncLinkedConstatareToCn(linkedCar, payload);
        } catch (syncError) {
          console.error("Sincronizarea Constatări → Clienți & Notificări:", syncError);
          throw new Error(
            `Datele C&N nu au putut fi sincronizate: ${syncError?.message || "eroare necunoscută"}.`,
          );
        }
        if (cnSyncWarnings.length) {
          alert(cnSyncWarnings.join(" "));
          se.disabled = false;
          se.textContent = originalText;
          return;
        }

        const statusBefore = {};
        const statusPayload = await applyExistingCarStatusRules(
          currentId,
          payload.status,
          statusBefore,
        );
        const { data, error } = await supabaseClient
          .from("constatari")
          .update({ ...payload, ...statusPayload })
          .eq("id", currentId)
          .select("id")
          .single();
        if (error) throw error;
        if (!data?.id) throw new Error("Update fără ID returnat.");
        /* confirmă după salvare că snapshot-ul și telefonul principal au aceeași valoare */
        if (String(payload.telefon || "").trim() && linkedCar.clientId) {
          const [{ data: savedConstatare, error: savedConstatareError }, { data: savedPhone, error: savedPhoneError }] = await Promise.all([
            supabaseClient
              .from("constatari")
              .select("id, telefon")
              .eq("id", currentId)
              .single(),
            supabaseClient
              .from("clienti_contacte")
              .select("id, valoare")
              .eq("client_id", linkedCar.clientId)
              .eq("tip", "telefon")
              .eq("este_principal", true)
              .order("id", { ascending: true })
              .limit(1)
              .maybeSingle(),
          ]);
          if (savedConstatareError) throw savedConstatareError;
          if (savedPhoneError) throw savedPhoneError;
          console.log("[C&N sync telefon]", {
            client_id: linkedCar.clientId,
            telefon_formular: payload.telefon,
            telefon_cn_gasit: savedPhone?.valoare || null,
            actiune: "VERIFY_FINAL",
          });
          const { data: allPhones, error: allPhonesError } = await supabaseClient
            .from("clienti_contacte")
            .select("id, valoare, este_principal")
            .eq("client_id", linkedCar.clientId)
            .eq("tip", "telefon");
          if (allPhonesError) throw allPhonesError;
          /* fișa poate purta un număr secundar al clientului */
          if (
            normalizeCnPhone(savedConstatare?.telefon) !== normalizeCnPhone(savedPhone?.valoare)
            && !cnPhoneMustKeepPrimary(allPhones, savedConstatare?.telefon)
          ) {
            throw new Error(
              "Telefonul salvat în constatare diferă de telefonul principal C&N.",
            );
          }
        }
        const nextStatus = mapStatus(payload.status).statusText;
        if (previousStatus && previousStatus !== nextStatus) {
          const oldStatus = statusBefore.status ? mapStatus(statusBefore.status).statusText : "";
          await logConstatariAudit(
            currentId,
            "STATUS_CHANGE",
            oldStatus && oldStatus !== nextStatus
              ? `Status general: ${oldStatus} → ${nextStatus}`
              : `Status general: ${nextStatus}`,
            payload.nr_inmatriculare,
          );
          if (payload.status === "Finalizat") {
            await logConstatariAudit(
              currentId,
              "CAR_DONE",
              "Mașină confirmată finalizată",
              payload.nr_inmatriculare,
            );
          } else if (payload.status === "Arhivat") {
            await logConstatariAudit(currentId, "ARCHIVE", "Mașină arhivată", payload.nr_inmatriculare);
          } else if (previousCar.status === "archived") {
            await logConstatariAudit(
              currentId,
              "REACTIVATE",
              "Mașină reactivată",
              payload.nr_inmatriculare,
            );
          }
        }
        if (previousResponsabili !== payload.responsabili) {
          const repartizare = payload.responsabili || "Nerepartizat";
          await logConstatariAudit(
            currentId,
            "ASSIGNMENT_CHANGE",
            `Repartizare: ${repartizare}`,
            payload.nr_inmatriculare,
          );
        }
        /* sincronizează constatari_repartizari după salvarea reușită a constatării */
        const assignmentWarning = await trySyncConstatareAssignments(currentId, assignmentPersonIds);
        clearDirtyState();
        editing = false;
        await loadCars(currentId);
        if (assignmentWarning) {
          alert(`Modificările constatării au fost salvate, dar sincronizarea repartizărilor a eșuat. ${assignmentWarning}`);
        }
      } catch (error) {
        console.error(error);
        reportConstatariDiagnostic("salvare_constatare", error, "medium", "Salvarea constatării a eșuat");
        alert(error?.message || "Nu s-au putut salva modificările.");
        se.disabled = false;
        se.textContent = originalText;
      }
    };
  const sd = document.querySelector("#saveDept");
  if (sd)
    sd.onclick = async () => {
      const currentId = selectedId;
      const currentTab = activeTab;
      const originalText = sd.textContent;
      sd.disabled = true;
      sd.textContent = "Se salvează...";
      try {
        await saveDepartment(currentId, currentTab);
        detailMessage = {
          constatareId: currentId,
          tab: currentTab,
          text: "Salvat.",
        };
        clearDirtyState();
        activeTab = currentTab;
        await loadCars(currentId);
      } catch (error) {
        console.error("Salvare departament:", error);
        reportConstatariDiagnostic("salvare_departament", error, "medium", "Salvarea departamentului a eșuat");
        alert("Nu s-a putut salva departamentul.");
        sd.disabled = false;
        sd.textContent = originalText;
      }
    };

  /* atașează listeneri pentru normalizare și avertismente virgule */
  attachAllMultilineListeners();
  refreshLucideIcons();
}
function render() {
  updateFilterCounts();
  renderList();
  renderDetail();
}
async function loadDepartmentRows(constatareIds) {
  departmentRows.clear();
  loadedDepartmentCarIds.clear();
  if (!constatareIds.length) return;
  const { data, error } = await supabaseClient
    .from("constatari_departamente")
    .select("id, constatare_id, departament, constatari, lucrari_efectuate, status, updated_at, finalizat_la, piese_materiale, elemente_lucrate")
    .in("constatare_id", constatareIds);
  if (error) throw error;
  (data || []).forEach((row) => {
    const constatareId = Number(row.constatare_id);
    const byDept = departmentRows.get(constatareId) || {};
    if (!byDept[row.departament]) byDept[row.departament] = row;
    departmentRows.set(constatareId, byDept);
  });
  /* marchează inclusiv constatările fără rânduri departamentale drept încărcate */
  constatareIds.forEach((id) => loadedDepartmentCarIds.add(Number(id)));
}
async function loadDepartmentAssignments(constatareIds) {
  departmentAssignments.clear();
  if (!constatareIds.length) return;
  const { data, error } = await supabaseClient
    .from("constatari_repartizari")
    .select("constatare_id, service_personal:service_personal_id(id, nume, departament, activ)")
    .in("constatare_id", constatareIds)
    .eq("activ", true)
    .is("retras_la", null);
  if (error) throw error;
  (data || []).forEach((row) => {
    const person = Array.isArray(row.service_personal)
      ? row.service_personal[0]
      : row.service_personal;
    const key = getDepartmentKeyFromDb(person?.departament);
    /* Detailing afișează numai personal activ din departamentul corespunzător */
    if (key === "detailing" && person?.activ === false) return;
    const dept = deptData[key]?.db;
    if (!dept) return;
    const constatareId = Number(row.constatare_id);
    const byDept = departmentAssignments.get(constatareId) || {};
    byDept[dept] = byDept[dept] || [];
    byDept[dept].push(person);
    departmentAssignments.set(constatareId, byDept);
  });
}
async function loadWaitingIntervals(constatareIds) {
  waitingIntervals.clear();
  if (!constatareIds.length) return;
  const { data, error } = await supabaseClient
    .from("constatari_asteptare_piese")
    .select("constatare_id, inceput, sfarsit")
    .in("constatare_id", constatareIds)
    .order("inceput", { ascending: true });
  if (error) throw error;
  (data || []).forEach((row) => {
    const constatareId = Number(row.constatare_id);
    const rows = waitingIntervals.get(constatareId) || [];
    rows.push(row);
    waitingIntervals.set(constatareId, rows);
  });
}
async function loadAuditLogsForCar(constatareId) {
  if (!constatareId) return;
  const { data, error } = await supabaseClient
    .from("audit_logs")
    .select("created_at, actiune, descriere, user_name")
    .eq("modul", "Constatari")
    .eq("entitate", "constatare")
    .eq("entitate_id", String(constatareId))
    .order("created_at", { ascending: false })
    .limit(80);
  if (error) throw error;
  auditLogsByCar.set(Number(constatareId), data || []);
}
async function loadCars(preferredSelectedId = null, options = {}) {
  const { preserveActiveInput = false } = options;
  if (activeLoadCarsPromise) return activeLoadCarsPromise;
  const myGeneration = ++loadCarsGeneration;
  const run = (async () => {
    listErrorMessage = "";
    try {
      const { data, error } = await supabaseClient
        .from("constatari")
        .select("id, created_at, client_id, vehicle_id, nr_inmatriculare, model_masina, serie_vin, kilometraj, defectiuni_client, defectiuni_mecanic, observatii, constatare_finala, status, este_urgent, client, telefon, km_iesire, nr_fisa, data_finalizarii, responsabili")
        .order("created_at", { ascending: false });
      if (myGeneration !== loadCarsGeneration) return;
      if (error) throw error;
      const rows = data || [];
      const constatareIds = rows.map((row) => row.id);
      const anchorId = preferredSelectedId != null ? preferredSelectedId : selectedId;
      const nextSelectedRow = rows.find((row) => row.id === anchorId);
      const nextSelectedId = nextSelectedRow?.id || rows[0]?.id || null;
      const shouldLoadAudit = !hasUnsavedChanges && nextSelectedId != null;

      /* relațiile și auditul selectat sunt independente după obținerea ID-urilor */
      const relatedResults = await Promise.allSettled([
        loadDepartmentRows(constatareIds),
        loadDepartmentAssignments(constatareIds),
        loadWaitingIntervals(constatareIds),
        shouldLoadAudit
          ? loadAuditLogsForCar(nextSelectedId)
          : Promise.resolve(),
      ]);
      if (myGeneration !== loadCarsGeneration) return;

      /* așteaptă toate citirile înainte de randare și păstrează erorile relațiilor fatale */
      const relationFailure = relatedResults
        .slice(0, 3)
        .find((result) => result.status === "rejected");
      if (relationFailure) throw relationFailure.reason;
      const auditResult = relatedResults[3];
      if (auditResult.status === "rejected") console.error(auditResult.reason);

      cars.length = 0;
      rows.forEach((row) => cars.push(mapCar(row)));

      const stillExists = cars.find((row) => row.id === anchorId);
      if (hasUnsavedChanges) {
        if (anchorId != null && !stillExists) {
          console.warn(`Constatări loadCars: vehiculul selectat (id=${anchorId}) nu mai există în lista nouă, dar formularul are modificări nesalvate. Păstrăm selecția.`);
        }
      } else {
        selectedId = stillExists?.id || cars[0]?.id || null;
      }
      updateFilterCounts();
      if (hasUnsavedChanges) {
        renderList();
        return;
      }
      if (preserveActiveInput && isTextEntryActive()) {
        renderList();
        return;
      }
      if (myGeneration !== loadCarsGeneration) return;
      render();
    } catch (error) {
      console.error(error);
      reportConstatariDiagnostic("incarcare_date", error, "medium", "Eroare la încărcarea constatărilor");
      if (hasUnsavedChanges) {
        listErrorMessage = "Eroare la încărcarea constatărilor";
        updateFilterCounts();
        try { renderList(); } catch (_) {}
        return;
      }
      cars.length = 0;
      selectedId = null;
      listErrorMessage = "Eroare la încărcarea constatărilor";
      updateFilterCounts();
      render();
    }
  })();
  activeLoadCarsPromise = run;
  run.finally(() => {
    if (activeLoadCarsPromise === run) activeLoadCarsPromise = null;
  });
  return run;
}
async function loadServicePeople() {
  try {
    const { data, error } = await supabaseClient
      .from("service_personal")
      .select("id, nume, departament, user_id, ordine")
      .eq("activ", true)
      .order("ordine", { ascending: true })
      .order("nume", { ascending: true });
    if (error) throw error;
    servicePeople = data || [];
    servicePeopleLoaded = true;
    servicePeopleError = false;
  } catch (error) {
    console.error(error);
    servicePeople = [];
    servicePeopleLoaded = true;
    servicePeopleError = true;
  }
  if (hasUnsavedChanges) {
    updateDirtyUI();
    return;
  }
  if (creating || (editing && activeTab === "general")) {
    renderDetail();
  }
}
function refreshLocalTimes() {
  if (finalEstimateModalOpen) return;
  cars.forEach((car) => {
    car.days = formatServiceDuration(car.created_at, car.completed_at);
  });
  renderList();
  if (hasUnsavedChanges) return;
  if (activeTab === "history" && !isTextEntryActive()) renderDetail();
}
function startPeriodicRefresh() {
  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      if (creating) return;
      if (finalEstimateModalOpen) return;
      if (activeLoadCarsPromise) return;
      loadCars(selectedId, { preserveActiveInput: true });
    }, 15000);
  }
  if (!localTimeTimer) {
    localTimeTimer = setInterval(refreshLocalTimes, 60000);
  }
}
function setupPrintMenuClose() {
  if (window.constatariV2PrintMenuCloseReady) return;
  window.constatariV2PrintMenuCloseReady = true;
  document.addEventListener("click", (event) => {
    if (event.target.closest(".print-menu-wrap")) return;
    document
      .querySelectorAll(".print-menu")
      .forEach((menu) => menu.classList.add("hidden"));
  });
}
function hasConstatariAccess(profile) {
  if (Number(profile?.rol_id) === 1) return true;
  return profile?.permissions?.constatari === true;
}
async function ensureConstatariV2Access() {
  const { data: sessionData, error: sessionError } =
    await supabaseClient.auth.getSession();
  if (sessionError) throw sessionError;
  const user = sessionData?.session?.user;
  if (!user?.id) {
    window.location.href = "../admin/login.html";
    return false;
  }
  const { data: profile, error } = await supabaseClient
    .from("auth_profiles")
    .select("rol_id, permissions")
    .eq("id", user.id)
    .single();
  if (error) throw error;
  /* aceeași regulă folosită în HUB: administrator sau permisiunea deviz_final */
  canGenerateFinalEstimate =
    Number(profile?.rol_id) === 1 || profile?.permissions?.deviz_final === true;
  if (!hasConstatariAccess(profile)) {
    window.location.href = "../../index.html";
    return false;
  }
  return true;
}
/* citește selecția directă a unei fișe fără a afecta deschiderea normală a paginii */
function readRequestedConstatareId() {
  const value = Number(new URLSearchParams(window.location.search).get("constatare_id"));
  return Number.isInteger(value) && value > 0 ? value : null;
}

/* tabul cerut de o notificare (?departament=Mecanica); valorile necunoscute sunt ignorate */
function readRequestedDepartmentTab() {
  const value = new URLSearchParams(window.location.search).get("departament");
  return Object.keys(deptData).find((key) => deptData[key].db === value) || null;
}

async function bootstrapConstatariV2() {
  try {
    const allowed = await ensureConstatariV2Access();
    if (!allowed) return;
    constatariV2AccessGranted = true;
    attachDirtyListener();
    setupFinalEstimatePreview();
    loadServicePeople();
    setupPrintMenuClose();
    const requestedConstatareId = readRequestedConstatareId();
    const cnRequest = consumeCnConstatareRequest();
    /* loadCars selectează ID-ul cerut dacă există și revine normal la primul rând dacă lipsește */
    /* departamentul se aplică numai împreună cu o fișă cerută explicit */
    const requestedTab = requestedConstatareId ? readRequestedDepartmentTab() : null;
    if (requestedTab) activeTab = requestedTab;
    await loadCars(requestedConstatareId);
    /* Diagnostic: lista esențială este utilizabilă; raportează numai încărcarea inițială peste 5 secunde */
    if (!listErrorMessage) window.HubDiag?.markReady("Constatări v2", "incarcare_initiala");
    /* fișă inexistentă: nu deschidem departamentul altei mașini */
    if (requestedTab && selectedId !== requestedConstatareId) {
      activeTab = "general";
      render();
    }
    if (cnRequest) {
      try {
        /* deschide un draft local; INSERT-ul și nr_fisa apar numai la click pe Salvează */
        const payload = await buildConstatarePayloadFromCn(cnRequest);
        cnConstatareDraft = mapCnPayloadToDraft(payload);
        manualPlateLookupLinks = null;
        manualPlateAutofill = null;
        creating = true;
        editing = false;
        activeTab = "general";
        clearDirtyState();
        render();
      } catch (creationError) {
        console.error("Pregătirea draftului din C&N:", creationError);
        alert(`Draftul constatării nu a putut fi pregătit: ${creationError?.message || "eroare necunoscută"}.`);
      }
    }
    updateDirtyUI();
    startPeriodicRefresh();
  } catch (error) {
    console.error(error);
    reportConstatariDiagnostic("initializare", error, "medium", "Inițializarea Constatări v2 a eșuat");
    window.location.href = "../../index.html";
  }
}
document.querySelector("#search").addEventListener("input", renderList);
document.querySelector("#newBtn").onclick = () => {
  if (!constatariV2AccessGranted) return;
  if (!confirmDiscardUnsaved()) return;
  clearDirtyState();
  if (!servicePeopleLoaded) loadServicePeople();
  clearManualPlateLookup();
  cnConstatareDraft = null;
  creating = true;
  editing = false;
  render();
};
document.querySelectorAll(".filter").forEach(
  (f) =>
    (f.onclick = () => {
      activeFilter = f.dataset.filter;
      document
        .querySelectorAll(".filter")
        .forEach((x) => x.classList.toggle("active", x === f));
      renderList();
    }),
);
document.querySelector("#backBtn")?.addEventListener("click", (event) => {
  if (!confirmDiscardUnsaved()) {
    event.preventDefault();
    return;
  }
  clearDirtyState();
  window.location.href = "../../index.html";
});
bootstrapConstatariV2();
