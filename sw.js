// Shows the alerts the server sends while the page is closed (src/push/run.js). It does nothing else:
// it keeps no copy of the site and does not touch its requests.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data.json(); } catch { /* a push without readable text still has to show something */ }
  event.waitUntil(self.registration.showNotification(String(message.title || 'New reports'), {
    body: String(message.body || 'Open Live Map to see them.'), tag: String(message.tag || 'live-map'), icon: '/icon-192.png', badge: '/icon-192.png', data: { url: String(message.url || '/') },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  // Only pages of this site.
  let page = '/';
  try {
    const url = new URL(event.notification.data?.url || '/', self.location.origin);
    if (url.origin === self.location.origin) page = url.href;
  } catch { /* not an address: open the first page */ }
  event.waitUntil(self.clients.openWindow(page));
});
