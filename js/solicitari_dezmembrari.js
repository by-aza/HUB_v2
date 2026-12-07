(() => {
  "use strict";

  /* Tabelele și RPC-urile modulului folosesc sesiunea clientului comun HUB. */
  const requestTable = "dezmembrari_solicitari";
  const partsTable = "dezmembrari_solicitari_piese";
  const historyTable = "dezmembrari_solicitari_istoric";
  const profileFields = "porecla,prenume,nume";
  const requestFields = `id,vehicul,vin,an_fabricatie,motorizare,observatii,status,created_at,claimed_at,closed_at,
    responsabil_id,coleg:auth_profiles!responsabil_id(${profileFields}),
    piese:${partsTable}(id,pozitie,denumire,status,observatii)`;
  const requests = [];
  const noteDrafts = new Map();
  const pendingWrites = new Set();

  /* Starea ecranului și etichetele de status ale registrului. */
  const labels = {
    unclaimed: "Nepreluată", searching: "În căutare", checked: "Verificată", closed: "Finalizată",
  };
  const partLabels = { unchecked: "Neverificată", found: "Găsită", missing: "Lipsă" };
  const byId = (id) => document.getElementById(id);
  const list = byId("request-list");
  const detail = byId("request-detail-content");
  const search = byId("request-search");
  const filter = byId("request-filter");
  const activeView = byId("view-active");
  const archiveView = byId("view-archive");
  const searchByView = { active: "", archive: "" };
  let registerView = "active";
  const kpis = document.querySelectorAll("#request-kpis [data-filter]");
  const dialog = byId("request-dialog");
  const reopenDialog = byId("reopen-dialog");
  let reopenRequestId;
  const form = byId("request-form");
  const clock = new Intl.DateTimeFormat("ro-RO", { hour: "2-digit", minute: "2-digit" });
  /* Același prag ca în CSS pentru navigarea într-un singur panou. */
  const mobile = window.matchMedia("(max-width: 1099.98px)");
  /* Partajarea pe piesă rămâne disponibilă și pe telefoane în peisaj. */
  const partShareLayout = window.matchMedia("(max-width: 767.98px), (pointer: coarse) and (hover: none)");
  const backToRequests = byId("back-to-requests");
  const formMessage = byId("request-form-message");
  const newRequest = byId("new-request");
  /* Linkul de notificare este rezolvat după autentificare și citirea sub RLS. */
  let pendingRequestLink = new URLSearchParams(location.search).get("request");
  let requestLinkUnavailable = false;
  const pushBell = byId("push-preferences");
  const pushDialog = byId("push-dialog");
  const pushPersistent = byId("push-persistent");
  const pushEnable = byId("push-enable");
  const pushDisable = byId("push-disable");
  const pushStatus = byId("push-status");
  let pushManager;
  let pushBusy = false;
  /* Dialogurile WhatsApp sunt în afara dosarului reconstruit de Realtime. */
  const whatsappDialog = byId("whatsapp-dialog");
  const whatsappText = byId("whatsapp-text");
  const whatsappFeedback = byId("whatsapp-feedback");
  const whatsappLink = byId("open-whatsapp");
  let whatsappSession;
  const photoDialog = byId("photo-dialog");
  const photoForm = byId("photo-form");
  const photoText = byId("photo-text");
  const photoPrice = byId("photo-price");
  const priceSuffix = "\n\nPreț, vă rog!";
  const photoFeedback = byId("photo-feedback");
  const photoShare = byId("share-photos");
  const photoSources = byId("photo-sources");
  const photoCamera = byId("photo-camera");
  const photoGallery = byId("photo-gallery");
  const photoPreviews = byId("photo-previews");
  const manualPhotoShare = "Copiază mesajul și atașează fotografiile manual în WhatsApp.";
  let photoSession;
  let drawingPhotoPreviews = false;
  /* Camera live are propria selecție, transferată doar la confirmare. */
  const openPhotoCamera = byId("open-photo-camera");
  const cameraDialog = byId("photo-camera-dialog");
  const cameraVideo = byId("photo-camera-video");
  const cameraStatus = byId("photo-camera-status");
  const cameraPreviews = byId("photo-camera-previews");
  const shutter = byId("capture-photo");
  const confirmCameraPhotos = byId("confirm-camera-photos");
  const cameraDevice = byId("photo-camera-device");
  const cameraZoom = byId("photo-camera-zoom");
  const cameraZoomValue = byId("camera-zoom-value");
  const cameraZoomLevel = byId("camera-zoom-level");
  const cameraFocus = byId("photo-camera-focus");
  const cameraDeviceKey = "hub.solicitari_dezmembrari.cameraDeviceId";
  let cameraSession;
  let selectedId;
  let authorized = false;
  let canFinalize = false;
  let loaded = false;
  let readFailed = false;
  let channel;
  let refreshJob;
  let refreshAgain = false;
  let refreshTimer;
  let historyVersion = 0;
  let restoringFocus = false;
  let mobileDetailOpen = false;
  let listScroll = 0;

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  /* Observațiile rămân text simplu, cu linkuri validate numai pentru HTTP și HTTPS. */
  function observationMarkup(value) {
    let markup = "";
    let end = 0;
    for (const match of value.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
      let candidate = match[0].replace(/[.,;!?]+$/, "");
      while (candidate.endsWith(")") &&
          candidate.split(")").length > candidate.split("(").length) {
        candidate = candidate.slice(0, -1);
      }
      let url;
      try {
        url = new URL(candidate);
      } catch {
        continue;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      markup += escapeHtml(value.slice(end, match.index));
      markup += `<a href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(candidate)}</a>`;
      end = match.index + candidate.length;
    }
    return markup + escapeHtml(value.slice(end));
  }

  function normalize(value) {
    return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  }

  function selectedRequest() {
    return requests.find((request) => request.id === selectedId);
  }

  /* Workerul poate focaliza numai o filă care afișează deja dosarul cerut. */
  navigator.serviceWorker?.addEventListener("message", (event) => {
    if (event.source?.scriptURL !== new URL("/sw.js", location.origin).href ||
        event.data?.type !== "HUB_PUSH_CHECK_REQUEST") return;
    event.ports[0]?.postMessage(Boolean(authorized && loaded && (!mobile.matches || mobileDetailOpen) &&
      selectedRequest()?.id === event.data.requestId));
  });

  /* Operațiile de notificare nu blochează citirile, RPC-urile sau Realtime. */
  async function changePush(action) {
    const manager = pushManager;
    if (!manager || pushBusy) return;
    pushBusy = true;
    pushEnable.disabled = pushDisable.disabled = pushPersistent.disabled = true;
    pushStatus.textContent = "Se verifică preferințele…";
    try {
      const state = await manager[action](pushPersistent.checked);
      if (pushManager !== manager) return;
      pushBell.toggleAttribute("data-enabled", state.enabled === true);
      pushPersistent.checked = state.persistent === true;
      pushEnable.textContent = state.enabled ? "Salvează" : "Activează";
      pushEnable.disabled = pushPersistent.disabled = state.permission === "denied";
      pushDisable.hidden = !state.local;
      pushDisable.disabled = false;
      pushStatus.textContent = state.permission === "denied" ? "Notificările sunt blocate în setările browserului."
        : state.enabled ? "Notificările sunt active pe acest dispozitiv."
        : "Notificările sunt dezactivate pe acest dispozitiv.";
    } catch (error) {
      if (pushManager !== manager) return;
      pushStatus.textContent = error.message;
      pushEnable.disabled = pushPersistent.disabled = action === "status" || Notification.permission === "denied";
      pushDisable.disabled = false;
    } finally {
      pushBusy = false;
    }
  }

  pushBell.addEventListener("click", () => {
    pushStatus.textContent = "Notificările nu sunt disponibile în acest browser.";
    pushDialog.showModal();
    void changePush("status");
  });
  byId("push-close").addEventListener("click", () => pushDialog.close());
  pushEnable.addEventListener("click", () => void changePush("enable"));
  pushDisable.addEventListener("click", () => void changePush("disable"));

  function timeMarkup(at) {
    const date = new Date(at);
    return `<time datetime="${date.toISOString()}">${clock.format(date)}</time>`;
  }

  function statusMarkup(status) {
    return `<span class="sd-status" data-status="${status}">${labels[status]}</span>`;
  }

  function elapsedMarkup(request) {
    return `<span class="sd-elapsed" data-start="${request.createdAt}" data-end="${request.closedAt ?? ""}" data-status="${request.status}"></span>`;
  }

  /* Cronometrul nu reconstruiește lista și păstrează focusul în câmpuri. */
  function updateTimers() {
    // Începutul și oprirea vin din DB. Ceasul dispozitivului avansează doar durata activă.
    const now = Date.now();
    document.querySelectorAll(".sd-elapsed").forEach((timer) => {
      const elapsed = Math.max(0, (Number(timer.dataset.end) || now) - Number(timer.dataset.start));
      const seconds = Math.floor(elapsed / 1000);
      const minutes = Math.floor(seconds / 60);
      const remainder = String(seconds % 60).padStart(2, "0");
      timer.textContent = minutes < 60
        ? `${minutes}:${remainder}`
        : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
      timer.dataset.tone = timer.dataset.status === "unclaimed"
        ? (elapsed < 600_000 ? "green" : elapsed <= 1_800_000 ? "amber" : "red")
        : "neutral";
      timer.setAttribute("aria-label", `Timp scurs: ${minutes} minute și ${seconds % 60} secunde`);
    });
  }

  /* Arhiva păstrează căutarea proprie și afișează numai solicitările finalizate. */
  function setRegisterView(view) {
    if (view === registerView) return;
    searchByView[registerView] = search.value;
    registerView = view;
    search.value = searchByView[view];
    list.scrollTop = 0;
  }

  /* Rândurile afișate sunt determinate de vizualizare, căutare și status. */
  function renderList({ preserveSelection = false } = {}) {
    const previousScroll = list.scrollTop;
    const pageScroll = window.scrollY;
    const archive = registerView === "archive";
    const inView = requests.filter((request) => (request.status === "closed") === archive);
    const terms = normalize(search.value.trim()).split(/\s+/).filter(Boolean);
    const visible = inView.filter((request) => {
      if (!archive && filter.value !== "all" && request.status !== filter.value) return false;
      const searchable = normalize([
        request.vehicle, request.vin, request.colleague, `SD-${request.id}`,
        ...request.parts.map((item) => item.name),
      ].join(" "));
      return terms.every((term) => searchable.includes(term));
    });
    const previousSelection = selectedId;
    const selectionPool = preserveSelection ? inView : visible;
    if (!selectedRequest() || (!mobileDetailOpen && !selectionPool.some((request) => request.id === selectedId))) {
      selectedId = visible[0]?.id;
    }

    activeView.setAttribute("aria-pressed", String(!archive));
    archiveView.setAttribute("aria-pressed", String(archive));
    byId("register-title").textContent = archive ? "Arhivă finalizate" : "Registru solicitări";
    byId("request-filter-field").hidden = archive;
    byId("request-count").textContent = `${visible.length} din ${inView.length}`;
    for (const kpi of kpis) {
      const status = kpi.dataset.filter;
      kpi.querySelector("strong").textContent = requests.filter((request) => request.status === status).length;
      kpi.setAttribute("aria-pressed", String(archive ? status === "closed" : filter.value === status));
      kpi.disabled = !authorized || !loaded;
    }

    list.innerHTML = visible.map((request) => `
      <li${request.status === "unclaimed" ? ' class="sd-request-unclaimed"' : ""}><button type="button" class="sd-request" data-request="${request.id}" aria-pressed="${request.id === selectedId}">
        <span class="sd-request-line"><span class="sd-vehicle-name">${escapeHtml(request.vehicle)}</span>${statusMarkup(request.status)}</span>
        <span class="sd-request-parts">${request.parts.map((item) => escapeHtml(item.name)).join(" · ")}</span>
        <span class="sd-request-line sd-request-footer">
          <span class="sd-request-meta">
            ${request.vin ? `<span class="sd-vin">${escapeHtml(request.vin)}</span>` : ""}
            <span aria-label="Ora creării"><span class="sd-created-label">Creată la </span>${timeMarkup(request.createdAt)}</span>
            <span${request.colleague ? "" : ' class="sd-unassigned"'}>${escapeHtml(request.colleague || "Fără responsabil")}</span>
          </span>
          ${elapsedMarkup(request)}
        </span>
      </button>
      ${request.status === "unclaimed" ? `<button class="sd-button sd-quick-claim" type="button" data-claim-request="${request.id}" aria-label="Preia solicitarea SD-${request.id}"${pendingWrites.has(`claim:${request.id}`) ? " disabled" : ""}>Preia</button>` : ""}
      </li>`).join("") || '<li class="sd-empty">Nicio solicitare pentru filtrele selectate.</li>';
    if (!loaded) list.innerHTML = `<li class="sd-empty">${readFailed ? "Solicitările nu sunt disponibile." : "Se încarcă solicitările…"}</li>`;
    if (loaded && !inView.length) {
      list.innerHTML = `<li class="sd-empty">${archive ? "Arhiva nu conține solicitări finalizate." : "Nu există solicitări active."}</li>`;
    }
    renderDetail();
    if (!preserveSelection && selectedId !== previousSelection) void loadTimeline(selectedId);
    list.scrollTop = previousScroll;
    if (preserveSelection) window.scrollTo(0, pageScroll);
  }

  /* Acțiunile dosarului respectă ordinea preluare, verificare și finalizare. */
  function workflowAction(request, verified) {
    const busy = (action) => pendingWrites.has(`${action}:${request.id}`) ? " disabled" : "";
    if (request.status === "unclaimed") {
      return `<button class="sd-button sd-primary" type="button" data-action="claim"${busy("claim")}>Preia solicitarea</button>`;
    }
    if (request.status === "searching") {
      const disabled = !request.parts.length || verified < request.parts.length ? " disabled" : busy("check");
      return `<button class="sd-button sd-primary" type="button" data-action="verify"${disabled}>Finalizează verificarea</button>`;
    }
    if (canFinalize && request.status === "checked") {
      return `<button class="sd-button sd-primary" type="button" data-action="close"${busy("close")}>Finalizează solicitarea</button>`;
    }
    if (canFinalize && request.status === "closed") {
      return `<button class="sd-button" type="button" data-action="reopen" aria-haspopup="dialog" aria-controls="reopen-dialog"${busy("reopen")}>Redeschide solicitarea</button>`;
    }
    return "";
  }

  function verifiedCount(request) {
    return request.parts.filter((item) => item.status !== "unchecked").length;
  }

  function timelineMarkup(request) {
    if (!request.timeline) return '<li>Se încarcă cronologia…</li>';
    if (!request.timeline.length) return '<li>Niciun eveniment înregistrat.</li>';
    const actions = {
      created: "Solicitare înregistrată", first_viewed: "Prima vizualizare",
      claimed: "Solicitare preluată", checked: "Verificare finalizată", closed: "Solicitare finalizată",
      reopened: "Solicitare redeschisă",
    };
    return request.timeline.map((event) => {
      const item = request.parts.find((piece) => piece.id === String(event.piesa_id));
      const change = event.detalii || {};
      const description = actions[event.actiune] || [
        item?.name || "Piesă",
        change.status !== change.status_anterior ? partLabels[change.status] : "",
        change.observatii_modificate ? "Observații actualizate" : "",
      ].filter(Boolean).join(" — ");
      const actor = profileName(event.actor);
      return `<li>${timeMarkup(event.created_at)} ${escapeHtml(description)}${actor ? ` · ${escapeHtml(actor)}` : ""}</li>`;
    }).join("");
  }

  /* Liniile scurte de pe mobil afișează doar datele disponibile. */
  function mobileVehicleMarkup(request) {
    const lines = `
      ${request.year || request.engine ? `<p>${escapeHtml([request.year, request.engine].filter(Boolean).join(" · "))}</p>` : ""}
      ${request.vin ? `<p>VIN <span class="sd-vin">${escapeHtml(request.vin)}</span></p>` : ""}
      ${request.colleague ? `<p>${escapeHtml(request.colleague)}${request.claimedAt ? ` · preluată la ${timeMarkup(request.claimedAt)}` : ""}</p>` : ""}
    `;
    return lines.trim() ? `<div class="sd-vehicle-lines">${lines}</div>` : "";
  }

  /* Dosarul afișează vehiculul, progresul pieselor și cronologia. */
  function renderDetail() {
    const request = selectedRequest();
    if (!request) {
      detail.innerHTML = '<p class="sd-empty">Nicio solicitare selectată.</p>';
      syncShareDialogs();
      return;
    }
    const focused = detail.contains(document.activeElement) && document.activeElement.matches("textarea[data-note-id]")
      ? document.activeElement : null;
    const cursor = focused && [focused.selectionStart, focused.selectionEnd, focused.selectionDirection];
    const verified = verifiedCount(request);
    const timelineWasOpen = detail.querySelector(`details[data-timeline-for="${request.id}"]`)?.open;
    const openNotes = new Set(Array.from(
      detail.querySelectorAll(`details[data-notes-for="${request.id}"][open]`),
      (notes) => notes.dataset.partNotes,
    ));
    const timeline = `<ol class="sd-timeline">${timelineMarkup(request)}</ol>`;
    /* Fiecare piesă are acțiuni de verificare și un editor, plus WhatsApp pe mobil. */
    const parts = request.parts.map((item) => {
      const name = escapeHtml(item.name);
      const disabled = request.status === "searching" && !pendingWrites.has(`part:${item.id}`) ? "" : " disabled";
      const toggles = ["found", "missing"].map((status) =>
        `<button class="sd-part-toggle" type="button" data-part-status="${status}" aria-pressed="${item.status === status}"${disabled}>
          <span aria-hidden="true">${status === "found" ? "✓" : "×"}</span> ${partLabels[status]}
        </button>`).join("");
      const draft = noteDrafts.get(item.id);
      const note = draft ?? item.notes;
      const savedNote = item.notes.trim() ? `<p class="sd-observations sd-saved-note">${observationMarkup(item.notes)}</p>` : "";
      const editor = request.status === "closed" ? "" :
        `<details class="sd-part-notes" data-notes-for="${request.id}" data-part-notes="${item.id}"${openNotes.has(item.id) ? " open" : ""}>
          <summary>${note.trim() ? "Editează observația" : "Adaugă observație"}</summary>
          <textarea rows="1" maxlength="400" data-note-id="${item.id}" aria-label="Observații — ${name}" placeholder="Observații pentru piesă…">
${escapeHtml(note)}</textarea>
          <button class="sd-button sd-note-save" type="button" data-save-note="${item.id}"${draft === undefined ? " hidden" : ""}${pendingWrites.has(`note:${item.id}`) ? " disabled" : ""}>Salvează observația</button>
        </details>`;
      return `<article class="sd-part" data-part="${item.id}">
        <div class="sd-part-head">
          <div class="sd-part-title">
            <strong>${name}</strong>
            ${partShareLayout.matches ? `<button class="sd-button sd-part-share" type="button" data-share-part="${item.id}" aria-haspopup="dialog" aria-controls="photo-dialog" aria-label="Fotografii prin WhatsApp — ${name}">WhatsApp</button>` : ""}
          </div>
          <div class="sd-part-controls" role="group" aria-label="Status piesă — ${name}">
            <span class="sd-part-state sd-muted">${item.status === "unchecked" ? partLabels.unchecked : ""}</span>
            ${toggles}
          </div>
        </div>
        ${savedNote}
        ${editor}
      </article>`;
    }).join("");

    /* Antetul compact aliniază ID-ul și statusul cu butonul de revenire. */
    const identity = `<p class="sd-detail-id">SD-${request.id}</p>`;
    const title = `<h2>${escapeHtml(request.vehicle)}</h2>`;
    const status = statusMarkup(request.status);
    const action = workflowAction(request, verified);
    const shareRequest = partShareLayout.matches ? "" :
      '<button class="sd-button sd-request-share" type="button" data-share-request aria-haspopup="dialog" aria-controls="whatsapp-dialog" aria-label="Solicitare prin WhatsApp">WhatsApp</button>';
    const header = mobile.matches ? `
      <header class="sd-detail-head sd-compact-head">
        <div class="sd-compact-identity">${identity}${status}</div>
        ${title}
        ${mobileVehicleMarkup(request)}
        ${shareRequest ? `<div class="sd-compact-actions">${action}${shareRequest}</div>` : action}
      </header>` : `
      <header class="sd-detail-head">
        <div>${identity}${title}</div>
        <div class="sd-workflow-actions">${status}${action}${shareRequest}</div>
      </header>
      <dl class="sd-vehicle">
        <div><dt>VIN</dt><dd class="sd-vin">${escapeHtml(request.vin || "—")}</dd></div>
        <div><dt>An fabricație</dt><dd>${escapeHtml(request.year ?? "—")}</dd></div>
        <div><dt>Motorizare</dt><dd>${escapeHtml(request.engine || "—")}</dd></div>
        <div><dt>Responsabil</dt><dd>${escapeHtml(request.colleague || "Nealocat")}</dd>
          ${request.claimedAt ? `<dd class="sd-muted">Preluată la ${timeMarkup(request.claimedAt)}</dd>` : ""}</div>
      </dl>`;
    restoringFocus = true;
    detail.innerHTML = `
      ${header}
      ${request.status === "checked" && !canFinalize ? `<section class="sd-detail-section sd-handoff" tabindex="-1" aria-labelledby="handoff-title" aria-describedby="handoff-description">
        <div>
          <h3 id="handoff-title">Verificare finalizată</h3>
          <p id="handoff-description">Biroul va prelua solicitarea de aici.</p>
        </div>
        <button class="sd-button" type="button" data-return-to-register>Înapoi la solicitări</button>
      </section>` : ""}
      ${!mobile.matches || request.observations ? `<section class="sd-detail-section sd-general-notes">
        <h3>Observații generale</h3>
        <p class="sd-observations">${observationMarkup(request.observations || "—")}</p>
      </section>` : ""}
      <section class="sd-detail-section sd-parts-section">
        <div class="sd-parts-summary">
          <h3>Piese solicitate</h3>
          <span class="sd-muted" data-verified-count role="status">${verified} / ${request.parts.length} verificate</span>
        </div>
        <progress class="sd-parts-progress" aria-label="Piese verificate" value="${verified}" max="${request.parts.length || 1}"></progress>
        <div class="sd-parts">${parts}</div>
      </section>
      <section class="sd-detail-section">
        <details class="sd-timeline-section" data-timeline-for="${request.id}"${timelineWasOpen ? " open" : ""}>
          <summary>Cronologie</summary>
          ${timeline}
        </details>
      </section>`;
    if (focused) {
      const field = detail.querySelector(`textarea[data-note-id="${focused.dataset.noteId}"]`);
      if (field) {
        field.focus({ preventScroll: true });
        field.setSelectionRange(...cursor);
      }
    }
    restoringFocus = false;
    syncShareDialogs(request);
    updateTimers();
  }

  /* Datele vehiculului apar în ambele mesaje numai dacă sunt disponibile. */
  function whatsappVehicleLines(request) {
    return [
      `Solicitare SD-${request.id}`,
      `Vehicul: ${request.vehicle}`,
      request.year && `An fabricație: ${request.year}`,
      request.engine && `Motorizare: ${request.engine}`,
      request.vin && `VIN: ${request.vin}`,
    ].filter(Boolean);
  }

  /* Linkul fără număr lasă alegerea destinatarului în WhatsApp. */
  whatsappLink.addEventListener("click", () => {
    const url = new URL("https://wa.me/");
    url.searchParams.set("text", whatsappText.value);
    whatsappLink.href = url.href;
  });

  function openWhatsAppDialog(request) {
    whatsappSession = { requestId: request.id };
    const parts = request.parts.map((item) =>
      `• ${item.name}${item.notes.trim() ? `\n  Observații: ${item.notes}` : ""}`);
    whatsappText.value = [
      whatsappVehicleLines(request).join("\n"),
      ["Piese solicitate", ...parts].join("\n"),
      request.observations?.trim() && `Observații generale:\n${request.observations}`,
    ].filter(Boolean).join("\n\n");
    whatsappLink.href = "https://wa.me/";
    whatsappFeedback.textContent = "";
    whatsappDialog.showModal();
  }

  byId("close-whatsapp").addEventListener("click", () => whatsappDialog.close());
  whatsappDialog.addEventListener("close", () => {
    if (whatsappDialog.open) return;
    const previous = whatsappSession;
    whatsappSession = undefined;
    whatsappText.value = "";
    whatsappLink.href = "https://wa.me/";
    if (document.activeElement === document.body && previous?.requestId === selectedId) {
      detail.querySelector("[data-share-request]")?.focus({ preventScroll: true });
    }
  });

  /* Recitirea păstrează textul editat și închide dialoguri ale altor dosare. */
  function syncShareDialogs(request) {
    const visible = request && (!mobile.matches || mobileDetailOpen);
    if (whatsappDialog.open && (!visible || whatsappSession.requestId !== request.id)) whatsappDialog.close();
    if (!photoDialog.open) return;
    const item = request?.id === photoSession.requestId
      ? request.parts.find((piece) => piece.id === photoSession.partId) : null;
    if (!item || !visible) {
      closeLiveCamera();
      photoDialog.close();
      return;
    }
    const suffix = photoPrice.checked ? priceSuffix : "";
    const message = [
      ...whatsappVehicleLines(request),
      `Piesă: ${item.name}`,
      `Rezultat: ${partLabels[item.status]}`,
      item.notes.trim() && `Observații piesă: ${item.notes}`,
    ].filter(Boolean).join("\n").replace(/\r\n?/g, "\n");
    if (message !== photoSession.defaultMessage && photoText.value === photoSession.defaultMessage + suffix) {
      photoText.value = message + suffix;
    }
    photoSession.defaultMessage = message;
  }

  /* Bifa adaugă sau scoate cererea de preț din textul deja editat. */
  photoPrice.addEventListener("change", () => {
    if (photoPrice.checked) {
      photoText.value += priceSuffix;
    } else {
      const start = photoText.value.lastIndexOf(priceSuffix);
      if (start !== -1) photoText.setRangeText("", start, start + priceSuffix.length, "preserve");
    }
  });

  /* Selecția aparține dialogului, iar câmpurile native se pot refolosi pentru fiecare adăugare. */
  function updatePhotoSelection() {
    const count = photoSession.photos.length;
    byId("photo-count").textContent = count ? `Fotografii selectate: ${count}` : "Alege cel puțin o fotografie.";
    photoPreviews.hidden = !count;
    photoShare.disabled = photoSources.hidden || !count || photoSession.sharing;
  }

  /* Miniaturile folosesc centrul fotografiei și o suprafață de 112 px. */
  function drawPhotoThumbnail(canvas, source, width, height) {
    const crop = Math.min(width, height);
    canvas.width = canvas.height = 112;
    canvas.getContext("2d").drawImage(
      source, (width - crop) / 2, (height - crop) / 2, crop, crop,
      0, 0, canvas.width, canvas.height,
    );
    canvas.hidden = false;
  }

  /* Fișierele din galerie și din camera nativă se decodează pe rând. */
  async function drawPhotoPreviews() {
    if (drawingPhotoPreviews) return;
    drawingPhotoPreviews = true;
    try {
      while (photoDialog.open) {
        const photo = photoSession.photos.find((item) => item.pendingPreview);
        if (!photo) break;
        photo.pendingPreview = false;
        let bitmap;
        try {
          bitmap = await createImageBitmap(photo.file);
          if (!photoDialog.open || !photo.tile.isConnected) continue;
          drawPhotoThumbnail(photo.canvas, bitmap, bitmap.width, bitmap.height);
        } catch {
          // Fișierul rămâne disponibil pentru partajare dacă browserul nu poate afișa miniatura.
        } finally {
          bitmap?.close();
        }
      }
    } finally {
      drawingPhotoPreviews = false;
    }
  }

  /* Eliminarea eliberează imediat suprafața miniaturii. */
  function discardPhoto(photo) {
    photo.canvas.width = photo.canvas.height = 0;
    photo.tile.remove();
  }

  function resetPhotoForm() {
    if (photoSession) {
      photoSession.photos.forEach(discardPhoto);
      photoSession.photos.length = 0;
    }
    photoForm.reset();
  }

  function addPhotos(photos) {
    const session = photoSession;
    if (!photoDialog.open || !session || session.sharing || !photos.length) return;

    for (const { file, canvas: thumbnail } of photos) {
      const tile = document.createElement("li");
      tile.className = "sd-photo-preview";
      tile.title = file.name;
      tile.innerHTML = `
        <span aria-hidden="true">Foto</span>
        <canvas width="0" height="0" aria-hidden="true" hidden></canvas>
        <button class="sd-photo-remove" type="button"><span aria-hidden="true">×</span></button>`;
      const remove = tile.querySelector("button");
      remove.setAttribute("aria-label", `Elimină fotografia ${file.name}`);
      const placeholder = tile.querySelector("canvas");
      if (thumbnail) placeholder.replaceWith(thumbnail);
      const photo = { file, tile, canvas: thumbnail ?? placeholder, pendingPreview: !thumbnail };
      remove.addEventListener("click", () => {
        if (session.sharing) return;
        const index = session.photos.indexOf(photo);
        session.photos.splice(index, 1);
        discardPhoto(photo);
        updatePhotoSelection();
        const neighbor = session.photos[index] ?? session.photos[index - 1];
        (neighbor?.tile.querySelector("button") ?? byId("pick-camera")).focus();
      });
      session.photos.push(photo);
      photoPreviews.append(tile);
    }
    updatePhotoSelection();
    void drawPhotoPreviews();
  }

  /* Un PNG de 1 px verifică suportul pentru fișiere înainte de deschiderea selectorului. */
  function supportsPhotoShare() {
    if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
    try {
      const png = atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==");
      const sample = new File([Uint8Array.from(png, (byte) => byte.charCodeAt(0))], "photo.png", { type: "image/png" });
      return navigator.canShare({ files: [sample] });
    } catch {
      return false;
    }
  }

  function openPhotoDialog(request, partId) {
    resetPhotoForm();
    photoSession = { requestId: request.id, partId, sharing: false, photos: [], defaultMessage: "" };
    photoSources.hidden = !supportsPhotoShare();
    photoShare.hidden = photoSources.hidden;
    openPhotoCamera.hidden = typeof navigator.mediaDevices?.getUserMedia !== "function";
    photoFeedback.textContent = photoSources.hidden
      ? `Browserul nu poate partaja fotografii. ${manualPhotoShare}`
      : "Alege WhatsApp din meniul de partajare al dispozitivului.";
    updatePhotoSelection();
    photoDialog.showModal();
    syncShareDialogs(request);
  }

  for (const [buttonId, input] of [["pick-camera", photoCamera], ["pick-gallery", photoGallery]]) {
    byId(buttonId).addEventListener("click", () => input.click());
    input.addEventListener("change", () => {
      const photos = Array.from(input.files, (file) => ({ file }));
      input.value = "";
      addPhotos(photos);
    });
  }
  byId("close-photos").addEventListener("click", () => photoDialog.close());
  photoDialog.addEventListener("close", () => {
    if (photoDialog.open) return;
    closeLiveCamera();
    const previous = photoSession;
    resetPhotoForm();
    photoSession = undefined;
    photoFeedback.textContent = "";
    if (previous && document.activeElement === document.body && selectedId === previous.requestId) {
      detail.querySelector(`[data-share-part="${previous.partId}"]`)?.focus({ preventScroll: true });
    }
  });

  /* Fluxul video se desprinde de previzualizare și toate track-urile sunt oprite. */
  function stopCameraStream() {
    const stream = cameraVideo.srcObject;
    cameraVideo.srcObject = null;
    stream?.getTracks().forEach((track) => track.stop());
    cameraVideo.removeAttribute("data-tap-focus");
    cameraFocus.hidden = true;
  }

  function closeLiveCamera() {
    const session = cameraSession;
    if (!session) return;
    cameraSession = undefined;
    clearTimeout(session.focusTimer);
    stopCameraStream();
    session.canvas.width = session.canvas.height = 0;
    session.photos.forEach(discardPhoto);
    session.photos.length = 0;
    if (cameraDialog.open) cameraDialog.close();
  }

  function updateCameraControls() {
    const session = cameraSession;
    const count = session.photos.length;
    shutter.disabled = !session.ready || session.capturing || session.tuning;
    cameraDevice.disabled = session.switching || session.capturing || session.tuning;
    cameraZoomValue.disabled = shutter.disabled;
    confirmCameraPhotos.disabled = !count || session.capturing;
    confirmCameraPhotos.textContent = `Adaugă pozele (${count})`;
    cameraPreviews.hidden = !count;
  }

  /* Alegem automat numai un obiectiv standard-spate identificat explicit de browser. */
  function isStandardRearCamera(device) {
    const label = normalize(device.label);
    return /\b(back|rear|environment|spate|arriere|trasera|ruck)\b/.test(label)
      && !/(ultra[\s-]*wide|ultra[\s-]*grand|ultra[\s-]*larg|telephoto|teleobiectiv|macro|depth|monochrome|fisheye|\b(tele|dual|triple|virtual|logical)\b)/.test(label)
      && /\b(wide|standard|main|principal[a]?|grand[\s-]+angle)\b/.test(label);
  }

  function showCameraDevices(session) {
    cameraDevice.hidden = session.devices.length < 2;
    cameraDevice.replaceChildren(...session.devices.map((device, index) =>
      new Option(device.label || `Camera ${index + 1}`, device.deviceId)));
    if (!session.devices.some((device) => device.deviceId === session.deviceId)) {
      cameraDevice.prepend(new Option("Camera activă", ""));
      cameraDevice.options[0].disabled = true;
    }
    cameraDevice.value = session.deviceId || "";
  }

  /* Preferința locală conține doar ID-ul camerei și rămâne opțională dacă stocarea este blocată. */
  function savedCameraDevice() {
    try { return localStorage.getItem(cameraDeviceKey) || ""; } catch { return ""; }
  }

  /* Preferăm video 4:3 și fluxul nativ, cu o singură cameră activă la schimbarea lentilei. */
  async function connectCamera(session, deviceId, fallbackId) {
    stopCameraStream();
    const media = navigator.mediaDevices;
    const requestZoom = Boolean(deviceId && session.allowZoom);
    const video = {
      width: { ideal: 1920 }, height: { ideal: 1440 }, frameRate: { ideal: 24, max: 30 },
      ...(session.support.resizeMode ? { resizeMode: { ideal: "none" } } : {}),
      ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: "environment" } }),
    };
    let stream;
    try {
      try {
        stream = await media.getUserMedia({ audio: false, video: requestZoom ? { ...video, zoom: true } : video });
      } catch (error) {
        if (cameraSession !== session || !requestZoom || error.constraint === "deviceId" ||
            !["NotAllowedError", "OverconstrainedError"].includes(error.name)) throw error;
        // Camera rămâne disponibilă dacă permisiunea suplimentară de zoom este refuzată.
        stream = await media.getUserMedia({ audio: false, video });
        session.allowZoom = false;
      }
    } catch (error) {
      if (fallbackId === undefined || fallbackId === deviceId || cameraSession !== session) throw error;
      return connectCamera(session, fallbackId);
    }
    if (cameraSession !== session || !cameraDialog.open || !photoDialog.open || document.hidden) {
      stream.getTracks().forEach((track) => track.stop());
      if (cameraSession === session) closeLiveCamera();
      return;
    }
    cameraVideo.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    track.addEventListener("ended", () => {
      if (cameraSession !== session || cameraVideo.srcObject !== stream) return;
      stopCameraStream();
      session.ready = false;
      cameraZoom.hidden = true;
      cameraStatus.textContent = "Camera s-a oprit. Poți schimba obiectivul sau închide camera.";
      updateCameraControls();
    }, { once: true });
    return { track, deviceId };
  }

  /* Păstrăm parametrii fluxului când aplicăm setările opționale de zoom și focalizare. */
  function tuneCamera(track, ...settings) {
    const { advanced, zoom, ...video } = track.getConstraints?.() ?? {};
    return track.applyConstraints({ ...video, advanced: settings });
  }

  async function prepareCameraTrack(session, track) {
    const capabilities = track.getCapabilities?.() ?? {};
    const modes = capabilities.focusMode ?? [];
    session.autoFocus = modes.includes("continuous") ? "continuous" : "";
    session.tapMode = session.support.pointsOfInterest
      ? session.autoFocus || (modes.includes("single-shot") ? "single-shot" : "") : "";

    const zoom = capabilities.zoom;
    const hasZoom = Number.isFinite(zoom?.min) && Number.isFinite(zoom?.max) && zoom.max >= zoom.min;
    const settings = [];
    if (session.autoFocus) settings.push({ focusMode: session.autoFocus });
    if (hasZoom) settings.push({ zoom: Math.min(zoom.max, Math.max(zoom.min, 1)) });
    if (settings.length) {
      try { await tuneCamera(track, ...settings); } catch { /* Fluxul rămâne utilizabil cu setările camerei. */ }
    }
    if (cameraSession !== session || cameraVideo.srcObject?.getVideoTracks()[0] !== track) return;
    const currentZoom = track.getSettings?.().zoom;
    if (hasZoom && zoom.max > zoom.min && Number.isFinite(currentZoom)) {
      cameraZoomValue.min = zoom.min;
      cameraZoomValue.max = zoom.max;
      cameraZoomValue.step = zoom.step > 0 ? zoom.step : "any";
      cameraZoomValue.value = currentZoom;
      cameraZoomLevel.textContent = `${Number(currentZoom.toFixed(2))}×`;
      cameraZoom.hidden = false;
    }
    cameraVideo.toggleAttribute("data-tap-focus", Boolean(session.tapMode));
  }

  async function startCamera(session, deviceId, restoreSaved = !deviceId) {
    const savedDeviceId = restoreSaved ? savedCameraDevice() : "";
    session.switching = true;
    session.ready = false;
    cameraZoom.hidden = true;
    cameraStatus.textContent = deviceId ? "Se schimbă obiectivul…" : "Se pornește camera…";
    updateCameraControls();
    try {
      let connection = await connectCamera(session, deviceId || savedDeviceId, session.deviceId);
      if (!connection) return;
      if (!deviceId) {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          session.devices = devices.filter((device) => device.kind === "videoinput" && device.deviceId);
        } catch { /* Lista de obiective este opțională. */ }
        if (cameraSession !== session) return;
      }
      if (!deviceId && !savedDeviceId) {
        const activeSettings = connection.track.getSettings?.() ?? {};
        const activeId = activeSettings.deviceId;
        const activeDevice = session.devices.find((device) => device.deviceId === activeId);
        const standard = session.devices.find(isStandardRearCamera);
        const preferredId = standard && !isStandardRearCamera(activeDevice ?? connection.track) ? standard.deviceId : activeId;
        // Cerem acces la zoom doar pentru un ID fix, ca să nu influențăm alegerea implicită a lentilei.
        const needsZoomAccess = session.allowZoom && activeDevice && !Number.isFinite(activeSettings.zoom);
        if (preferredId && (preferredId !== activeId || needsZoomAccess)) {
          connection = await connectCamera(session, preferredId, preferredId === activeId ? "" : activeId ?? "");
          if (!connection) return;
        }
      }
      const { track } = connection;
      await prepareCameraTrack(session, track);
      if (cameraSession !== session || cameraVideo.srcObject?.getVideoTracks()[0] !== track) return;
      await cameraVideo.play();
      if (cameraSession !== session || cameraVideo.srcObject?.getVideoTracks()[0] !== track) return;
      session.deviceId = track.getSettings?.().deviceId || connection.deviceId || "";
      session.ready = true;
      if (session.deviceId) {
        try { localStorage.setItem(cameraDeviceKey, session.deviceId); } catch { /* Camera funcționează și fără preferința salvată. */ }
      }
      showCameraDevices(session);
      cameraStatus.textContent = deviceId && session.deviceId !== deviceId ? "Obiectivul selectat nu este disponibil." : "";
    } catch {
      if (cameraSession !== session) return;
      if (savedDeviceId) {
        // Dacă reconectarea eșuează, refacem fluxul automat, inclusiv preferința pentru obiectivul standard.
        await startCamera(session, "", false);
      } else if (session.photos.length) {
        stopCameraStream();
        cameraStatus.textContent = "Camera nu este disponibilă. Poți adăuga pozele deja capturate.";
      } else {
        closeLiveCamera();
        photoFeedback.textContent = "Nu s-a putut porni camera. Folosește „Camera telefonului” sau „Din galerie”.";
      }
    } finally {
      if (cameraSession === session) {
        session.switching = false;
        updateCameraControls();
      }
    }
  }

  openPhotoCamera.addEventListener("click", () => {
    if (!photoDialog.open || photoSession?.sharing || cameraSession) return;
    const support = navigator.mediaDevices.getSupportedConstraints?.() ?? {};
    const session = { photos: [], devices: [], canvas: document.createElement("canvas"), support, allowZoom: support.zoom };
    cameraSession = session;
    cameraDevice.hidden = true;
    cameraDialog.showModal();
    void startCamera(session);
  });
  cameraDevice.addEventListener("change", () => {
    const session = cameraSession;
    if (session && !session.switching && !session.capturing && !session.tuning) {
      void startCamera(session, cameraDevice.value);
    }
  });

  /* Aplicăm zoom hardware o singură dată după deplasarea cursorului. */
  cameraZoomValue.addEventListener("change", async () => {
    const session = cameraSession;
    const track = cameraVideo.srcObject?.getVideoTracks()[0];
    if (!track || !session?.ready || session.tuning || session.capturing) return;
    session.tuning = true;
    updateCameraControls();
    const settings = [{ zoom: cameraZoomValue.valueAsNumber }];
    if (session.autoFocus) settings.push({ focusMode: session.autoFocus });
    try { await tuneCamera(track, ...settings); } catch { /* Afișăm zoomul raportat de cameră. */ }
    if (cameraSession !== session) return;
    const value = track.getSettings?.().zoom;
    if (Number.isFinite(value)) {
      cameraZoomValue.value = value;
      cameraZoomLevel.textContent = `${Number(value.toFixed(2))}×`;
    } else {
      cameraZoom.hidden = true;
    }
    cameraFocus.hidden = true;
    session.tuning = false;
    updateCameraControls();
  });

  /* Decuparea centrală reproduce object-fit: cover în pixelii fluxului video. */
  function cameraFraming() {
    const { videoWidth, videoHeight } = cameraVideo;
    const rect = cameraVideo.getBoundingClientRect();
    if (!videoWidth || !videoHeight || !rect.width || !rect.height) return;
    const scale = Math.max(rect.width / videoWidth, rect.height / videoHeight);
    const width = Math.min(videoWidth, rect.width / scale);
    const height = Math.min(videoHeight, rect.height / scale);
    return { rect, videoWidth, videoHeight, width, height, left: (videoWidth - width) / 2, top: (videoHeight - height) / 2 };
  }

  /* Focalizarea folosește poziția din flux, inclusiv după decuparea previzualizării. */
  cameraVideo.addEventListener("click", async (event) => {
    const session = cameraSession;
    const track = cameraVideo.srcObject?.getVideoTracks()[0];
    if (!track || !session?.ready || !session.tapMode || session.tuning || session.capturing) return;
    const frame = cameraFraming();
    if (!frame) return;
    const { rect, videoWidth, videoHeight, width, height, left, top } = frame;
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const point = { x: (left + x * width / rect.width) / videoWidth, y: (top + y * height / rect.height) / videoHeight };
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return;

    session.tuning = true;
    updateCameraControls();
    const settings = [{ focusMode: session.tapMode }, { pointsOfInterest: [point] }];
    const zoom = track.getSettings?.().zoom;
    if (Number.isFinite(zoom)) settings.unshift({ zoom });
    try {
      await tuneCamera(track, ...settings);
      if (cameraSession !== session || !session.ready) return;
      const applied = track.getSettings?.().pointsOfInterest?.[0];
      if (!applied || Math.abs(applied.x - point.x) > .02 || Math.abs(applied.y - point.y) > .02) {
        throw new Error("Focalizare punctuală indisponibilă");
      }
      cameraFocus.style.left = `${x}px`;
      cameraFocus.style.top = `${y}px`;
      cameraFocus.hidden = false;
      clearTimeout(session.focusTimer);
      session.focusTimer = setTimeout(() => { cameraFocus.hidden = true; }, 900);
    } catch {
      if (cameraSession === session) {
        session.tapMode = "";
        cameraVideo.removeAttribute("data-tap-focus");
        cameraFocus.hidden = true;
      }
    } finally {
      if (cameraSession === session) {
        session.tuning = false;
        updateCameraControls();
      }
    }
  });

  /* Captura JPEG folosește decuparea vizibilă, fără mărire artificială. */
  shutter.addEventListener("click", async () => {
    const session = cameraSession;
    if (!session?.ready || session.capturing || session.tuning || cameraVideo.readyState < 2) return;
    const frame = cameraFraming();
    if (!frame) return;
    const { width, height, left, top } = frame;
    session.capturing = true;
    updateCameraControls();
    const canvas = session.canvas;
    try {
      const scale = Math.min(1, 1920 / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d", { alpha: false }).drawImage(
        cameraVideo, left, top, width, height, 0, 0, canvas.width, canvas.height,
      );
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
      if (cameraSession !== session || !cameraDialog.open) return;
      if (!blob) throw new Error("Captură indisponibilă");

      const number = session.photos.length + 1;
      const tile = document.createElement("li");
      const thumbnail = document.createElement("canvas");
      thumbnail.setAttribute("aria-hidden", "true");
      drawPhotoThumbnail(thumbnail, canvas, canvas.width, canvas.height);
      tile.setAttribute("aria-label", `Fotografia ${number}`);
      tile.append(thumbnail);
      const file = new File([blob], `foto-${Date.now()}-${number}.jpg`, { type: blob.type });
      session.photos.push({ file, canvas: thumbnail, tile });
      cameraPreviews.append(tile);
      cameraPreviews.hidden = false;
      cameraPreviews.scrollLeft = cameraPreviews.scrollWidth;
      if (session.ready) cameraStatus.textContent = "";
    } catch {
      if (cameraSession === session) cameraStatus.textContent = "Poza nu a putut fi capturată. Încearcă din nou.";
    } finally {
      canvas.width = canvas.height = 0;
      session.capturing = false;
      if (cameraSession === session) updateCameraControls();
    }
  });

  /* Confirmarea mută fișierele și miniaturile fără să le decodeze din nou. */
  confirmCameraPhotos.addEventListener("click", () => {
    const session = cameraSession;
    if (!session || session.capturing || !session.photos.length) return;
    const photos = session.photos.splice(0);
    closeLiveCamera();
    cameraPreviews.replaceChildren();
    addPhotos(photos);
  });
  byId("close-photo-camera").addEventListener("click", closeLiveCamera);
  cameraDialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeLiveCamera();
  });
  cameraDialog.addEventListener("close", () => {
    if (!cameraDialog.open) closeLiveCamera();
  });
  window.addEventListener("popstate", closeLiveCamera);
  window.addEventListener("pagehide", closeLiveCamera);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && cameraVideo.srcObject) closeLiveCamera();
  });

  /* Clipboardul folosește API-ul disponibil, cu selecție manuală la refuz. */
  async function copyMessage(field, feedback, isCurrent) {
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(field.value);
        if (isCurrent()) feedback.textContent = "Mesaj copiat.";
        return;
      } catch { /* Încercăm copierea din câmpul selectat. */ }
    }
    if (!isCurrent()) return;
    field.focus();
    field.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch { /* Selecția rămâne disponibilă pentru copiere manuală. */ }
    feedback.textContent = copied ? "Mesaj copiat." : "Mesajul este selectat. Copiază-l și lipește-l în WhatsApp.";
  }

  byId("copy-whatsapp-text").addEventListener("click", () => {
    const session = whatsappSession;
    void copyMessage(whatsappText, whatsappFeedback, () => whatsappDialog.open && whatsappSession === session);
  });
  byId("copy-photo-text").addEventListener("click", () => {
    const session = photoSession;
    void copyMessage(photoText, photoFeedback, () => photoDialog.open && photoSession === session);
  });

  /* Clickul pornește meniul nativ. Rezultatul partajării nu schimbă fluxul solicitării. */
  photoShare.addEventListener("click", async () => {
    const session = photoSession;
    if (!session || session.sharing || !session.photos.length) return;
    const files = session.photos.map((photo) => photo.file);
    const data = { files, text: photoText.value };
    try {
      if (!navigator.canShare({ files }) || !navigator.canShare(data)) {
        photoFeedback.textContent = `Fotografiile selectate nu pot fi partajate din browser. ${manualPhotoShare}`;
        return;
      }
      session.sharing = true;
      updatePhotoSelection();
      photoFeedback.textContent = "";
      await navigator.share(data);
      if (photoDialog.open && photoSession === session) photoDialog.close();
    } catch (error) {
      if (error?.name !== "AbortError" && photoDialog.open && photoSession === session) {
        photoFeedback.textContent = `Nu s-a putut deschide partajarea. ${manualPhotoShare}`;
      }
    } finally {
      session.sharing = false;
      if (photoDialog.open && photoSession === session) updatePhotoSelection();
    }
  });

  search.addEventListener("input", renderList);
  filter.addEventListener("change", renderList);
  /* Comutatoarele și KPI-urile actualizează același registru. */
  activeView.addEventListener("click", () => {
    setRegisterView("active");
    renderList();
  });
  archiveView.addEventListener("click", () => {
    setRegisterView("archive");
    renderList();
  });
  for (const kpi of kpis) {
    kpi.addEventListener("click", () => {
      const status = kpi.dataset.filter;
      const pressed = kpi.getAttribute("aria-pressed") === "true";
      if (status === "closed") {
        setRegisterView(pressed ? "active" : "archive");
      } else {
        setRegisterView("active");
        filter.value = pressed ? "all" : status;
      }
      renderList();
    });
  }

  /* Navigarea într-un singur panou păstrează poziția listei și istoricul browserului. */
  function showMobileDetail() {
    if (!mobileDetailOpen) {
      listScroll = window.scrollY;
      detail.querySelectorAll("details[open]").forEach((section) => { section.open = false; });
    }
    mobileDetailOpen = true;
    document.body.classList.add("sd-mobile-detail-open");
    renderDetail();
    window.scrollTo(0, 0);
    backToRequests.focus({ preventScroll: true });
  }

  function hideMobileDetail() {
    if (!mobileDetailOpen) return;
    const previousId = selectedId;
    mobileDetailOpen = false;
    document.body.classList.remove("sd-mobile-detail-open");
    renderList();
    if (mobile.matches) {
      const returnTarget = list.querySelector(`[data-request="${previousId}"]`) || search;
      returnTarget.focus({ preventScroll: true });
      window.scrollTo(0, listScroll);
    }
  }

  function syncMobileView() {
    const requestId = history.state?.sdRequest;
    if (mobile.matches && requests.some((request) => request.id === requestId)) {
      selectedId = requestId;
      setRegisterView(selectedRequest().status === "closed" ? "archive" : "active");
      showMobileDetail();
      void loadTimeline(requestId);
    } else if (mobileDetailOpen) {
      hideMobileDetail();
    } else {
      renderDetail();
    }
  }

  window.addEventListener("popstate", syncMobileView);
  mobile.addEventListener("change", syncMobileView);
  partShareLayout.addEventListener("change", renderDetail);
  backToRequests.addEventListener("click", () => history.back());

  list.addEventListener("click", (event) => {
    const quickClaim = event.target.closest("[data-claim-request]");
    if (quickClaim) {
      const request = requests.find((item) => item.id === quickClaim.dataset.claimRequest);
      if (request?.status === "unclaimed") void write("claim", request.id, {});

      return;
    }
    const row = event.target.closest("[data-request]");
    if (!row) return;
    selectedId = row.dataset.request;
    if (mobile.matches) {
      history.pushState({ ...history.state, sdRequest: selectedId }, "");
      showMobileDetail();
      void openSelectedRequest(selectedId);
      return;
    }
    list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
    row.setAttribute("aria-pressed", "true");
    renderDetail();
    void openSelectedRequest(selectedId);
  });

  /* Păstrăm focusul pe ciornă la apăsarea statusului aceleiași piese, pentru o salvare comună. */
  detail.addEventListener("pointerdown", (event) => {
    const toggle = event.target.closest("[data-part-status]:enabled");
    const field = document.activeElement;
    if (event.button !== 0 || !toggle || !field?.matches("textarea[data-note-id]:not([readonly])")) return;
    const partId = toggle.closest("[data-part]").dataset.part;
    if (field.dataset.noteId === partId && noteDrafts.has(partId)) event.preventDefault();
  });

  /* Actualizarea cu succes repoziționează focusul sau confirmă mutarea între liste. */
  async function applyWorkflow(action, id, control) {
    const saved = await write(action, id, {}, { control });
    if (!saved || readFailed) return;
    if (action === "check" && selectedId === id) detail.querySelector(".sd-handoff")?.focus();
    if (action === "close") showMessage("Solicitarea a fost finalizată și mutată în arhivă.");
    if (action === "reopen") showMessage("Solicitarea a fost redeschisă și mutată în lista de solicitări active.");
  }

  /* Redeschiderea se trimite numai după confirmarea explicită a utilizatorului. */
  reopenDialog.addEventListener("close", () => {
    const id = reopenRequestId;
    reopenRequestId = undefined;
    if (!canFinalize || id == null || reopenDialog.returnValue !== "reopen") return;
    const control = selectedId === id ? detail.querySelector('[data-action="reopen"]') : null;
    void applyWorkflow("reopen", id, control);
  });

  /* Dialogurile WhatsApp sunt locale. Statusul și observațiile folosesc RPC-urile publicate. */
  detail.addEventListener("click", (event) => {
    const request = selectedRequest();
    if (!request) return;
    const share = event.target.closest("[data-share-request], [data-share-part]");
    if (share && authorized) {
      if (share.hasAttribute("data-share-request")) openWhatsAppDialog(request);
      else openPhotoDialog(request, share.dataset.sharePart);
      return;
    }
    const toggle = event.target.closest("[data-part-status]");
    if (toggle && request.status === "searching") {
      const item = request.parts.find((piece) => piece.id === toggle.closest("[data-part]").dataset.part);
      if (!item) return;
      void savePartStatus(request, item, toggle);
      return;
    }
    const save = event.target.closest("[data-save-note]");
    if (save) {
      void saveNote(request, save.dataset.saveNote);
      return;
    }
    if (event.target.closest("[data-return-to-register]")) {
      if (mobileDetailOpen) history.back();
      else (list.querySelector('[aria-pressed="true"]') ?? search).focus();
      return;
    }
    const control = event.target.closest("[data-action]");
    const action = { claim: "claim", verify: "check", close: "close" }[control?.dataset.action];
    if (action && (action !== "close" || canFinalize)) void applyWorkflow(action, request.id, control);
    if (control?.dataset.action === "reopen" && canFinalize && request.status === "closed" && !reopenDialog.open) {
      reopenRequestId = request.id;
      reopenDialog.returnValue = "";
      byId("reopen-description").textContent = `Solicitarea SD-${request.id} revine în căutare cu același responsabil și cu rezultatele deja salvate.`;
      reopenDialog.showModal();
    }
  });

  /* Ciornele observațiilor supraviețuiesc sincronizării și erorilor de salvare. */
  detail.addEventListener("input", (event) => {
    const field = event.target;
    if (!field.matches("textarea[data-note-id]") || field.readOnly) return;
    const item = selectedRequest()?.parts.find((piece) => piece.id === field.dataset.noteId);
    if (!item) return;
    const dirty = field.value !== item.notes;
    if (dirty || pendingWrites.has(`note:${item.id}`)) noteDrafts.set(item.id, field.value);
    else noteDrafts.delete(item.id);
    detail.querySelector(`[data-save-note="${item.id}"]`).hidden = !noteDrafts.has(item.id);
  });

  detail.addEventListener("change", (event) => {
    const field = event.target;
    if (!restoringFocus && field.matches("textarea[data-note-id]")) void saveNote(selectedRequest(), field.dataset.noteId);
  });

  detail.addEventListener("focusout", (event) => {
    const field = event.target;
    if (!restoringFocus && field.matches("textarea[data-note-id]")) void saveNote(selectedRequest(), field.dataset.noteId);
  });

  async function saveNote(request, partId) {
    if (!request || request.status === "closed" || !noteDrafts.has(partId)) return;
    const value = noteDrafts.get(partId);
    await write("update_part", request.id, { p_piesa_id: partId, p_observatii: value }, {
      key: `note:${partId}`,
      onSuccess() {
        if (noteDrafts.get(partId) === value) noteDrafts.delete(partId);
      },
    });
  }

  /* RPC-ul salvează statusul și observația nesalvată într-un singur rând de istoric. */
  function savePartStatus(request, item, control) {
    const noteKey = `note:${item.id}`;
    const draft = pendingWrites.has(noteKey) ? undefined : noteDrafts.get(item.id);
    const status = control.dataset.partStatus;
    const params = { p_piesa_id: item.id, p_status: item.status === status ? "unchecked" : status };
    if (draft !== undefined) params.p_observatii = draft;
    return write("update_part", request.id, params, {
      key: `part:${item.id}`, companionKey: draft === undefined ? undefined : noteKey, control,
      onSuccess() {
        if (draft !== undefined && noteDrafts.get(item.id) === draft) noteDrafts.delete(item.id);
      },
    });
  }

  /* Citirile sunt paginate și Realtime doar declanșează recitirea sub RLS. */
  async function readPages(buildQuery) {
    const rows = [];
    const size = 200;
    for (let offset = 0; ; offset += size) {
      const { data, error } = await buildQuery().range(offset, offset + size - 1);
      if (error) throw error;
      rows.push(...data);
      if (data.length < size) return rows;
    }
  }

  function profileName(profile) {
    return profile?.porecla || [profile?.prenume, profile?.nume].filter(Boolean).join(" ");
  }

  function requestModel(row, timelines) {
    return {
      id: String(row.id), vehicle: row.vehicul, vin: row.vin, year: row.an_fabricatie,
      engine: row.motorizare, observations: row.observatii, status: row.status,
      colleague: profileName(row.coleg) || (row.responsabil_id ? "Profil indisponibil" : ""),
      createdAt: Date.parse(row.created_at), claimedAt: row.claimed_at, closedAt: row.closed_at ? Date.parse(row.closed_at) : null,
      parts: (row.piese || []).slice().sort((a, b) => a.pozitie - b.pozitie).map((part) => ({
        id: String(part.id), name: part.denumire, status: part.status, notes: part.observatii ?? "",
      })),
      timeline: timelines.get(String(row.id)),
    };
  }

  function showMessage(message = "", retry = false) {
    byId("request-message").textContent = message;
    byId("retry-requests").hidden = !retry;
    byId("request-feedback").hidden = !message;
  }

  async function loadTimeline(id) {
    if (!authorized || !id) return;
    const version = ++historyVersion;
    try {
      const timeline = await readPages(() => supabaseClient.from(historyTable)
        .select(`id,piesa_id,actiune,detalii,created_at,actor:auth_profiles!actor_id(${profileFields})`)
        .eq("solicitare_id", id).order("created_at", { ascending: false }).order("id", { ascending: false }));
      if (!authorized || version !== historyVersion || selectedId !== id) return;
      const request = selectedRequest();
      if (!request) return;
      request.timeline = timeline;
      detail.querySelector(".sd-timeline").innerHTML = timelineMarkup(request);
    } catch {
      if (version === historyVersion && selectedId === id) showMessage("Cronologia nu a putut fi încărcată.", true);
    }
  }

  /* Pe mobil, intrarea din notificare primește un pas de istoric către registru. */
  function resolveRequestLink() {
    const id = pendingRequestLink;
    if (id === null) return;
    pendingRequestLink = null;
    if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n ||
        !requests.some((request) => request.id === id)) {
      requestLinkUnavailable = true;
      showMessage("Solicitarea din link nu este disponibilă.");
      return;
    }
    selectedId = id;
    if (mobile.matches) {
      if (history.state?.sdRequest !== id) {
        const target = new URL(location.href);
        const registerUrl = new URL(target);
        registerUrl.searchParams.delete("request");
        history.replaceState({ ...history.state, sdRequest: null }, "", registerUrl);
        history.pushState({ ...history.state, sdRequest: id }, "", target);
      }
      showMobileDetail();
    }
    return id;
  }

  function refreshRequests() {
    if (!authorized) return Promise.resolve();
    refreshAgain = true;
    if (refreshJob) return refreshJob;
    refreshJob = (async () => {
      while (refreshAgain && authorized) {
        refreshAgain = false;
        try {
          const rows = await readPages(() => supabaseClient.from(requestTable).select(requestFields)
            .order("created_at", { ascending: false }).order("id", { ascending: false }));
          if (!authorized) return;
          const timelines = new Map(requests.map((request) => [request.id, request.timeline]));
          requests.splice(0, requests.length, ...rows.map((row) => requestModel(row, timelines)));
          loaded = true;
          if (readFailed) showMessage();
          readFailed = false;
          const linkedId = resolveRequestLink();
          if (linkedId) setRegisterView(selectedRequest().status === "closed" ? "archive" : "active");
          renderList({ preserveSelection: true });
          if (linkedId) void openSelectedRequest(linkedId);
          else void loadTimeline(selectedId);
        } catch {
          readFailed = true;
          renderList({ preserveSelection: true });
          showMessage("Solicitările nu au putut fi încărcate. Verifică sesiunea și conexiunea.", true);
        }
      }
    })().finally(() => { refreshJob = null; });
    return refreshJob;
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refreshRequests();
    }, 150);
  }

  function subscribeToRequests() {
    channel = supabaseClient.channel("hub-dezmembrari-solicitari");
    for (const table of [requestTable, partsTable, historyTable]) {
      channel.on("postgres_changes", { event: "*", schema: "public", table }, scheduleRefresh);
    }
    channel.subscribe((status) => {
      if (!authorized) return;
      if (status === "SUBSCRIBED") {
        // Recitirea acoperă inclusiv evenimentele ratate cât timp conexiunea era întreruptă.
        if (byId("request-message").dataset.realtime === "offline") {
          delete byId("request-message").dataset.realtime;
          showMessage();
        }
        scheduleRefresh();
      } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
        showMessage("Conexiunea Realtime este întreruptă. Poți reîncărca datele manual.", true);
        byId("request-message").dataset.realtime = "offline";
      }
    });
  }

  function writeError(error, action) {
    if (error?.code === "PT409" && action === "claim") return "Solicitarea a fost deja preluată sau finalizată. Verifică statusul actual.";
    if (error?.code === "42501" || error?.code === "PGRST301") return "Accesul a fost refuzat. Verifică sesiunea și permisiunea pentru solicitări.";
    if (error?.code === "PT409" || error?.code === "22023" || error?.code === "P0002") return error.message;
    return "Acțiunea nu a putut fi salvată. Verifică conexiunea și încearcă din nou.";
  }

  async function write(action, id, params, {
    key = `${action}:${id ?? ""}`, companionKey, onSuccess, control,
  } = {}) {
    if (!authorized || pendingWrites.has(key) || pendingWrites.has(companionKey)) return;
    pendingWrites.add(key);
    if (companionKey) pendingWrites.add(companionKey);
    if (control) control.disabled = true;
    showMessage();
    let failure;
    try {
      const { data, error } = await supabaseClient.rpc(`${requestTable}_${action}`, {
        ...(id == null ? {} : { p_id: id }), ...params,
      });
      if (error) throw error;
      if (authorized) onSuccess?.(Array.isArray(data) ? data[0] : data);
    } catch (error) {
      failure = error;
    } finally {
      pendingWrites.delete(key);
      if (companionKey) pendingWrites.delete(companionKey);
      if (control) control.disabled = false;
    }
    if (!authorized) return;
    if (!failure || failure.code === "PT409") await refreshRequests();
    if (failure) {
      const message = writeError(failure, action);
      if (action === "create") formMessage.textContent = message;
      else showMessage(message);
    }
    return !failure;
  }

  function openSelectedRequest(id) {
    void loadTimeline(id);
    return write("open", id, {});
  }

  /* Crearea trimite doar câmpurile formularului. Identitățile și timpii vin din DB. */
  const partsInput = form.elements.namedItem("parts");
  newRequest.addEventListener("click", () => {
    formMessage.textContent = "";
    dialog.showModal();
  });
  const cancel = byId("cancel-request");
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => {
    if (pendingWrites.has("create:")) event.preventDefault();
  });
  partsInput.addEventListener("input", () => partsInput.setCustomValidity(""));

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pendingWrites.has("create:")) return;
    const values = new FormData(form);
    const names = values.get("parts").split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
    if (!names.length) {
      partsInput.setCustomValidity("Introdu cel puțin o piesă.");
      partsInput.reportValidity();
      return;
    }
    const submit = form.querySelector('[type="submit"]');
    const inputs = form.querySelectorAll("input, textarea");
    for (const input of inputs) input.readOnly = true;
    cancel.disabled = true;
    formMessage.textContent = "Se salvează solicitarea…";
    try {
      await write("create", null, {
        p_vehicul: values.get("vehicle").trim(),
        p_piese: names,
        p_vin: values.get("vin").trim().toUpperCase() || null,
        p_an_fabricatie: values.get("year") ? Number(values.get("year")) : null,
        p_motorizare: values.get("engine").trim() || null,
        p_observatii: values.get("observations").trim() || null,
      }, { control: submit, onSuccess(row) {
        selectedId = String(row.id);
        setRegisterView("active");
        search.value = "";
        filter.value = "all";
        form.reset();
        dialog.close();
        list.scrollTop = 0;
      } });
    } finally {
      for (const input of inputs) input.readOnly = false;
      cancel.disabled = false;
    }
  });

  function stopAccess(message) {
    authorized = false;
    canFinalize = false;
    loaded = false;
    readFailed = true;
    requests.length = 0;
    noteDrafts.clear();
    newRequest.disabled = true;
    pushBell.disabled = true;
    pushBell.removeAttribute("data-enabled");
    pushManager?.disconnect();
    pushManager = undefined;
    if (pushDialog.open) pushDialog.close();
    if (reopenDialog.open) reopenDialog.close();
    if (channel) {
      void supabaseClient.removeChannel(channel);
      channel = null;
    }
    if (dialog.open) {
      form.reset();
      dialog.close();
    }
    mobileDetailOpen = false;
    document.body.classList.remove("sd-mobile-detail-open");
    renderList();
    showMessage(message);
  }

  /* Verificarea din profil controlează UI-ul. RLS și RPC-urile autorizează fiecare operație. */
  async function start() {
    showMessage("Se verifică sesiunea HUB…");
    const { data: { user }, error } = await supabaseClient.auth.getUser();
    if (!user && (!error || error.name === "AuthSessionMissingError" || error.status === 401)) {
      const returnTo = window.location.pathname + window.location.search;
      window.location.replace(`../admin/login.html?returnTo=${encodeURIComponent(returnTo)}`);
      return;
    }
    if (error) throw error;
    const { data: profile, error: profileError } = await supabaseClient.from("auth_profiles")
      .select("rol_id,permissions").eq("id", user.id).maybeSingle();
    if (profileError) throw profileError;
    const role = Number(profile?.rol_id);
    if (!profile || (role !== 1 && profile.permissions?.dezmembrari_solicitari !== true)) {
      stopAccess("Contul HUB nu are acces la Solicitări Dezmembrări.");
      return;
    }
    authorized = true;
    // Aceeași combinație de rol și acces la modul este verificată de RPC.
    canFinalize = role === 1 || role === 3;
    newRequest.disabled = false;
    pushBell.disabled = false;
    if (window.HubPush?.supported()) {
      pushManager = window.HubPush.create(supabaseClient, user.id);
      void changePush("status");
    }
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id !== user.id) stopAccess("Sesiunea HUB s-a schimbat. Reîncarcă pagina.");
    });
    showMessage("Se încarcă solicitările…");
    await refreshRequests();
    if (!authorized) return;
    if (loaded && !requestLinkUnavailable) showMessage();
    if (history.state?.sdRequest && !mobileDetailOpen) syncMobileView();
    subscribeToRequests();
  }

  byId("retry-requests").addEventListener("click", () => {
    if (authorized) void refreshRequests();
    else window.location.reload();
  });
  setInterval(() => {
    if (!document.hidden && !mobileDetailOpen) updateTimers();
  }, 1000);

  start().catch(() => {
    stopAccess("Accesul HUB nu a putut fi verificat.");
    showMessage("Accesul HUB nu a putut fi verificat. Verifică conexiunea.", true);
  });
})();
