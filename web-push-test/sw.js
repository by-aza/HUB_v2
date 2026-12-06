/* Versiunea se schimbă la fiecare actualizare a workerului de test. */
const WORKER_VERSION = "2";

/* Activează actualizarea pe aceeași înregistrare și preia paginile din scope. */
self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/* Răspunde paginii direct din instanța interogată. */
self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
  } else if (event.data?.type === "GET_WORKER_VERSION") {
    event.ports[0]?.postMessage({ version: WORKER_VERSION });
  }
});

/* Notificarea de test afișată de sistem, inclusiv cu pagina închisă. */
self.addEventListener("push", (event) => {
  const receivedAt = new Date().toISOString();
  let sentAt = null;
  try {
    const value = event.data?.json()?.sentAt;
    if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
      sentAt = new Date(value).toISOString();
    }
  } catch {
    // Payloadurile vechi rămân afișabile fără marcajul serverului.
  }
  event.waitUntil(self.registration.showNotification("HUB Auto", {
    body: `Test Web Push · Worker v${WORKER_VERSION} · UTC\nPrimit: ${receivedAt}\nTrimis: ${sentAt ?? "indisponibil"}`,
    icon: "/icons/192x192.png",
    tag: "hub-web-push-test",
    renotify: true,
    data: { workerVersion: WORKER_VERSION, sentAt, receivedAt },
  }));
});

/* Destinație fixă, în scope-ul workerului, fără URL primit prin push. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = new URL("index.html", self.registration.scope).href;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const page = windows.find((client) => client.url === target);
    if (page) {
      await page.focus();
    } else {
      await self.clients.openWindow(target);
    }
  })());
});
