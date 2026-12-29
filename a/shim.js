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

  addEventListener('load', function () {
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
