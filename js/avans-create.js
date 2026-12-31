/* Creare atomică a avansului cu plata inițială (H-04), comună pentru Avansuri și Clienți & Notificări. */
(() => {
  "use strict";

  // cererile încă neconfirmate supraviețuiesc reîncărcării paginii
  const STORAGE_KEY = "hub_avans_cereri_neconfirmate_v1";
  const MAX_PENDING = 20;
  let memory = [];

  function readPending() {
    try {
      const rows = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (Array.isArray(rows)) return rows;
    } catch { /* rămâne copia din memoria paginii */ }
    return memory;
  }

  function writePending(rows) {
    memory = rows.slice(-MAX_PENDING);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
    } catch { /* fără localStorage, cererea este păstrată doar cât pagina este deschisă */ }
  }

  // în browser rămâne numai amprenta datelor, nu numărul auto, observațiile sau suma
  async function fingerprint(text) {
    if (!crypto.subtle) return null;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function forget(requestId) {
    writePending(readPending().filter((row) => row.requestId !== requestId));
  }

  // identificator UUID v4; fallback pentru pagini servite fără context securizat
  function newRequestId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  /*
   * form: obiect gol creat la fiecare deschidere a formularului; păstrează ID-ul până la confirmare.
   * values: datele introduse de operator. Același ID este refolosit pentru aceleași date.
   */
  async function submit(client, form, values) {
    let userId = "";
    try {
      userId = (await client.auth.getSession())?.data?.session?.user?.id || "";
    } catch { /* autorizarea este verificată oricum de bază */ }
    // fără crypto.subtle (context nesecurizat) cererea este păstrată doar de formularul deschis
    const key = await fingerprint(JSON.stringify([userId, values.dataCrearii, values.modelMasina,
      values.nrInmatriculare, values.observatii, values.suma, values.metodaPlata]));

    const pending = readPending();
    const match = key ? pending.find((row) => row.key === key) : undefined;
    const fresh = !form.requestId && !match;
    const requestId = form.requestId || match?.requestId || newRequestId();
    form.requestId = requestId;
    // cererea se memorează înainte de trimitere
    if (key && !pending.some((row) => row.requestId === requestId && row.key === key)) {
      writePending([...pending, { requestId, key }]);
    }

    let response;
    try {
      // fișa și plata inițială se scriu în aceeași tranzacție
      response = await client.rpc("create_avans_with_payment", {
        p_request_id: requestId,
        p_data_crearii: values.dataCrearii,
        p_model_masina: values.modelMasina,
        p_nr_inmatriculare: values.nrInmatriculare,
        p_observatii: values.observatii,
        p_vehicle_id: values.vehicleId,
        p_suma: values.suma,
        p_metoda_plata: values.metodaPlata,
        p_data_platii: new Date().toISOString(),
        // pagina de origine; o reîncercare păstrează sursa primei salvări
        p_sursa_creare: values.sursa,
      });
    } catch (error) {
      response = { data: null, error };
    }
    const { data, error } = response;

    if (!error && data?.avans_id) {
      // prima confirmare decide dacă apelantul mai scrie evenimentul de audit
      const firstConfirmation = !key || readPending().some((row) => row.requestId === requestId);
      forget(requestId);
      form.requestId = null;
      return { avansId: data.avans_id, replayed: data.replayed === true, firstConfirmation };
    }

    if (error?.code === "PT409") {
      forget(requestId);
      form.requestId = null;
      throw Object.assign(new Error(error.message), { conflict: true });
    }

    // refuz sigur al bazei sau al Data API: nimic nu a fost salvat
    if (/^(22|23|42|PT4|PGRST[1-9])/.test(error?.code || "")) {
      if (fresh) forget(requestId);
      throw error;
    }

    throw Object.assign(
      new Error("Nu s-a primit confirmarea salvării. Apăsați din nou „Salvează”, fără a modifica datele: avansul nu va fi dublat."),
      { uncertain: true, cause: error },
    );
  }

  window.HubAvansCreate = { submit };
})();
