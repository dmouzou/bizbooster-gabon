/* eslint-disable no-undef */
// Service Worker dédié à Firebase Cloud Messaging (Web Push en arrière-plan).
// La configuration Firebase publique est transmise dynamiquement via les paramètres d'URL à l'enregistrement.
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.19.0/firebase-messaging-compat.js');

try {
  const params = new URL(self.location.href).searchParams;
  const apiKey = params.get('apiKey');
  const projectId = params.get('projectId');
  const messagingSenderId = params.get('messagingSenderId');
  const appId = params.get('appId');

  if (apiKey && projectId && messagingSenderId && appId) {
    firebase.initializeApp({
      apiKey,
      projectId,
      messagingSenderId,
      appId,
    });

    const messaging = firebase.messaging();
    messaging.onBackgroundMessage((payload) => {
      const title = payload?.notification?.title || 'BIZBOOSTER Gabon';
      const body = payload?.notification?.body || 'Vous avez une nouvelle notification.';
      const tag = payload?.data?.subscriptionId
        ? `alert_${payload.data.subscriptionId}`
        : payload?.data?.type || 'bizbooster';

      self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag,
        renotify: true,
        data: payload?.data || {},
      });
    });
  }
} catch (err) {
  // Ignore SW init errors when push config is not yet set
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification?.data || {};
  const targetUrl = data.adId ? `/?ad=${encodeURIComponent(data.adId)}` : '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus().then((focused) => {
            if (data.adId && focused && 'navigate' in focused) {
              return focused.navigate(targetUrl).catch(() => focused);
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
