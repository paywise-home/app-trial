'use strict';
importScripts('config.js');
// Change the number whenever a file below changes.
var CACHE = 'stagea-17';
var FILES = ['./', 'index.html', 'app.css', 'app.js', 'shim.js', 'notifications.js', 'config.js', 'frame.html', 'manifest.webmanifest', 'badge.png'];

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    return cache.addAll(FILES.map(function (file) { return new Request(file, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) { return n.indexOf('stagea-') === 0 && n !== CACHE; })
      .map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

// The saved copy first, so the app opens at once. Only this app's own files:
// nothing from the door is ever stored.
self.addEventListener('fetch', function (event) {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return cache.match(event.request, { ignoreSearch: true }).then(function (hit) { return hit || fetch(event.request); });
  }));
});

// Reports that the message arrived while showing it, then that it was shown.
self.addEventListener('push', function (event) {
  var message = {};
  try { message = event.data.json(); } catch (e) { /* show the plain wording */ }
  var report = function (action) {
    if (!message.id) return;
    return fetch(self.DOOR_URL, { method: 'POST', body: JSON.stringify({ action: action, id: message.id }) }).catch(function () {});
  };
  // Not waited for before showing: a slow door must never hold a message back.
  var arrived = report('arrived');
  var shown = self.registration.showNotification(message.title || 'Home app trial', {
    body: message.body || 'Open the app to see what changed.',
    icon: '../icon-192.png',
    // The small mark in Android's status bar: white on clear.
    badge: 'badge.png',
    // A repeat of the same message replaces it without another buzz.
    tag: message.id || '',
    data: { id: message.id, view: message.view }
  }).then(function () { return report('shown'); });
  event.waitUntil(Promise.all([arrived, shown]));
});

// Tapping opens the page the message is about. app.js checks the name again.
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var about = event.notification.data || {};
  var view = /^[a-z]+$/.test(String(about.view)) ? about.view : 'home';
  var opened = self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (open) {
    var mine = open.filter(function (c) { return c.url.indexOf(self.registration.scope) === 0; })[0];
    if (!mine) return self.clients.openWindow('./#' + view);
    mine.postMessage({ type: 'open', view: view });
    return mine.focus();
  });
  var told = about.id ? fetch(self.DOOR_URL, { method: 'POST', body: JSON.stringify({ action: 'tapped', id: about.id }) }).catch(function () {}) : null;
  event.waitUntil(Promise.all([opened, told]));
});
