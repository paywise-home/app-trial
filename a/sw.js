'use strict';
importScripts('config.js');
// Change the number whenever a file below changes.
var CACHE = 'stagea-18';
var FILES = ['./', 'index.html', 'app.css', 'app.js', 'shim.js', 'notifications.js', 'messages.js', 'config.js', 'frame.html', 'manifest.webmanifest', 'badge.png',
  'thursday.png', 'overdue.png', 'topup.png', 'stopped.png', 'test.png'];
// What each kind of message is pictured with. Anything else gets the app's icon.
var KINDS = ['thursday', 'overdue', 'topup', 'stopped', 'test'];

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
    icon: KINDS.indexOf(message.type) >= 0 ? message.type + '.png' : '../icon-192.png',
    // The small mark in Android's status bar: white on clear.
    badge: 'badge.png',
    // A repeat of the same message replaces it without another buzz.
    tag: message.id || '',
    data: { id: message.id, view: message.view }
  }).then(function () { return report('shown'); });
  // An open app counts it at once.
  var told = openPages().then(function (open) { open.forEach(function (c) { c.postMessage({ type: 'push' }); }); });
  event.waitUntil(Promise.all([arrived, shown, told]));
});

function openPages() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (open) {
    return open.filter(function (c) { return c.url.indexOf(self.registration.scope) === 0; });
  });
}

// Tapping opens the page the message is about. app.js checks the name again.
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var about = event.notification.data || {};
  var view = /^[a-z]+$/.test(String(about.view)) ? about.view : 'home';
  var id = /^[a-z0-9-]{20,40}$/.test(String(about.id)) ? about.id : '';
  // The app is told which one, so it counts as read before the door has heard.
  var opened = openPages().then(function (open) {
    var mine = open[0];
    if (!mine) return self.clients.openWindow('./#' + view + (id ? '/' + id : ''));
    mine.postMessage({ type: 'open', view: view, id: id });
    return mine.focus();
  });
  var told = about.id ? fetch(self.DOOR_URL, { method: 'POST', body: JSON.stringify({ action: 'tapped', id: about.id }) }).catch(function () {}) : null;
  event.waitUntil(Promise.all([opened, told]));
});
