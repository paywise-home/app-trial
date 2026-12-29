// The holding page: the only one with the phone's key. Every app page runs in a
// sealed frame and can only send it messages.
(function () {
  'use strict';
  // Shown in the menu. Change it with the cache number in sw.js.
  var VERSION = 6;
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
  var touched = false;
  var lastPull = '';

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
    pages = {};
    current = '';
    byId('pages').textContent = '';
    show('menu', false);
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
      reply = await ask({ action: 'hello', home: true });
    } catch (e) {
      return waiting(true, true);
    }
    // The key is kept: a busy door gives the same answer.
    if (!reply.ok) return denied();
    me = reply;
    window.stageNotify.load(ask);
    if (typeof reply.home === 'string') load('home', reply.home);
    delete me.home;
    history.replaceState({ view: 'home', owner: '' }, '');
    go('home', '', false);
  }

  function waiting(on, failed) {
    show('loading', on);
    show('retry', !!failed);
    byId('bar').hidden = !!failed;
    byId('loading-text').textContent = failed ? 'Could not load. Check your connection.' : 'Loading';
  }

  // Temporary: the last pull a page reported, in one line for the menu. Only
  // whole numbers and the fixed words below are ever shown.
  var PULL_WORDS = {
    refreshed: 'Refreshed.',
    short: 'Not used: let go too early.',
    sideways: 'Not used: moved sideways.',
    scrolled: 'Not used: page was not at the top.',
    fingers: 'Not used: more than one finger.',
    busy: 'Not used: already refreshing.',
    unready: 'Not used: page was not ready.',
    inuse: 'Not used: a pop-up or field was open.',
    taken: 'Not used: the phone took over the touch.',
    lost: 'Not used: the touch never finished.'
  };
  function pullLine(view, m) {
    var whole = function (v) { return typeof v === 'number' && isFinite(v) ? Math.max(-9999, Math.min(9999, Math.round(v))) : 0; };
    var why = typeof m.why === 'string' && Object.prototype.hasOwnProperty.call(PULL_WORDS, m.why) ? PULL_WORDS[m.why] : 'Not used: reason unknown.';
    return 'Pull check, ' + view + ': ' + why + ' Start ' + whole(m.starts) + ', move ' + whole(m.moves) + ', end ' + whole(m.ends) +
      ', cancel ' + whole(m.cancels) + ', scroll ' + whole(m.scroll) + ', distance ' + whole(m.far) + ', held ' + (m.held === true ? 'yes' : 'no') + '.';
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
        return '<head><meta name="viewport" content="width=device-width, initial-scale=1"><scr' + 'ipt>(' + window.pageShim + ')();</scr' + 'ipt>';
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
      else return denied();
    } catch (e) {
      answer(false, null, write ? 'No answer. It may have saved. Check before trying again.' : 'No answer. Check your connection.');
    }
    if (!write) return;
    VIEWS.forEach(function (v) {
      var other = pages[v];
      if (!other || !other.ready) return;
      if (other !== page) post_(other, { type: 'saved' });
      other.at = Date.now();
    });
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
      loadRest();
    } else if (m.type === 'call' && typeof m.name === 'string') {
      call(page, m);
    } else if (m.type === 'touch') {
      touched = true;
      if (m.pull === true) lastPull = pullLine(view, m);
    } else if (m.type === 'menu' && view === 'home') {
      byId('whose').textContent = me.person + ', ' + me.phone + '. Linked ' + new Date(me.linked).toLocaleDateString('en-AU') + '.';
      byId('speed').textContent = (opened ? 'Opened in ' + opened.toFixed(1) + ' seconds. ' : '') + 'Version ' + VERSION + '.';
      byId('pull').textContent = lastPull || (touched ? 'Pull check: taps reach the pages, but no pull was seen.' : 'Pull check: no touches reached the pages.');
      show('menu', true);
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
      go(to, String(params.get('owner') || '').slice(0, 40), true);
    }
  });

  addEventListener('touchstart', function () {}, { passive: true });

  addEventListener('popstate', function (event) {
    if (!me || !event.state || VIEWS.indexOf(event.state.view) < 0) return;
    show('menu', false);
    go(event.state.view, event.state.owner || '', false);
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    show('ubank', false);
    var page = pages[current];
    if (!page || !page.ready || Date.now() - hiddenAt < 60000) return;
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
      var reply = await ask({ action: 'link', code: byId('code').value, phone: byId('name').value });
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

  byId('unlink').addEventListener('click', async function () {
    if (!window.confirm('Unlink this phone? You will need a new code to use it again.')) return;
    try {
      if (!(await ask({ action: 'unlink' })).ok) return;
    } catch (e) {
      return;
    }
    localStorage.removeItem(KEY);
    localStorage.removeItem(LINKED);
    me = null;
    linkScreen();
  });

  byId('close').addEventListener('click', function () { show('menu', false); });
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
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  if (localStorage.getItem(LINKED) === '1') open();
  else linkScreen();
})();
