// Put at the top of each page inside its sealed frame: stands in for Google's
// own page object. The frame never sees the phone's key; it only sends messages.
/* exported pageShim */
function pageShim() {
  window.siteIsFrame = true;
  var waiting = {};
  var next = 0;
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
    style.textContent = 'html,body{overscroll-behavior-y:none}';
    document.head.appendChild(style);
    var pill = document.createElement('div');
    pill.setAttribute('role', 'status');
    pill.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);padding:8px 16px;border-radius:20px;background:#2B2A78;color:#fff;font:600 13px system-ui,sans-serif;white-space:nowrap;z-index:9999;display:none;pointer-events:none';
    document.body.appendChild(pill);
    var FAR = 170;
    var from = null;
    var pulled = 0;
    function say(text) { pill.textContent = text; pill.style.display = text ? 'block' : 'none'; }
    addEventListener('touchstart', function (e) {
      pulled = 0;
      from = e.touches.length === 1 && window.scrollY <= 0 && idle() && typeof window.siteRefresh === 'function'
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    }, { passive: true });
    addEventListener('touchmove', function (e) {
      if (!from) return;
      var down = e.touches[0].clientY - from.y;
      // Sideways or back up again: not a pull.
      if (e.touches.length !== 1 || window.scrollY > 0 || Math.abs(e.touches[0].clientX - from.x) > Math.max(down, 20)) {
        from = null;
        say('');
        return;
      }
      // Held from the first downward move, or the iPhone's bounce takes the touch.
      if (down > 0 && e.cancelable) e.preventDefault();
      pulled = down;
      say(down > FAR ? 'Release to refresh' : down > 20 ? 'Pull to refresh' : '');
    }, { passive: false });
    addEventListener('touchend', function () {
      if (!from) return;
      from = null;
      if (pulled <= FAR) return say('');
      say('Refreshing');
      window.siteRefresh();
      var wait = setInterval(function () {
        if (window.siteBusy) return;
        clearInterval(wait);
        say('');
      }, 300);
    });
    addEventListener('touchcancel', function () { from = null; say(''); });
  }

  addEventListener('load', function () {
    pullToRefresh();
    var card = document.querySelector('.site-card-home');
    if (card) {
      var button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-label', 'Menu');
      button.textContent = '☰';
      button.style.cssText = 'position:absolute;top:10px;right:10px;width:44px;height:44px;border:0;border-radius:12px;background:rgba(255,255,255,.9);color:#2B2A78;font-size:22px;z-index:3';
      button.onclick = function () { send({ type: 'menu' }); };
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
