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
    body: `Test Web Push · UTC\nTrimis: ${sentAt ?? "indisponibil"}\nPrimit: ${receivedAt}`,
    icon: "/icons/192x192.png",
    tag: "hub-web-push-test",
    renotify: true,
    data: { sentAt, receivedAt },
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
