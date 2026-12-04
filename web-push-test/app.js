(() => {
  const scope = "/web-push-test/";
  const workerPath = scope + "sw.js";
  const table = "web_push_test_subscriptions";
  const login = "/modules/admin/login.html?returnTo=" + encodeURIComponent(scope + "index.html");
  const vapidPublic = document.querySelector('meta[name="web-push-vapid-public-key"]').content.trim();
  const permissionLabel = document.getElementById("permission");
  const subscriptionLabel = document.getElementById("subscription");
  const result = document.getElementById("result");
  const enable = document.getElementById("enable");
  const disable = document.getElementById("disable");
  const send = document.getElementById("send");
  const workerVersion = document.getElementById("worker-version");
  const checkWorkerUpdate = document.getElementById("check-worker-update");
  const permissions = { granted: "Acordată", denied: "Blocată", default: "Nesolicitată" };
  const defaultCooldownSeconds = 30;

  let registration;
  let userId;
  let subscription;
  let registered = false;
  let pendingEndpoint;
  let working = false;
  let sessionChanged = false;
  let cooldownUntil = 0;
  let cooldownTimer;

  /* Cheia publică P-256 se citește din pagină și se transmite browserului în format binar. */
  const applicationServerKey = /^[A-Za-z0-9_-]{87}$/.test(vapidPublic)
    ? Uint8Array.from(atob(vapidPublic.replace(/-/g, "+").replace(/_/g, "/") + "="),
      (character) => character.charCodeAt(0))
    : null;
  const configured = applicationServerKey?.[0] === 4;

  /* Cronometrul butonului se recalculează și după revenirea din fundal. */
  function renderSend() {
    const remaining = Math.max(0, Math.ceil((cooldownUntil - Date.now()) / 1000));
    send.disabled = working || sessionChanged || !registration || !userId || remaining > 0;
    send.textContent = remaining ? `Trimite testul (${remaining} s)` : "Trimite testul";
    if (!remaining) clearInterval(cooldownTimer);
  }

  function startCooldown(retryAfter) {
    const seconds = Number(retryAfter);
    const duration = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : defaultCooldownSeconds;
    cooldownUntil = Date.now() + duration * 1000;
    clearInterval(cooldownTimer);
    cooldownTimer = setInterval(renderSend, 250);
    renderSend();
  }

  function render() {
    permissionLabel.textContent = permissions[Notification.permission];
    const pending = subscription && subscription.endpoint === pendingEndpoint;
    subscriptionLabel.textContent = registered
      ? "Înregistrat pentru contul curent"
      : subscription ? (pending ? "Înregistrare incompletă" : "Abonament local neasociat contului")
        : "Neînregistrat pe acest dispozitiv";
    const locked = working || sessionChanged || !registration || !userId;
    enable.disabled = locked || !configured || Notification.permission === "denied" ||
      registered || Boolean(subscription && !pending);
    disable.disabled = locked || !subscription;
    renderSend();
  }

  /* Sesiunea acțiunii rămâne legată de contul verificat la deschiderea paginii. */
  function assertSession(session) {
    if (sessionChanged || session?.user.id !== userId) {
      throw new Error("Sesiunea s-a schimbat. Reîncarcă pagina înainte de a continua.");
    }
  }

  async function refreshStatus() {
    subscription = await registration.pushManager.getSubscription();
    registered = false;
    if (subscription) {
      const { data, error } = await supabaseClient.from(table).select("endpoint")
        .eq("user_id", userId).eq("endpoint", subscription.endpoint).maybeSingle();
      if (error) throw new Error("Starea abonamentului nu poate fi citită. Verifică migrarea și sesiunea.");
      registered = Boolean(data);
      if (registered) pendingEndpoint = undefined;
    }
  }

  /* Acțiunile UI se execută pe rând și afișează rezultate fără endpointuri sau chei. */
  async function perform(action, { refreshSubscription = true } = {}) {
    if (working || sessionChanged) return;
    working = true;
    render();
    let message;
    try {
      message = await action();
    } catch (error) {
      message = error instanceof Error ? error.message : "Operația a eșuat.";
    }
    try {
      if (refreshSubscription) await refreshStatus();
    } catch {
      message += " Starea abonamentului nu a putut fi confirmată.";
    } finally {
      working = false;
      result.textContent = sessionChanged ? "Sesiunea s-a schimbat. Reîncarcă pagina." : message;
      render();
    }
  }

  enable.addEventListener("click", () => perform(async () => {
    // Cererea de permisiune pornește direct din gestul utilizatorului.
    const permission = Notification.permission === "granted"
      ? "granted" : await Notification.requestPermission();
    if (permission !== "granted") return "Permisiunea pentru notificări nu a fost acordată.";

    if (sessionChanged) throw new Error("Sesiunea s-a schimbat. Reîncarcă pagina.");
    subscription = await registration.pushManager.getSubscription();
    if (subscription && subscription.endpoint !== pendingEndpoint) {
      return "Dezactivează mai întâi abonamentul local, apoi activează-l pentru contul curent.";
    }
    if (!subscription) {
      try {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      } catch {
        throw new Error("Browserul nu a putut crea abonamentul. Verifică cheia VAPID și setările browserului.");
      }
      pendingEndpoint = subscription.endpoint;
    }
    const { data: { session } } = await supabaseClient.auth.getSession();
    assertSession(session);
    const { endpoint, keys } = subscription.toJSON();
    if (!keys?.p256dh || !keys?.auth) throw new Error("Browserul nu a returnat cheile abonamentului.");
    const { error } = await supabaseClient.from(table).insert({
      user_id: userId, endpoint, p256dh: keys.p256dh, auth: keys.auth,
    });
    if (error) {
      await refreshStatus();
      if (!registered) throw new Error("Abonamentul nu a putut fi salvat. Poți reîncerca sau dezactiva abonamentul local.");
    }
    return "Notificările sunt active pe acest dispozitiv.";
  }));

  disable.addEventListener("click", () => perform(async () => {
    const { data: { session } } = await supabaseClient.auth.getSession();
    assertSession(session);
    const current = await registration.pushManager.getSubscription();
    if (!current) return "Dispozitivul nu are un abonament local.";

    // Întâi ștergem rândul propriu, astfel încât revocarea locală să poată fi reîncercată.
    const { error } = await supabaseClient.from(table).delete()
      .eq("user_id", userId).eq("endpoint", current.endpoint);
    if (error) throw new Error("Abonamentul din cont nu a putut fi șters. Reîncearcă.");
    assertSession(session);
    try {
      const unsubscribed = await current.unsubscribe();
      if (!unsubscribed && (await registration.pushManager.getSubscription())?.endpoint === current.endpoint) {
        throw new Error();
      }
    } catch {
      throw new Error("Abonamentul a fost eliminat din cont. Reîncearcă dezactivarea în browser.");
    }
    pendingEndpoint = undefined;
    return "Notificările au fost dezactivate pe acest dispozitiv.";
  }));

  function summarize({ accepted, expired, failed }) {
    if (accepted + expired + failed === 0) return "Contul nu are dispozitive înregistrate.";
    return `Acceptate de serviciile push: ${accepted}. Expirate și eliminate: ${expired}. Eșuate: ${failed}.`;
  }

  /* Trimiterea se finalizează independent de citirea abonamentului local. */
  send.addEventListener("click", () => {
    if (Date.now() < cooldownUntil) return;
    return perform(sendTest, { refreshSubscription: false });
  });

  async function sendTest() {
    const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
    if (sessionError?.name === "AuthRetryableFetchError") {
      return "Eroare de rețea la verificarea sesiunii HUB. Încearcă din nou.";
    }
    if (sessionError || !session) return "Sesiunea HUB lipsește sau a expirat. Autentifică-te din nou.";
    assertSession(session);
    const { data, error } = await supabaseClient.functions.invoke("web-push-test-send", {
      headers: { Authorization: `Bearer ${session.access_token}` },
      body: {},
    });
    if (!error) {
      startCooldown();
      return summarize(data) + (data.sentAt ? ` Ora serverului (UTC): ${data.sentAt}.` : "");
    }
    const response = error.context;
    if (response?.status === 429) {
      startCooldown(response.headers.get("Retry-After"));
      return "Limita de trimitere a fost atinsă (HTTP 429). Urmărește cronometrul.";
    }
    if (response?.status === 401) return "Sesiunea HUB a fost respinsă (HTTP 401). Autentifică-te din nou.";
    if (error.name === "FunctionsFetchError" || error.name === "FunctionsRelayError") {
      return "Funcția Edge nu a putut fi contactată. Verifică rețeaua și configurația CORS a originii.";
    }
    const details = await response?.json?.().catch(() => null);
    if (details?.code === "SUBSCRIPTIONS_UNAVAILABLE") {
      startCooldown();
      return "Citirea abonamentelor a eșuat. " + summarize(details);
    }
    if (details?.code === "NOT_CONFIGURED" || details?.code === "ORIGIN_DENIED" || response?.status === 403) {
      return "Funcția Edge nu este configurată pentru această origine.";
    }
    return "Funcția Edge nu a putut finaliza trimiterea.";
  }

  /* Cere versiunea instanței active. Un worker vechi poate să nu răspundă. */
  function readWorkerVersion(worker) {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => finish(null), 2000);
      function finish(version) {
        clearTimeout(timer);
        channel.port1.close();
        resolve(version);
      }
      channel.port1.onmessage = ({ data }) => {
        finish(typeof data?.version === "string" && data.version ? data.version : null);
      };
      try {
        worker.postMessage({ type: "GET_WORKER_VERSION" }, [channel.port2]);
      } catch {
        channel.port2.close();
        finish(null);
      }
    });
  }

  /* Urmărește instalarea fără reîncărcarea paginii sau recrearea abonamentului. */
  function monitorWorker(workerRegistration, scriptURL) {
    const observed = new WeakSet();
    const activationRequested = new WeakSet();
    let activeWorker;
    let version = "Se citește…";
    let checking = false;
    let updateFailed = false;

    function syncWorker() {
      const { installing, waiting, active } = workerRegistration;
      for (const worker of [installing, waiting, active]) {
        if (worker && !observed.has(worker)) {
          observed.add(worker);
          worker.addEventListener("statechange", syncWorker);
        }
      }
      if (waiting?.scriptURL === scriptURL && waiting.state === "installed" &&
          !activationRequested.has(waiting)) {
        activationRequested.add(waiting);
        waiting.postMessage({ type: "SKIP_WAITING" });
      }

      const current = active?.scriptURL === scriptURL && active.state === "activated" ? active : null;
      if (current !== activeWorker) {
        activeWorker = current;
        version = "Se citește…";
        if (current) {
          void readWorkerVersion(current).then((reported) => {
            if (workerRegistration.active !== current || current.state !== "activated") return;
            version = reported ? `v${reported}` : "Versiune neraportată";
            syncWorker();
          });
        }
      }

      const status = waiting ? "Actualizare în așteptare" :
        installing || active?.state === "activating" ? "Actualizare în curs" :
        checking ? "Se verifică actualizările…" :
        updateFailed ? "Verificarea actualizărilor a eșuat" : "";
      workerVersion.textContent = [current ? version : "Fără worker activ", status].filter(Boolean).join(" · ");
    }

    async function checkForUpdate() {
      if (checking) return;
      checking = true;
      updateFailed = false;
      checkWorkerUpdate.disabled = true;
      syncWorker();
      try {
        await workerRegistration.update();
      } catch {
        updateFailed = true;
      } finally {
        checking = false;
        checkWorkerUpdate.disabled = false;
        syncWorker();
      }
    }

    workerRegistration.addEventListener("updatefound", syncWorker);
    navigator.serviceWorker.addEventListener("controllerchange", syncWorker);
    checkWorkerUpdate.addEventListener("click", checkForUpdate);
    void checkForUpdate();
  }

  /* Înregistrare dedicată, fără a folosi un worker activ al altei rute. */
  async function start() {
    if (!isSecureContext || !("serviceWorker" in navigator) ||
        !("PushManager" in window) || !("Notification" in window)) {
      permissionLabel.textContent = "Indisponibilă";
      subscriptionLabel.textContent = "Indisponibil";
      workerVersion.textContent = "Indisponibil";
      result.textContent = "Web Push necesită HTTPS și un browser compatibil. Pe iPhone sau iPad, deschide pagina din aplicația adăugată pe ecranul principal.";
      return;
    }

    const { data: { user }, error } = await supabaseClient.auth.getUser();
    if (!user || error) {
      if (error?.name === "AuthSessionMissingError" || error?.status === 401 || (!user && !error)) {
        location.replace(login);
        return;
      }
      throw new Error("Sesiunea HUB nu a putut fi verificată.");
    }
    if (user.is_anonymous) throw new Error("Autentifică-te cu un cont HUB.");
    userId = user.id;
    supabaseClient.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id === userId) return;
      sessionChanged = true;
      result.textContent = "Sesiunea s-a schimbat. Reîncarcă pagina.";
      render();
    });

    const worker = await navigator.serviceWorker.register(workerPath, { scope, updateViaCache: "none" });
    const scriptURL = new URL(workerPath, location.origin).href;
    if (worker.scope !== new URL(scope, location.origin).href) {
      throw new Error("Înregistrarea workerului nu corespunde rutei de test.");
    }
    monitorWorker(worker, scriptURL);
    const activating = worker.installing || worker.waiting || worker.active;
    if (!activating) throw new Error("Workerul de test nu a pornit.");
    if (!worker.active || worker.active.state !== "activated") {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error("Activarea workerului de test a expirat.")), 15000);
        function finish(error) {
          clearTimeout(timer);
          activating.removeEventListener("statechange", check);
          if (error) reject(error);
          else resolve();
        }
        function check() {
          if (activating.state === "activated") finish();
          if (activating.state === "redundant") finish(new Error("Workerul de test nu a putut fi activat."));
        }
        activating.addEventListener("statechange", check);
        check();
      });
    }
    if (worker.active?.scriptURL !== scriptURL) {
      throw new Error("Workerul activ nu corespunde rutei de test.");
    }
    registration = worker;
    await refreshStatus();
    render();
    if (!configured && !sessionChanged) result.textContent = "Cheia publică VAPID trebuie configurată în pagina de test.";
  }

  start().catch((error) => {
    registration = undefined;
    subscriptionLabel.textContent = "Indisponibil";
    result.textContent = typeof supabaseClient === "undefined"
      ? "Clientul Supabase HUB nu s-a încărcat."
      : error.message;
  });
})();
