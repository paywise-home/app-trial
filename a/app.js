// The holding page: the only one with the phone's key. Every app page runs in a
// sealed frame and can only send it messages.
(function () {
  'use strict';
  // Shown in the menu. Change it with the cache number in sw.js.
  var VERSION = 18;
  var BASE = 'https://app.invalid/exec';
  var VIEWS = ['home', 'upcoming', 'orders', 'layby', 'bills'];
  var UBANK = {
    android: 'intent://www.ubank.com.au/C7Ya/ig#Intent;scheme=https;package=au.com.bank86400;S.browser_fallback_url=https%3A%2F%2Fplay.google.com%2Fstore%2Fapps%2Fdetails%3Fid%3Dau.com.bank86400;end',
    iphone: 'https://www.ubank.com.au/C7Ya/ig',
    computer: 'https://www.ubank.com.au/welcome'
  };
  var KEY = 'stageA.key';
  var LINKED = 'stageA.linked';
  var RIDS = 'stageA.requests';
  var started = Date.now() - performance.now();
  var pages = {};
  var current = '';
  var owner = '';
  var me = null;
  var opened = 0;
  var hiddenAt = 0;

  function byId(id) { return document.getElementById(id); }
  function show(id, on) { byId(id).hidden = !on; }

  async function post(body) {
    var stop = new AbortController();
    var timer = setTimeout(function () { stop.abort(); }, 60000);
    try {
      var reply = await fetch(window.DOOR_URL, { method: 'POST', body: JSON.stringify(body), cache: 'no-store', redirect: 'follow', signal: stop.signal });
      return await reply.json();
    } finally {
      clearTimeout(timer);
    }
  }
  function ask(body) {
    body.key = localStorage.getItem(KEY);
    return post(body);
  }

  function platform() {
    var ua = navigator.userAgent;
    return /iPhone|iPad/.test(ua) ? 'iphone' : /Android/.test(ua) ? 'android' : '';
  }

  function newKey() {
    var bytes = crypto.getRandomValues(new Uint8Array(32));
    return btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // One ID per change. If no answer came, the same change within 10 minutes
  // reuses it, so the door can tell a repeat from a second payment.
  async function requestId(name, args) {
    var text = JSON.stringify([name, args], function (k, v) { return k === 'refresh' ? undefined : v; });
    var digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    var sig = btoa(String.fromCharCode.apply(null, new Uint8Array(digest)));
    var all = JSON.parse(localStorage.getItem(RIDS) || '{}');
    Object.keys(all).forEach(function (s) { if (Date.now() - all[s].at > 600000) delete all[s]; });
    if (!all[sig]) {
      var random = crypto.getRandomValues(new Uint8Array(12));
      all[sig] = { id: Array.from(random, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''), at: Date.now() };
    }
    localStorage.setItem(RIDS, JSON.stringify(all));
    return { id: all[sig].id, answered: function () {
      var now = JSON.parse(localStorage.getItem(RIDS) || '{}');
      delete now[sig];
      localStorage.setItem(RIDS, JSON.stringify(now));
    } };
  }

  // ---- Screens -------------------------------------------------------------

  function clearPages() {
    closeMenu(true);
    pages = {};
    current = '';
    byId('pages').textContent = '';
    show('ubank', false);
  }

  function linkScreen() {
    clearPages();
    show('loading', false);
    show('denied', false);
    show('link', true);
    var standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    var phone = /iPhone|iPad|Android/.test(navigator.userAgent);
    byId('install').textContent = 'Add this to your Home Screen first, and link from there.';
    show('install', phone && !standalone);
  }

  function denied() {
    clearPages();
    show('loading', false);
    show('link', false);
    show('denied', true);
  }

  async function open() {
    show('link', false);
    show('denied', false);
    waiting(true);
    var reply;
    try {
      reply = await ask({ action: 'hello', home: true, platform: platform(), version: VERSION });
    } catch (e) {
      return waiting(true, true);
    }
    // The key is kept: a busy door gives the same answer.
    if (!reply.ok) return denied();
    me = reply;
    window.stageNotifications.load(ask, reply.notifications, tellHome);
    window.stageMessages.load(ask, reply.messages, tellHome, openView);
    delete me.messages;
    if (typeof reply.home === 'string') load('home', reply.home);
    delete me.home;
    // Opened from a notification: its page, with Home behind it for Back.
    var first = location.hash.slice(1).split('/');
    history.replaceState({ view: 'home', owner: '' }, '', location.pathname + location.search);
    go('home', '', false);
    openView(first[0]);
    if (first[1]) window.stageMessages.opened(first[1]);
  }

  function waiting(on, failed) {
    show('loading', on);
    show('retry', !!failed);
    byId('bar').hidden = !!failed;
    byId('loading-text').textContent = failed ? 'Could not load. Check your connection.' : 'Loading';
  }

  // ---- Menu ----------------------------------------------------------------

  // The menu button is drawn inside the Home page, under the dimmed layer. While
  // the menu is open an exact copy sits over it, and that copy becomes the X.
  // The menu has its own history entry, so Back closes it.
  var SIZE = 44;
  // A computer-sized window: the menu drops from the top. The height keeps
  // phones held sideways on the drawer.
  var WIDE = matchMedia('(min-width: 800px) and (min-height: 500px)');
  var menuOpen = false;
  var menuEntry = false; // the current history entry is the menu's
  var leaving = false;   // history.back() asked for, not finished yet
  var afterLeaving = null;
  // The notification list fills the menu and has a history entry of its own on
  // top of the menu's, so Back goes to the menu first.
  var newsEntry = false;
  var newsLeaving = false; // going back from the list, not finished yet
  var hideTimer = 0;
  var spot = null;
  var drag = null;
  var dragEnded = 0;

  function placeButton(m) {
    var area = byId('menu-spot');
    var fits = function (v, low, high, other) { return typeof v === 'number' && isFinite(v) ? Math.max(low, Math.min(high, v)) : other; };
    // May be partly scrolled off the top; the area clips it just as the page does.
    spot = { x: fits(m.x, 0, area.clientWidth - SIZE, area.clientWidth - SIZE - 25), y: fits(m.y, 14 - SIZE, area.clientHeight - SIZE, 29) };
    byId('menu-button').style.left = spot.x + 'px';
    byId('menu-button').style.top = spot.y + 'px';
    var menu = byId('menu');
    var drawer = byId('drawer');
    if (menu.classList.contains('wide') !== WIDE.matches) {
      drop();
      menu.classList.toggle('wide', WIDE.matches);
    }
    if (WIDE.matches) {
      // As wide as the page's cards, its right edge on the top card's.
      var wide = Math.min(900, area.clientWidth - 48);
      var left = Math.max(0, Math.min(area.clientWidth - wide, spot.x + SIZE + 13 - wide));
      drawer.style.width = wide + 'px';
      drawer.style.left = left + 'px';
      // The button moves into the panel's heading, however far the page is scrolled.
      menu.style.setProperty('--button-x', left + wide - 16 - SIZE - spot.x + 'px');
      menu.style.setProperty('--button-y', 17 - spot.y + 'px');
      return;
    }
    drawer.style.left = '';
    // Never under the button, however narrow the phone.
    drawer.style.width = Math.max(220, Math.min(320, spot.x - 14)) + 'px';
  }

  function fillMenu() {
    byId('phone-name').textContent = me.phone;
    byId('phone-whose').textContent = me.person;
    byId('phone-linked').textContent = new Date(me.linked).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    byId('speed').textContent = 'Version ' + VERSION + '.' + (opened ? ' Opened in ' + opened.toFixed(1) + ' seconds.' : '');
    show('manage-area', !!phonesPage());
    askUnlink(false);
  }

  function openMenu(m) {
    if (menuOpen) return;
    menuOpen = true;
    clearTimeout(hideTimer);
    if (!menuEntry) {
      menuEntry = true;
      history.pushState({ view: current, owner: owner, menu: true }, '');
    }
    var menu = byId('menu');
    showNews(false);
    fillMenu();
    var fresh = menu.hidden;
    menu.hidden = false;
    if (fresh) byId('drawer').scrollTop = 0;
    placeButton(m || {});
    menu.getBoundingClientRect(); // drawn closed first, so that it animates
    menu.classList.add('open');
    byId('menu-button').setAttribute('aria-expanded', 'true');
    byId('menu-button').setAttribute('aria-label', 'Close menu');
    byId('pages').setAttribute('aria-hidden', 'true');
    byId('drawer').focus({ preventScroll: true });
    post_(pages.home, { type: 'menu', open: true });
    // What the menu shows is asked for again as it opens.
    window.stageNotifications.again();
    window.stageMessages.refresh();
  }

  function showNews(on) {
    byId('drawer').classList.toggle('news', on);
    byId('menu-title').textContent = on ? 'Notifications' : 'Menu';
    byId('drawer').scrollTop = 0;
    byId('news').scrollTop = 0;
    if (on) window.stageMessages.open();
  }

  function openNews() {
    if (!menuOpen || newsEntry || leaving || newsLeaving) return;
    newsEntry = true;
    history.pushState({ view: current, owner: owner, menu: true, news: true }, '');
    showNews(true);
    byId('news-back').focus({ preventScroll: true });
  }

  function closeNews() {
    if (!menuOpen || !newsEntry || leaving || newsLeaving) return;
    newsLeaving = true;
    backToMenu();
    history.back();
  }

  function backToMenu() {
    var off = !byId('news-off').hidden;
    showNews(false);
    var next = off && !byId('notify-on').hidden ? byId('notify-on') : byId('menu-bell');
    next.focus({ preventScroll: true });
  }
  byId('menu-bell').addEventListener('click', openNews);
  byId('news-back').addEventListener('click', closeNews);
  byId('news-on').addEventListener('click', closeNews);

  // now: no animation. fromHistory: Back has already removed the menu's entry.
  function closeMenu(now, fromHistory) {
    if (!menuOpen) return;
    menuOpen = false;
    drop();
    endPull();
    var menu = byId('menu');
    menu.classList.remove('open');
    byId('menu-button').setAttribute('aria-expanded', 'false');
    byId('menu-button').setAttribute('aria-label', 'Menu');
    byId('pages').removeAttribute('aria-hidden');
    clearTimeout(hideTimer);
    if (now) menu.hidden = true;
    else hideTimer = setTimeout(function () { menu.hidden = true; }, 340);
    if (pages.home) {
      pages.home.frame.focus({ preventScroll: true });
      post_(pages.home, { type: 'menu', open: false });
    }
    if (!fromHistory && !leaving) {
      leaving = true;
      // Still going back from the list: menuHistory takes the last step.
      if (!newsLeaving) history.go(newsEntry ? -2 : -1);
    }
    setTimeout(applyUpdate, 800);
  }

  // True when the history change was only the menu opening or closing.
  function menuHistory(event) {
    if (newsLeaving) {
      newsLeaving = newsEntry = false;
      if (leaving) history.back();
      return true;
    }
    if (leaving) {
      leaving = newsEntry = false;
      menuEntry = menuOpen;
      // Opened again before the last close had finished.
      if (menuOpen) history.pushState({ view: current, owner: owner, menu: true }, '');
      var next = afterLeaving;
      afterLeaving = null;
      if (next) next();
      return true;
    }
    var state = event.state;
    if (state && state.menu && me && current === 'home' && pages.home && pages.home.ready) {
      menuEntry = true;
      if (menuOpen && newsEntry && !state.news) backToMenu();
      else openMenu(spot);
      newsEntry = state.news === true;
      if (newsEntry) showNews(true);
      return true;
    }
    var was = menuEntry;
    menuEntry = newsEntry = false;
    // Some phones slide the old screen away themselves.
    closeMenu(event.hasUAVisualTransition === true, true);
    return was && !!state && state.view === current;
  }

  // Moves to a page only once the menu's history entry is gone.
  function leaveMenuThen(act) {
    closeMenu();
    if (leaving) afterLeaving = act; else act();
  }

  // Swiping left: the drawer follows the finger, then closes or springs back.
  // Not for the panel from the top.
  function drop() {
    drag = null;
    byId('menu').classList.remove('drag');
    byId('drawer').style.transform = '';
    byId('menu-back').style.opacity = '';
  }
  byId('menu').addEventListener('pointerdown', function (e) {
    dragEnded = 0;
    if (!menuOpen || WIDE.matches || !e.isPrimary || e.button || byId('menu-button').contains(e.target)) return;
    // A notification has a swipe of its own.
    if (e.target.closest('.news-row')) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, left: 0, speed: 0, lastX: e.clientX, at: e.timeStamp };
  });
  byId('menu').addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var across = e.clientX - drag.x;
    if (!drag.on) {
      var up = Math.abs(e.clientY - drag.y);
      if (Math.abs(across) < 8 && up < 8) return;
      if (across > 0 || up > -across) { drag = null; return; }
      drag.on = true;
      drag.x = e.clientX; // from here, so it does not jump
      across = 0;
      try { byId('menu').setPointerCapture(e.pointerId); } catch (x) { /* already lifted */ }
      byId('menu').classList.add('drag');
    }
    var wide = byId('drawer').offsetWidth;
    var time = e.timeStamp - drag.at;
    if (time > 0) drag.speed = 0.6 * (drag.lastX - e.clientX) / time + 0.4 * drag.speed;
    drag.lastX = e.clientX;
    drag.at = e.timeStamp;
    drag.left = Math.max(0, Math.min(wide, -across));
    byId('drawer').style.transform = 'translateX(' + -drag.left + 'px)';
    byId('menu-back').style.opacity = 1 - drag.left / wide;
  });
  function letGo(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var was = drag;
    var rested = e.timeStamp - was.at > 100;
    if (was.on) dragEnded = Date.now();
    drop();
    if (!was.on || e.type === 'pointercancel') return;
    if (was.left > byId('drawer').offsetWidth * 0.35 || (was.left > 20 && was.speed > 0.4 && !rested)) closeMenu();
  }
  byId('menu').addEventListener('pointerup', letGo);
  byId('menu').addEventListener('pointercancel', letGo);
  // The end of a swipe is not a tap on whatever was under the finger.
  byId('menu').addEventListener('click', function (e) {
    if (Date.now() - dragEnded > 400) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);

  // Pull down at the top of the open menu: ask again how notifications are going.
  // The same drop, and the same length of pull, as on the pages.
  var FAR = 170;
  var water = window.makeDrop();
  var pullFrom = null;
  var pulled = 0;
  var pullBusy = false;

  // On a computer the list scrolls by itself, inside the menu.
  function scrolled() { return Math.max(byId('drawer').scrollTop, byId('news').scrollTop); }

  function endPull() {
    pullFrom = null;
    if (!pullBusy) water.away();
  }
  byId('drawer').addEventListener('touchstart', function (e) {
    var t = e.touches[0];
    pulled = 0;
    pullFrom = menuOpen && !pullBusy && e.touches.length === 1 && scrolled() < 1 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  byId('drawer').addEventListener('touchmove', function (e) {
    if (!pullFrom) return;
    var t = e.touches[0];
    var down = t.clientY - pullFrom.y;
    // Sideways is the swipe that closes; back up is scrolling.
    if (e.touches.length !== 1 || scrolled() >= 1 || Math.abs(t.clientX - pullFrom.x) > Math.max(down, 20)) return endPull();
    if (down > 0 && e.cancelable) e.preventDefault();
    pulled = down;
    water.at(byId('drawer').offsetLeft + byId('drawer').offsetWidth / 2);
    water.pull(down);
    water.ready(down > FAR);
  }, { passive: false });
  byId('drawer').addEventListener('touchend', function (e) {
    if (e.touches.length) return;
    if (!pullFrom || pulled <= FAR) return endPull();
    pullFrom = null;
    pullBusy = true;
    water.spin();
    var began = Date.now();
    freshen();
    Promise.all([window.stageNotifications.refresh(), window.stageMessages.refresh(true)]).then(function () {
      // Long enough to be seen, even when the answer is quick.
      setTimeout(function () { pullBusy = false; water.away(); }, Math.max(0, 700 - (Date.now() - began)));
    });
  });
  byId('drawer').addEventListener('touchcancel', endPull);

  byId('menu-back').addEventListener('click', function () { closeMenu(); });
  byId('menu-button').addEventListener('click', function () { if (menuOpen) closeMenu(); else openMenu(spot); });
  addEventListener('keydown', function (e) {
    if (!menuOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); if (newsEntry) closeNews(); else closeMenu(); }
    if (e.key !== 'Tab') return;
    // Tab stays inside the menu.
    var stops = Array.prototype.filter.call(byId('menu').querySelectorAll('button'), function (b) { return !b.disabled && b.offsetParent && getComputedStyle(b).visibility !== 'hidden'; });
    var here = stops.indexOf(document.activeElement);
    var step = e.shiftKey ? -1 : 1;
    e.preventDefault();
    stops[here < 0 ? (step < 0 ? stops.length - 1 : 0) : (here + step + stops.length) % stops.length].focus();
  });

  // Mitchell's phone only: the door leaves it out for anyone else. Never opens
  // anything but a Google script page.
  function phonesPage() {
    var url = me && me.phonesPage;
    return typeof url === 'string' && /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) ? url : '';
  }
  byId('manage').addEventListener('click', function () {
    if (phonesPage()) window.open(phonesPage(), '_blank', 'noopener');
  });

  document.querySelectorAll('#menu [data-kind]').forEach(function (steps) {
    steps.hidden = steps.getAttribute('data-kind') !== (/iPhone|iPad/.test(navigator.userAgent) ? 'iphone' : 'android');
  });

  // Home shows a box while notifications are stopped, and counts the unread ones.
  function tellHome() {
    if (pages.home && pages.home.ready) post_(pages.home, { type: 'notifications', stopped: window.stageNotifications.stopped(), unread: window.stageMessages.unread() });
  }

  // A notification was tapped. Only the app's own pages.
  function openView(view) {
    if (!me || VIEWS.indexOf(view) < 0) return;
    leaveMenuThen(function () { if (view !== current) go(view, '', true); });
  }

  // ---- Pages ---------------------------------------------------------------

  // ready: the page's HTML, when it came with another reply.
  function load(view, ready) {
    if (pages[view]) return;
    var page = pages[view] = { view: view, ready: false, at: Date.now() };
    var frame = page.frame = document.createElement('iframe');
    // Scripts, but no origin of its own: no storage, and no reach into this page.
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals');
    frame.title = view;
    // With the window listener below: iPhones may send a frame no touches unless
    // the page around it listens too (WebKit bug 128924).
    frame.addEventListener('touchstart', function () {}, { passive: false });
    frame.addEventListener('touchmove', function () {}, { passive: false });
    var got = ready ? Promise.resolve({ ok: true, result: ready }) : ask({ action: 'call', name: 'getSitePage', args: [view] });
    page.html = got.then(function (reply) {
      if (!reply.ok || typeof reply.result !== 'string') throw new Error('refused');
      return reply.result.replace('<head>', function () {
        return '<head><meta name="viewport" content="width=device-width, initial-scale=1"><scr' + 'ipt>' + window.makeDrop + ';(' + window.pageShim + ')();</scr' + 'ipt>';
      });
    });
    page.html.catch(function () {
      frame.remove();
      delete pages[view];
      if (current === view) waiting(true, true);
    });
    frame.src = 'frame.html';
    byId('pages').appendChild(frame);
  }

  // One at a time, so a tap is never queued behind three pages.
  function loadRest() {
    var busy = VIEWS.some(function (v) { return pages[v] && !pages[v].ready; });
    if (busy) return;
    var next = VIEWS.filter(function (v) { return !pages[v]; })[0];
    if (next) load(next);
  }

  function post_(page, message) {
    if (page && page.frame.contentWindow) page.frame.contentWindow.postMessage(message, '*');
  }

  function go(view, to, push) {
    current = view;
    owner = to;
    load(view);
    if (push) history.pushState({ view: view, owner: to }, '');
    VIEWS.forEach(function (v) { if (pages[v]) pages[v].frame.classList.toggle('on', v === view); });
    var page = pages[view];
    waiting(!page.ready);
    if (!page.ready) return;
    if (view === 'upcoming') post_(page, { type: 'show', owner: to });
    // Older than a minute: check for payments made somewhere else.
    if (Date.now() - page.at > 60000) { page.at = Date.now(); post_(page, { type: 'wake' }); }
  }

  async function call(page, m) {
    var write = !/^get[A-Za-z]*ForRefresh$/.test(m.name);
    if (write) writing++;
    else freshen();
    // Refreshing Home also asks how this phone's notifications are going.
    if (m.name === 'getSiteHomeForRefresh') { window.stageNotifications.refresh(); window.stageMessages.refresh(); }
    var answer = function (ok, result, error) { post_(page, { type: 'result', id: m.id, ok: ok, result: result, error: error }); };
    var request = null;
    try {
      var body = { action: 'call', name: m.name, args: m.args };
      if (write) {
        request = await requestId(m.name, m.args);
        body.rid = request.id;
      }
      var reply = await ask(body);
      if (request) request.answered();
      if (reply.ok && reply.failed) answer(false, null, reply.failed);
      else if (reply.ok) answer(true, reply.result);
      else if ((await ask({ action: 'hello' })).ok) answer(false, null, 'That could not be done.');
      else { if (write) writing--; return denied(); }
    } catch (e) {
      answer(false, null, write ? 'No answer. It may have saved. Check before trying again.' : 'No answer. Check your connection.');
    }
    if (!write) return;
    writing--;
    VIEWS.forEach(function (v) {
      var other = pages[v];
      if (!other || !other.ready) return;
      if (other !== page) post_(other, { type: 'saved' });
      other.at = Date.now();
    });
  }

  // ---- A new version -------------------------------------------------------

  // The app opens from its saved copy, so a new version arrives just after. It
  // then restarts itself on the same page, but never over a save, an open menu,
  // a pop-up or something half typed. Those wait for the next return.
  var newVersion = false;
  var writing = 0;

  // Every refresh also looks for a new version and tells the door what this
  // phone runs, so refreshing is the first thing to try when something looks off.
  var freshAt = 0;

  function freshen() {
    if (Date.now() - freshAt < 10000) return;
    freshAt = Date.now();
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(function (r) { if (r) return r.update(); }).catch(function () {});
    ask({ action: 'hello', platform: platform(), version: VERSION }).catch(function () {});
    applyUpdate();
  }

  function applyUpdate() {
    var page = pages[current];
    if (newVersion && me && !menuOpen && !writing && page && page.ready) post_(page, { type: 'idle?' });
  }

  function restart() {
    if (!newVersion || menuOpen || writing) return;
    newVersion = false;
    history.replaceState(history.state, '', location.pathname + location.search + (current === 'home' ? '' : '#' + current));
    location.reload();
  }

  function openUbank() {
    var ua = navigator.userAgent;
    var phone = /Android/.test(ua) ? 'android' : /iPhone|iPad/.test(ua) ? 'iphone' : 'computer';
    if (phone === 'iphone') location.href = UBANK.iphone;
    else window.open(UBANK[phone], '_blank', 'noopener');
    byId('ubank-link').href = UBANK[phone];
    if (phone === 'iphone') byId('ubank-link').removeAttribute('target');
    setTimeout(function () { if (!document.hidden) show('ubank', true); }, 2000);
  }

  addEventListener('message', function (event) {
    var view = VIEWS.filter(function (v) { return pages[v] && pages[v].frame.contentWindow === event.source; })[0];
    var m = event.data;
    if (!view || !m) return;
    var page = pages[view];
    if (m.type === 'empty') {
      page.html.then(function (html) { post_(page, { html: html }); }, function () {});
    } else if (m.type === 'shown') {
      page.ready = true;
      page.at = Date.now();
      if (view === 'home' && !opened) opened = (Date.now() - started) / 1000;
      if (view === current) go(view, owner, false);
      if (view === 'home') tellHome();
      loadRest();
      if (view === current) applyUpdate();
    } else if (m.type === 'idle' && view === current) {
      if (m.idle === true) restart();
    } else if (m.type === 'call' && typeof m.name === 'string') {
      call(page, m);
    } else if (m.type === 'menu' && view === 'home' && current === 'home') {
      if (menuOpen) closeMenu(); else openMenu(m);
    } else if (m.type === 'menuAt' && view === 'home') {
      if (menuOpen) placeButton(m);
    } else if (m.type === 'turnOn' && view === 'home' && current === 'home' && window.stageNotifications.stopped()) {
      // The phone's own question needs a tap on this page, so the menu asks it.
      if (window.Notification && Notification.permission === 'granted') {
        window.stageNotifications.turnOn().then(function (on) { if (!on && current === 'home') openMenu(m); });
      } else {
        openMenu(m);
        tellHome();
      }
    } else if (m.type === 'ubank') {
      openUbank();
    } else if (m.type === 'link') {
      var href = String(m.href);
      var rest = href.indexOf(BASE) === 0 ? href.slice(BASE.length) : '';
      if (href.indexOf(BASE) !== 0 && href.charAt(0) !== '?') return;
      var params = new URLSearchParams(rest || href);
      var to = params.get('view') || 'home';
      // Anything else opens the nearest page.
      if (VIEWS.indexOf(to) < 0) to = to === 'add-order' ? 'orders' : 'home';
      leaveMenuThen(function () { go(to, String(params.get('owner') || '').slice(0, 40), true); });
    }
  });

  addEventListener('touchstart', function () {}, { passive: true });

  addEventListener('popstate', function (event) {
    if (menuHistory(event)) return;
    if (!me || !event.state || VIEWS.indexOf(event.state.view) < 0) return;
    go(event.state.view, event.state.owner || '', false);
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    show('ubank', false);
    // Android often only wakes the app, so ask for a new version here too.
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(function (r) { if (r) return r.update(); }).catch(function () {});
    applyUpdate();
    var page = pages[current];
    if (!page || !page.ready) return;
    // Every time, however short the trip away: a switch may have been changed
    // on the admin page. The pages' own figures can wait a minute.
    window.stageNotifications.again();
    window.stageMessages.refresh();
    if (Date.now() - hiddenAt < 60000) return;
    VIEWS.forEach(function (v) { if (pages[v]) pages[v].at = 0; });
    page.at = Date.now();
    post_(page, { type: 'wake' });
  });

  byId('link-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    var button = event.target.querySelector('button');
    var state = byId('link-state');
    button.disabled = true;
    state.textContent = 'Linking...';
    // Kept before asking, so a reply that gets lost can be tried again.
    var key = localStorage.getItem(KEY) || newKey();
    localStorage.setItem(KEY, key);
    try {
      var reply = await ask({ action: 'link', code: byId('code').value, phone: byId('name').value, platform: platform() });
      if (!reply.ok) {
        state.textContent = 'Refused. Get a new code and try again.';
      } else {
        localStorage.setItem(LINKED, '1');
        state.textContent = '';
        byId('code').value = '';
        open();
      }
    } catch (e) {
      state.textContent = 'No answer. Check your connection and try again.';
    }
    button.disabled = false;
  });

  function askUnlink(on) {
    byId('unlink-note').textContent = '';
    show('unlink', !on);
    show('unlink-ask', on);
  }
  byId('unlink').addEventListener('click', function () {
    askUnlink(true);
    byId('drawer').scrollTop = byId('drawer').scrollHeight;
    byId('unlink-no').focus({ preventScroll: true });
  });
  byId('unlink-no').addEventListener('click', function () {
    askUnlink(false);
    byId('unlink').focus({ preventScroll: true });
  });
  byId('unlink-yes').addEventListener('click', async function () {
    var button = byId('unlink-yes');
    button.disabled = true;
    try {
      if (!(await ask({ action: 'unlink' })).ok) throw new Error('refused');
    } catch (e) {
      byId('unlink-note').textContent = 'Could not unlink. Check your connection and try again.';
      return;
    } finally {
      button.disabled = false;
    }
    localStorage.removeItem(KEY);
    localStorage.removeItem(LINKED);
    linkScreen();
    me = null;
  });

  byId('ubank-close').addEventListener('click', function () { show('ubank', false); });
  byId('retry').addEventListener('click', function () { if (me && current) go(current, owner, false); else open(); });
  byId('denied-again').addEventListener('click', open);
  byId('denied-link').addEventListener('click', function () {
    localStorage.removeItem(KEY);
    localStorage.removeItem(LINKED);
    linkScreen();
  });

  // Refuses to start inside another site's frame.
  if (window.top !== window.self) return;
  if ('serviceWorker' in navigator) {
    // The very first install is not a new version.
    var had = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js');
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (had) { newVersion = true; applyUpdate(); }
      had = true;
    });
    navigator.serviceWorker.addEventListener('message', function (event) {
      var m = event.data;
      if (!m || !me) return;
      if (m.type === 'push') window.stageMessages.refresh();
      if (m.type !== 'open') return;
      openView(m.view);
      window.stageMessages.opened(m.id);
    });
  }
  if (localStorage.getItem(LINKED) === '1') open();
  else linkScreen();
})();
