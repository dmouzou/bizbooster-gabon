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
      const data = payload?.data || {};
      const title = data.title || payload?.notification?.title || 'BIZBOOSTER Gabon';
      const body = data.body || payload?.notification?.body || 'Vous avez une nouvelle notification.';
      const tag =
        data.tag ||
        (data.subscriptionId ? `alert_${data.subscriptionId}` : data.type || 'bizbooster');

      return self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        tag,
        renotify: true,
        data,
      });
    });
  }
} catch (err) {
  // Ignore SW init errors when push config is not yet set
}

function resolveNotificationTargetUrl(rawData) {
  const data = rawData?.FCM_MSG?.data || rawData || {};
  if (typeof data.url === 'string' && data.url.startsWith('/')) {
    return data.url;
  }
  if (data.adId) {
    return `/?ad=${encodeURIComponent(data.adId)}`;
  }
  if (data.companyId && data.type === 'EMPLOYER_VERIFIED') {
    return `/entreprise/${encodeURIComponent(data.companyId)}`;
  }
  if (
    data.targetType === 'SUBSCRIPTION' ||
    (typeof data.type === 'string' && data.type.startsWith('SUBSCRIPTION_')) ||
    data.type === 'QUOTA_EXHAUSTED'
  ) {
    return '/?tab=subscriptions';
  }
  return '/?tab=notifications';
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = resolveNotificationTargetUrl(event.notification?.data);
  const shouldNavigate = targetUrl !== '/';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          return client.focus().then((focused) => {
            if (shouldNavigate && focused && 'navigate' in focused) {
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
