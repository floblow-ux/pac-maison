// Affiche les rappels de Jarvis quand la page est fermée. Le texte arrive chiffré pour ce téléphone.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let t = 'Tu as un rappel.'; try { t = e.data.json().t || t; } catch (x) { }
  e.waitUntil(self.registration.showNotification('Jarvis', { body: t, icon: 'icone-192.png', badge: 'icone-192.png', lang: 'fr', vibrate: [200, 100, 200, 100, 400], requireInteraction: true, tag: 'jarvis-' + Date.now() }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { const c = l.find(x => x.url.startsWith(self.registration.scope)); return c ? c.focus() : self.clients.openWindow('./'); }));
});
