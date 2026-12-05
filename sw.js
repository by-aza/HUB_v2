/* Workerul HUB procesează numai notificări. Ruta este construită local, dintr-un ID validat. */
const requestsPath = "/modules/stocuri/solicitari_dezmembrari.html";

/* Mesajele rămân generice pe ecranul blocat. */
const eventMessages = new Map([
  ["request-created", "Ai o solicitare nouă la Dezmembrări."],
  ["request-claimed", "Solicitarea ta la Dezmembrări a fost preluată."],
  ["part-observation-changed", "O observație a fost actualizată la o solicitare de care răspunzi."],
  ["part-status-updated", "O piesă a fost actualizată la o solicitare de care răspunzi."],
  ["search-completed", "Căutarea pentru solicitarea ta la Dezmembrări s-a încheiat."],
  ["request-unclaimed-reminder", "O solicitare la Dezmembrări așteaptă să fie preluată."],
]);

function validId(value) {
  return typeof value === "string" && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n;
}

self.addEventListener("push", (event) => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  const body = eventMessages.get(payload?.kind);
  if (!body || !validId(payload.eventId) || !validId(payload.requestId)) return;
  // Fiecare prag are propria etichetă, inclusiv pentru aceeași solicitare.
  const reminder = payload.kind === "request-unclaimed-reminder";
  const minutes = payload.reminderMinutes;
  if (reminder && (!Number.isInteger(minutes) || minutes < 1 || minutes > 2147483647)) return;
  event.waitUntil(self.registration.showNotification("HUB Auto", {
    body,
    icon: "/icons/192x192.png",
    tag: `hub-${payload.kind}-${payload.eventId}${reminder ? `-${minutes}` : ""}`,
    requireInteraction: payload.persistent === true,
    data: { requestId: payload.requestId },
  }));
});

/* Verificăm ce dosar afișează fila, inclusiv când URL-ul nu reflectă selecția din registru. */
function displaysRequest(client, requestId) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timeout = setTimeout(() => finish(false), 350);
    function finish(answer) {
      clearTimeout(timeout);
      channel.port1.close();
      resolve(answer);
    }
    channel.port1.onmessage = (event) => finish(event.data === true);
    try { client.postMessage({ type: "HUB_PUSH_CHECK_REQUEST", requestId }, [channel.port2]); }
    catch { finish(false); }
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const requestId = event.notification.data?.requestId;
  if (!validId(requestId)) return;
  event.waitUntil((async () => {
    const target = new URL(requestsPath, self.location.origin);
    target.searchParams.set("request", requestId);
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const moduleWindows = windows.filter((client) => {
      const url = new URL(client.url);
      return url.origin === target.origin && url.pathname === requestsPath;
    });
    const matches = await Promise.all(moduleWindows.map((client) => displaysRequest(client, requestId)));
    const existing = moduleWindows[matches.indexOf(true)];
    if (existing) {
      try { await existing.focus(); return; } catch { /* Fila se poate închide în timpul verificării. */ }
    }
    await self.clients.openWindow(target.href);
  })());
});
