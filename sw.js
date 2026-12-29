'use strict';
// Change the number whenever a file below changes.
var CACHE = 'trial-app-5';
var FILES = ['./', 'index.html', 'app.css', 'app.js', 'link.js', 'pay.js', 'notify.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(FILES.map(function (file) { return new Request(file, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (names) {
    // Only this app's old caches: the address is shared with other pages.
    return Promise.all(names.filter(function (n) { return n.indexOf('trial-app-') === 0 && n !== CACHE; })
      .map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

// The saved copy first, so the app opens at once. Only this app's own files.
self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(event.request, { ignoreSearch: true }).then(function (hit) { return hit || fetch(event.request); });
  }));
});

// Always show something as soon as a push arrives: Safari takes the permission
// away from an app that receives one and shows nothing.
self.addEventListener('push', function (event) {
  var message = {};
  try { message = event.data.json(); } catch (e) { /* show the plain wording */ }
  event.waitUntil(self.registration.showNotification(message.title || 'Trial app', {
    body: message.body || 'Open the app to see what changed.',
    icon: 'icon-192.png'
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (open) {
    var mine = open.filter(function (c) { return c.url.indexOf(self.registration.scope) === 0; })[0];
    return mine ? mine.focus() : self.clients.openWindow('./');
  }));
});
