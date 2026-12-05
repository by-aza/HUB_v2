(() => {
  "use strict";

  /* Folosim înregistrarea root HUB, fără să preluăm abonamentele workerului de test. */
  const workerPath = "/sw.js";
  let registrationJob;
  const supported = () => window.isSecureContext && "serviceWorker" in navigator &&
    "PushManager" in window && "Notification" in window;

  async function rootRegistration() {
    const scope = new URL("/", location.origin).href;
    const existing = await navigator.serviceWorker.getRegistration(scope);
    const registeredWorker = existing?.active ?? existing?.waiting ?? existing?.installing;
    if (existing?.scope === scope && registeredWorker && registeredWorker.scriptURL !== new URL(workerPath, scope).href) {
      throw new Error("Un alt worker este deja înregistrat pentru HUB.");
    }
    const registration = await navigator.serviceWorker.register(workerPath, { scope: "/", updateViaCache: "none" });
    if (registration.active?.state === "activated") return registration;
    const worker = registration.installing ?? registration.waiting ?? registration.active;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("Workerul HUB nu este încă activ.")), 6000);
      function finish(error) {
        clearTimeout(timer);
        worker?.removeEventListener("statechange", check);
        if (error) reject(error);
        else resolve();
      }
      function check() {
        if (registration.active?.state === "activated") finish();
        else if (worker?.state === "redundant") finish(new Error("Workerul HUB nu a putut fi activat."));
      }
      worker?.addEventListener("statechange", check);
      check();
    });
    return registration;
  }

  function registration() {
    if (!supported()) return Promise.reject(new Error("Notificările nu sunt disponibile în acest browser."));
    registrationJob ??= rootRegistration().catch((error) => {
      registrationJob = undefined;
      throw error;
    });
    return registrationJob;
  }

  function publicKey(encoded) {
    if (!/^[A-Za-z0-9_-]{87}$/.test(encoded)) throw new Error("Cheia publică pentru notificări nu este configurată.");
    const decoded = Uint8Array.from(atob(encoded.replace(/-/g, "+").replace(/_/g, "/") + "="),
      (byte) => byte.charCodeAt(0));
    if (decoded[0] !== 4) throw new Error("Cheia publică pentru notificări este invalidă.");
    return decoded;
  }

  /* Asociază operațiile doar cu sesiunea care a deschis modulul. */
  function create(client, userId) {
    let ownedSubscription;
    let applicationServerKey;
    let active = true;
    async function call(body) {
      const { data: { session }, error: sessionError } = await client.auth.getSession();
      if (!active || sessionError || session?.user.id !== userId) throw new Error("Sesiunea HUB s-a schimbat.");
      const { data, error } = await client.functions.invoke("hub-push-subscriptions", {
        headers: { Authorization: `Bearer ${session.access_token}` }, body,
      });
      if (!active) throw new Error("Sesiunea HUB s-a schimbat.");
      if (error) {
        const response = await error.context?.json?.().catch(() => null);
        const failure = new Error(response?.code === "ACCESS_DENIED" ? "Contul nu mai are acces la notificările modulului."
          : "Preferințele pentru notificări nu sunt disponibile momentan.");
        failure.code = response?.code;
        throw failure;
      }
      return data;
    }

    async function status() {
      const current = await (await registration()).pushManager.getSubscription();
      const state = await call({ action: "status", endpoint: current?.endpoint ?? null });
      applicationServerKey = publicKey(state.vapidPublicKey);
      ownedSubscription = state.enabled ? current : undefined;
      return { enabled: state.enabled, persistent: state.persistent, local: Boolean(current), permission: Notification.permission };
    }

    async function enable(persistent) {
      // Permisiunea este cerută direct din gestul utilizatorului.
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Permisiunea browserului pentru notificări nu a fost acordată.");
      const worker = await registration();
      let current = await worker.pushManager.getSubscription();
      const alreadyOwned = Boolean(current && current.endpoint === ownedSubscription?.endpoint);
      if (!current) {
        // Starea dialogului preia cheia înaintea gestului, pentru a evita un apel de rețea la abonare.
        if (!applicationServerKey) throw new Error("Redeschide preferințele pentru a încărca setările de notificare.");
        current = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
      }
      if (!active) {
        if (!alreadyOwned) await current.unsubscribe();
        throw new Error("Sesiunea HUB s-a schimbat.");
      }
      try {
        const { endpoint, keys } = current.toJSON();
        const saved = await call({ action: "enable", endpoint, keys, persistent });
        ownedSubscription = current;
        return { ...saved, local: true, permission };
      } catch (error) {
        if (!active || error.code === "ENDPOINT_IN_USE") {
          await current.unsubscribe();
          if (active) throw new Error("Abonamentul anterior a fost dezactivat. Activează din nou notificările.");
        }
        throw error;
      }
    }

    async function disable() {
      const worker = await registration();
      const current = await worker.pushManager.getSubscription();
      if (current) {
        await call({ action: "disable", endpoint: current.endpoint });
        ownedSubscription = undefined;
        if (!(await current.unsubscribe()) && (await worker.pushManager.getSubscription())?.endpoint === current.endpoint) {
          throw new Error("Preferința a fost eliminată. Reîncearcă dezactivarea abonamentului din browser.");
        }
      }
      return { enabled: false, persistent: false, local: false, permission: Notification.permission };
    }

    /* O sesiune închisă nu mai poate reutiliza abonamentul pe care l-a activat. */
    function disconnect() {
      active = false;
      const previous = ownedSubscription;
      ownedSubscription = undefined;
      void previous?.unsubscribe().catch(() => {});
    }

    return { status, enable, disable, disconnect };
  }

  window.HubPush = { supported, create };
})();
