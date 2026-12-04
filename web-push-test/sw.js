/* Notificarea de test afișată de sistem, inclusiv cu pagina închisă. */
self.addEventListener("push", (event) => {
  event.waitUntil(self.registration.showNotification("HUB Auto", {
    body: "Notificare Web Push de test.",
    icon: "/icons/192x192.png",
    tag: "hub-web-push-test",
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
