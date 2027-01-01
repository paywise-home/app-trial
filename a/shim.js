// Put at the top of each page inside its sealed frame: stands in for Google's
// own page object. The frame never sees the phone's key; it only sends messages.
/* exported pageShim, makeDrop */
function pageShim() {
  window.siteIsFrame = true;
  var waiting = {};
  var next = 0;
  var menuOpen = false;
  var menuMoved = function () {};
  var showStopped = function () {};
  var showUnread = function () {};
  function send(m) { parent.postMessage(m, '*'); }
  function runner(ok, fail) {
    return new Proxy({}, { get: function (unused, name) {
      if (name === 'withSuccessHandler') return function (f) { return runner(f, fail); };
      if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
      return function () {
        var id = ++next;
        waiting[id] = { ok: ok, fail: fail };
        send({ type: 'call', id: id, name: name, args: JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments))) });
      };
    } });
  }
  window.google = { script: { run: runner(null, null),
    history: { push: function () {}, replace: function () {}, setChangeHandler: function () {} },
    host: { close: function () {} } } };

  function idle() {
    if (document.querySelector('.apwm-open, .apwp-open, .lbym-open, .lbyc-open, .modal-backdrop.show')) return false;
    var active = document.activeElement;
    return !(active && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName));
  }

  addEventListener('message', function (event) {
    var m = event.data;
    if (event.source !== parent || !m) return;
    if (m.type === 'result') {
      var w = waiting[m.id];
      delete waiting[m.id];
      if (!w) return;
      if (m.ok) { if (w.ok) w.ok(m.result); } else if (w.fail) w.fail(new Error(m.error));
    } else if (m.type === 'saved') {
      // Something was saved on another page: no page keeps old amounts.
      if (typeof window.siteRefresh !== 'function') return;
      window.siteVersion++;
      if (window.siteBusy) window.siteAgain = true;
      else window.siteRefresh();
    } else if (m.type === 'wake') {
      if (typeof window.siteRefresh === 'function' && idle()) window.siteRefresh();
    } else if (m.type === 'idle?') {
      // Nothing open and nothing being typed, so the app may restart.
      send({ type: 'idle', idle: idle() });
    } else if (m.type === 'menu') {
      menuOpen = m.open === true;
      menuMoved();
    } else if (m.type === 'notifications') {
      showStopped(m.stopped === true);
      showUnread(Number(m.unread) || 0);
    } else if (m.type === 'show') {
      if (typeof window.siteShow === 'function') window.siteShow(String(m.owner || ''));
      window.scrollTo(0, 0);
    }
  });

  // Links become messages: the frame may not move the tab.
  addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link || link.matches('.apwm-trigger, .lbym-trigger, .apwp-trigger')) return;
    var href = link.getAttribute('href');
    if (href.charAt(0) === '#') return;
    event.preventDefault();
    // The holding page opens its own fixed address, never one from here.
    if (/ubank/i.test(href) || /(^| )bills-ubank( |$)/.test(link.className)) send({ type: 'ubank' });
    else send({ type: 'link', href: href });
  }, true);

  // Pull down at the top of a page to refresh that page. The browser's own pull,
  // which reloads the whole app, is switched off.
  function pullToRefresh() {
    var style = document.createElement('style');
    style.textContent = 'html{min-height:100%}html,body{overscroll-behavior-y:none}';
    document.head.appendChild(style);
    var words = document.createElement('div');
    words.setAttribute('role', 'status');
    words.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;pointer-events:none';
    document.body.appendChild(words);
    var drop = makeDrop();
    var FAR = 170;
    var from = null;
    var pulled = 0;
    var refreshing = false;
    var latest = {};
    function say(text) { if (words.textContent !== text) words.textContent = text; }

    function giveUp() {
      from = null;
      if (refreshing) return;
      say('');
      drop.away();
    }
    function canPull() {
      return window.scrollY < 1 && !refreshing && !menuOpen && typeof window.siteRefresh === 'function' && idle();
    }

    function start(e) {
      if (e.touches.length > 1) return giveUp();
      var t = e.touches[0];
      pulled = 0;
      from = canPull() ? { x: t.clientX, y: t.clientY } : null;
    }
    function move(e) {
      if (!from) return;
      var t = e.touches[0];
      var down = t.clientY - from.y;
      // Sideways or back up again: not a pull.
      if (e.touches.length !== 1 || menuOpen || window.scrollY >= 1 || Math.abs(t.clientX - from.x) > Math.max(down, 20)) return giveUp();
      // Held from the first downward move, or the iPhone's bounce takes the touch.
      if (down > 0 && e.cancelable) e.preventDefault();
      pulled = down;
      drop.pull(down);
      drop.ready(down > FAR);
      say(down > FAR ? 'Release to refresh' : down > 20 ? 'Pull to refresh' : '');
    }
    function end(e) {
      if (e.touches && e.touches.length) return;
      var go = from && pulled > FAR && !menuOpen;
      if (from && !go) giveUp();
      from = null;
      if (!go) return;
      refreshing = true;
      say('Refreshing');
      drop.spin();
      window.siteRefresh();
      var began = Date.now();
      var wait = setInterval(function () {
        // Long enough to be seen, even when the answer is quick.
        if (window.siteBusy || Date.now() - began < 700) return;
        clearInterval(wait);
        refreshing = false;
        say('');
        drop.away();
      }, 150);
    }
    function cancel() {
      if (from) giveUp();
    }

    // On both, because iPhones have missed touches in frames when only the window
    // or document listens. One event reaching both is handled once.
    [document.documentElement, window].forEach(function (target) {
      var on = function (type, act, passive) {
        target.addEventListener(type, function (e) {
          if (latest[type] === e) return;
          latest[type] = e;
          act(e);
        }, { passive: passive });
      };
      on('touchstart', start, true);
      on('touchmove', move, false);
      on('touchend', end, true);
      on('touchcancel', cancel, true);
    });
  }

  addEventListener('load', function () {
    pullToRefresh();
    var card = document.querySelector('.site-card-home');
    if (card) {
      var button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Menu');
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');
      // The same size, colours and lines as #menu-button in the holding page,
      // which is laid exactly over this one while the menu is open.
      button.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#2B2A78" stroke-width="2.5" stroke-linecap="round" aria-hidden="true" style="display:block"><path d="M4 6H20"/><path d="M4 12H20"/><path d="M4 18H20"/></svg>';
      button.style.cssText = 'position:absolute;top:10px;right:10px;width:44px;height:44px;margin:0;padding:10px;box-sizing:border-box;border:0;border-radius:12px;background:#fff;z-index:3;-webkit-tap-highlight-color:transparent';
      var tell = function (type) {
        var at = button.getBoundingClientRect();
        send({ type: type, x: at.left, y: at.top });
      };
      button.onclick = function () { tell('menu'); };
      // How many notifications are unread.
      var count = document.createElement('span');
      count.setAttribute('aria-hidden', 'true');
      button.appendChild(count);
      showUnread = function (n) {
        count.textContent = n > 99 ? '99+' : n;
        count.style.cssText = n > 0 ? 'position:absolute;top:-7px;right:-7px;min-width:20px;height:20px;box-sizing:border-box;padding:0 5px;border-radius:10px;background:#FACC15;color:#14163A;font:600 13px/20px system-ui,sans-serif;text-align:center' : 'display:none';
        button.setAttribute('aria-label', n > 0 ? 'Menu, ' + n + ' unread notification' + (n === 1 ? '' : 's') : 'Menu');
      };
      showUnread(0);
      var follow = function () { if (menuOpen) tell('menuAt'); };
      addEventListener('scroll', follow, { passive: true });
      addEventListener('resize', follow);
      if (window.ResizeObserver) new ResizeObserver(follow).observe(document.body);
      var hide = 0;
      menuMoved = function () {
        clearTimeout(hide);
        button.setAttribute('aria-expanded', String(menuOpen));
        if (menuOpen) {
          follow();
          // Once the copy is certainly on top. Back at once on closing, under it.
          hide = setTimeout(function () { button.style.opacity = 0; }, 120);
        } else {
          button.style.opacity = 1;
          button.focus({ preventScroll: true });
        }
      };

      var box = document.createElement('section');
      box.hidden = true;
      box.innerHTML = '<div role="status"><strong style="display:block;font-size:17px">Notifications have stopped</strong>This phone is no longer getting them.</div>' +
        '<button type="button" style="width:100%;min-height:48px;margin-top:12px;border:0;border-radius:12px;background:#2B2A78;color:#fff;font:inherit;font-weight:600">Turn back on</button>';
      var turnOn = box.querySelector('button');
      turnOn.onclick = function () {
        turnOn.disabled = true;
        turnOn.textContent = 'Turning on...';
        tell('turnOn');
      };
      showStopped = function (on) {
        turnOn.disabled = false;
        turnOn.textContent = 'Turn back on';
        box.hidden = !on;
        box.style.cssText = on ? 'padding:16px 18px;border:1px solid #E5B93C;border-radius:18px;background:#FFF0C9;color:#6F4300' : 'display:none';
      };
      showStopped(false);
      card.parentNode.insertBefore(box, card.nextSibling);
      card.style.position = 'relative';
      card.appendChild(button);
      // "Updated" moves beside "Remaining balance", out from under the button.
      var stamp = card.querySelector('[data-site="updated"]');
      var label = card.querySelector('.site-home-label');
      if (stamp && label) {
        stamp.style.cssText = 'position:static;display:inline;margin-left:12px;font-size:12px;opacity:.8';
        label.appendChild(stamp);
      }
    }
    send({ type: 'shown' });
  });
}

// The drop that hangs from the top edge during a pull. Returns pull(distance),
// ready(on), spin() and away(); each only sets where the drop is heading.
function makeDrop() {
  var NAVY = '#2B2A78';
  var REST = 46;
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText = 'position:fixed;top:0;left:50%;width:120px;height:150px;margin-left:-60px;z-index:9999;pointer-events:none;display:none';
  // A white edge keeps navy visible on the navy cards.
  box.innerHTML = '<svg width="120" height="150" viewBox="0 0 120 150">' +
    '<path data-p="stub" fill="' + NAVY + '"/>' +
    '<path data-p="body" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/>' +
    '<g data-p="ring" fill="none" stroke-width="3.5" stroke-linecap="round">' +
    '<path stroke="#5B8DFF" d="M3 -11.6A12 12 0 0 1 11.6 -3"/><path stroke="#C084FC" d="M11.6 3A12 12 0 0 1 3 11.6"/>' +
    '<path stroke="#FACC15" d="M-3 11.6A12 12 0 0 1 -11.6 3"/><path stroke="#4ADE80" d="M-11.6 -3A12 12 0 0 1 -3 -11.6"/></g>' +
    '<g data-p="down" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M0 -6V6M-5 1L0 6L5 1"/></g>' +
    '<g data-p="turn" fill="none" stroke="' + NAVY + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 -3A8 8 0 1 0 8 2M8.5 -9V-3H2.5"/></g></svg>';
  document.body.appendChild(box);
  box.querySelector('svg').style.cssText = 'display:block;overflow:visible';
  box.querySelector('[data-p="body"]').style.transition = 'fill .15s';
  var part = {};
  box.querySelectorAll('[data-p]').forEach(function (el) { part[el.getAttribute('data-p')] = el; });

  var mode = 'gone'; // gone, pull, ready, spin, away
  var down = 0;
  var y = -22;       // centre of the drop
  var join = 1;      // 1 hangs from the edge, 0 has let go
  var pop = 0;       // brief swell on letting go
  var angle = 0;
  var last = 0;
  var frame = 0;

  function near(from, to, speed, dt) { return to + (from - to) * Math.exp(-speed * dt); }
  function n(v) { return v.toFixed(1); }
  function icon(name, on, size, turn) {
    part[name].style.opacity = on;
    part[name].setAttribute('transform', 'translate(60 ' + n(y) + ') rotate(' + n(turn) + ') scale(' + size.toFixed(2) + ')');
  }

  function draw() {
    var full = Math.min(1, down / 170);
    var hung = mode === 'pull' || mode === 'away';
    var r = (mode === 'pull' ? 11 + 8 * full : 19) + 3 * pop;
    var top = y - r;
    var body;
    if (join > 0.5) {
      // One piece: wide at the edge, a neck that thins with the pull, a round end.
      var wide = 20 + 12 * full;
      var neck = Math.max(2, (r - 1) * (1 - full) + 2) * Math.min(1, (join - 0.5) * 2 + 0.2);
      var mid = Math.max(0, top * 0.6);
      body = 'M' + n(60 - wide) + ' -4C' + n(60 - wide * 0.4) + ' -2 ' + n(60 - neck) + ' ' + n(mid * 0.4) + ' ' + n(60 - neck) + ' ' + n(mid) +
        'C' + n(60 - neck) + ' ' + n(top + r * 0.35) + ' ' + n(60 - r) + ' ' + n(y - r * 0.6) + ' ' + n(60 - r) + ' ' + n(y) +
        'A' + n(r) + ' ' + n(r) + ' 0 0 0 ' + n(60 + r) + ' ' + n(y) +
        'C' + n(60 + r) + ' ' + n(y - r * 0.6) + ' ' + n(60 + neck) + ' ' + n(top + r * 0.35) + ' ' + n(60 + neck) + ' ' + n(mid) +
        'C' + n(60 + neck) + ' ' + n(mid * 0.4) + ' ' + n(60 + wide * 0.4) + ' -2 ' + n(60 + wide) + ' -4Z';
      part.stub.setAttribute('d', '');
    } else {
      // Two pieces: a round drop whose tail shrinks, and a bead drawn back up.
      var tail = join * 2;
      var tip = top - 16 * tail;
      var side = r * 0.55 * (1 - tail);
      var shoulder = r * (0.55 + 0.1 * tail);
      body = 'M60 ' + n(tip) + 'C' + n(60 - side) + ' ' + n(tip) + ' ' + n(60 - r) + ' ' + n(y - shoulder) + ' ' + n(60 - r) + ' ' + n(y) +
        'A' + n(r) + ' ' + n(r) + ' 0 0 0 ' + n(60 + r) + ' ' + n(y) +
        'C' + n(60 + r) + ' ' + n(y - shoulder) + ' ' + n(60 + side) + ' ' + n(tip) + ' 60 ' + n(tip) + 'Z';
      part.stub.setAttribute('d', tail > 0.02 ? 'M28 -4Q58 -2 60 ' + n(26 * tail) + 'Q62 -2 92 -4Z' : '');
    }
    part.body.setAttribute('d', body);
    part.body.setAttribute('fill', mode === 'ready' ? '#4ADE80' : NAVY);
    icon('down', mode === 'pull' ? Math.max(0, Math.min(1, full * 2 - 0.4)) : 0, 0.6 + 0.4 * full, 0);
    icon('turn', mode === 'ready' ? 1 : 0, 1 + 0.25 * pop, still ? 0 : -90 * join);
    icon('ring', mode === 'spin' || (mode === 'away' && join < 0.5) ? 1 : 0, 1, angle);
    box.style.opacity = still && hung ? (mode === 'pull' ? Math.min(1, down / 60) : 0) : 1;
  }

  function step(now) {
    var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    var full = Math.min(1, down / 170);
    var goal = mode === 'pull' ? -22 + 92 * full
      : mode === 'ready' ? 74 + 14 * (1 - Math.exp(-Math.max(0, down - 170) / 120))
      : mode === 'spin' ? REST : -26;
    if (still) {
      // Less motion: one round drop in one place that only changes colour and icon.
      y = REST;
      join = 0;
      pop = 0;
    } else {
      y = near(y, goal, mode === 'pull' || mode === 'ready' ? 30 : mode === 'spin' ? 12 : 11, dt);
      join = near(join, mode === 'ready' || mode === 'spin' ? 0 : 1, mode === 'away' ? 7 : 16, dt);
      pop = near(pop, 0, 9, dt);
      if (mode === 'spin' || mode === 'away') angle = (angle + 400 * dt) % 360;
    }
    draw();
    if (mode === 'away' && (still || y < -23)) {
      mode = 'gone';
      box.style.display = 'none';
      frame = 0;
      return;
    }
    frame = requestAnimationFrame(step);
  }
  function wake() {
    if (frame) return;
    y = -22;
    join = 1;
    pop = 0;
    last = 0;
    box.style.display = 'block';
    frame = requestAnimationFrame(step);
  }
  return {
    pull: function (distance) {
      down = Math.max(0, distance);
      if (mode === 'gone' && !down) return;
      if (mode !== 'ready') mode = 'pull';
      wake();
    },
    ready: function (on) {
      if (mode === 'gone') return;
      if (on && mode !== 'ready') pop = 1;
      mode = on ? 'ready' : 'pull';
    },
    spin: function () { mode = 'spin'; },
    away: function () { if (mode !== 'gone') mode = 'away'; },
    // Centred here, in pixels from the left, instead of mid screen.
    at: function (x) { box.style.left = x + 'px'; box.style.top = 'env(safe-area-inset-top)'; }
  };
}
