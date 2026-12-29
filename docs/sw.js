// Shows Heave's reminders, even when the site is closed. It doesn't store or change any pages.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* show a plain one */ }
  e.waitUntil(self.registration.showNotification(m.title || "Heave", { body: m.body || "Something needs you.", tag: m.tag, icon: "icon-192.png", badge: "badge-96.png", data: { link: m.link || "home" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL("./#" + encodeURI(e.notification.data?.link || "home"), self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (open) => {
    const page = open.find((c) => c.focused) || open[0];
    if (!page) return self.clients.openWindow(url);
    await page.focus();
    page.postMessage({ go: url.split("#")[1] });
  }));
});
