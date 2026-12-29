(function () {
  'use strict';
  // Its own names: every page on the same github.io address shares one store.
  var STORE_KEY = 'trialApp.kept';
  var DB_NAME = 'trialApp';
  var started = Date.now();

  function byId(id) { return document.getElementById(id); }

  function row(list, name, value, state) {
    var dt = document.createElement('dt');
    var dd = document.createElement('dd');
    dt.textContent = name;
    dd.textContent = value;
    if (state !== undefined) dd.className = state ? 'good' : 'bad';
    byId(list).append(dt, dd);
  }

  function when(ms) {
    return new Date(ms).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  }

  function isStandalone() {
    return window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;
  }

  function isApple() {
    return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  // From iOS 26 Apple reports an old iOS 18 number. Safari's own version is
  // right when it is there, but a Home Screen app often leaves it out.
  function iosVersion(os) {
    var safari = /Version\/(\d+\.\d+)/.exec(navigator.userAgent);
    if (safari && parseInt(safari[1], 10) >= 26) return 'iOS ' + safari[1];
    if (os[1] === '18' && Number(os[2]) >= 6) return 'iOS 18 or later (Apple hides it)';
    return 'iOS ' + os[1] + '.' + os[2];
  }

  function openDb() {
    return new Promise(function (resolve, reject) {
      var request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = function () { request.result.createObjectStore('kept'); };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error); };
    });
  }

  function dbRequest(db, mode, action) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction('kept', mode);
      var request = action(tx.objectStore('kept'));
      tx.oncomplete = function () { resolve(request.result); };
      tx.onerror = tx.onabort = function () { reject(tx.error); };
    });
  }

  function newRecord() {
    var letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    var bytes = crypto.getRandomValues(new Uint8Array(4));
    var code = Array.from(bytes, function (b) { return letters[b % letters.length]; }).join('');
    return { code: code, first: Date.now(), opens: 0, lost: '' };
  }

  function readLocal() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { return null; }
  }

  // Kept in two places, so losing one of them shows.
  async function keep() {
    var db = await openDb();
    var fromDb = await dbRequest(db, 'readonly', function (s) { return s.get(STORE_KEY); });
    var fromLocal = readLocal();
    var record = fromDb || fromLocal || newRecord();
    if (fromDb && !fromLocal) record.lost = 'Simple storage was cleared ' + when(Date.now());
    if (!fromDb && fromLocal) record.lost = 'Database was cleared ' + when(Date.now());
    record.opens += 1;
    record.last = Date.now();
    await dbRequest(db, 'readwrite', function (s) { return s.put(record, STORE_KEY); });
    localStorage.setItem(STORE_KEY, JSON.stringify(record));
    db.close();
    return record;
  }

  function showPhone() {
    var full = isStandalone();
    row('checks', 'Opened as an app', full ? 'Yes' : 'No', full);
    row('checks', 'Screen used', window.innerWidth + ' x ' + window.innerHeight + ' of ' + screen.width + ' x ' + screen.height);
    var push = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    row('checks', 'Notifications possible', push ? 'Yes' : (isApple() && !full ? 'Only from the Home Screen' : 'No'), push);
    var apple = /OS (\d+)_(\d+)/.exec(navigator.userAgent);
    var android = /Android (\d+)/.exec(navigator.userAgent);
    row('checks', 'Phone software', apple ? iosVersion(apple) : android ? 'Android ' + android[1] : 'Computer or unknown');

    if (full) return;
    var steps = isApple()
      ? ['Open this page in Safari.', 'Tap the Share button.', 'Tap "Add to Home Screen".', 'Leave "Open as Web App" on if it is shown, then tap Add.', 'Open Trial app from the Home Screen.']
      : ['Open this page in Chrome.', 'Tap the three dots menu.', 'Tap "Add to Home screen", then "Install".', 'Open Trial app from the Home screen.'];
    steps.forEach(function (text) {
      var li = document.createElement('li');
      li.textContent = text;
      byId('install-steps').append(li);
    });
    byId('install').hidden = false;
  }

  async function showKept() {
    try {
      var protectedStore = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false;
      var record = await keep();
      byId('code').textContent = record.code;
      row('kept', 'First saved', when(record.first));
      row('kept', 'Times opened', String(record.opens));
      row('kept', 'Protected from clean-up', protectedStore ? 'Yes' : 'Not promised');
      row('kept', 'Anything lost', record.lost || 'No', !record.lost);
    } catch (e) {
      row('kept', 'Storage', 'Not working', false);
    }
  }

  async function start() {
    showPhone();
    // Linking belongs in the installed app: Safari keeps its own separate store.
    if (isStandalone() || /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.trialLink.start();
    await showKept();
    // Long enough to be seen, so the loading screen can be judged on the phone.
    setTimeout(function () { byId('loading').hidden = true; }, Math.max(0, 1200 - (Date.now() - started)));
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  start();
})();
