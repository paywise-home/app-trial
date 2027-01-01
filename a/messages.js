// The notification list in the menu: every one sent to this phone in the last 30
// days, whether or not the phone showed it. Opening one marks it read; a swipe or
// the round button switches it either way. Looking at the list changes nothing.
(function () {
  'use strict';
  var ZONE = 'Australia/Brisbane';
  var DAY = 24 * 60 * 60 * 1000;
  var ID = /^[a-z0-9-]{20,40}$/;
  // The menu's own line icons. The PNG on each pushed one is the same picture.
  var KINDS = {
    thursday: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M8 3v4M16 3v4"/>',
    overdue: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    topup: '<path d="M18 7V5H6a2 2 0 0 0 0 4h14v11H6a2 2 0 0 1-2-2V7M16 14.5v.1"/>',
    stopped: '<path d="M6 16V11a6 6 0 0 1 9-5.2M18 11v3M4 18h13M10 21h4M4 4l16 16"/>',
    test: '<path d="M21 3L10 14M21 3l-7 18-4-7-7-4z"/>'
  };
  var send;
  var openView = function () {};
  var changed = function () {};
  var list = [];
  var wanted = {};    // marks not yet saved, by ID
  var sending = {};
  var marks = 0;      // goes up with each mark, so an older list is never believed
  var turn = 0;       // a new phone link drops answers meant for the last one
  var drag = null;
  var dragEnded = 0;
  var drawLater = false;

  function byId(id) { return document.getElementById(id); }
  function note(text) { byId('news-note').textContent = text || ''; }
  function find(id) { return list.filter(function (m) { return m.id === id; })[0]; }
  function isRead(m) { return Object.prototype.hasOwnProperty.call(wanted, m.id) ? wanted[m.id] : m.read; }
  function unread() { return list.filter(function (m) { return !isRead(m); }).length; }

  function take(messages) {
    list = (Array.isArray(messages) ? messages : []).filter(function (m) {
      return m && ID.test(m.id) && Object.prototype.hasOwnProperty.call(KINDS, m.type);
    });
  }

  // ---- Drawing ---------------------------------------------------------------

  function dayKey(time) { return new Date(time).toLocaleDateString('en-CA', { timeZone: ZONE }); }
  function dayName(time) {
    var key = dayKey(time);
    if (key === dayKey(Date.now())) return 'Today';
    if (key === dayKey(Date.now() - DAY)) return 'Yesterday';
    return new Date(time).toLocaleDateString('en-AU', { timeZone: ZONE, weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
  }
  function clock(time) { return new Date(time).toLocaleTimeString('en-AU', { timeZone: ZONE, hour: 'numeric', minute: '2-digit', hour12: true }).toLowerCase(); }

  // Words from the door only ever go in as text.
  function makeRow(m) {
    var li = document.createElement('li');
    li.className = 'news-row';
    li.setAttribute('data-id', m.id);
    li.innerHTML = '<div class="news-under" aria-hidden="true"><span></span><span></span></div><div class="news-slide">' +
      '<button class="news-open" type="button"><span class="news-icon kind-' + m.type + '"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + KINDS[m.type] + '</svg></span>' +
      '<span class="news-words"><strong><span></span><span class="news-said"></span></strong><span class="news-text"></span><span class="news-time"><span class="news-date"></span><span></span></span></span></button>' +
      '<button class="news-flip" type="button"><span class="news-dot" aria-hidden="true"></span></button></div>';
    li.querySelector('strong span').textContent = m.title;
    li.querySelector('.news-text').textContent = m.text;
    li.querySelector('.news-date').textContent = dayName(m.time) + ', ';
    li.querySelector('.news-date + span').textContent = clock(m.time);
    paint(li, m);
    return li;
  }

  function paint(li, m) {
    var read = isRead(m);
    var say = read ? 'Mark as unread' : 'Mark as read';
    li.classList.toggle('new', !read);
    li.querySelector('.news-said').textContent = read ? '' : ', unread';
    li.querySelectorAll('.news-under span').forEach(function (s) { s.textContent = say; });
    var flip = li.querySelector('.news-flip');
    flip.title = say;
    flip.setAttribute('aria-label', say + ': ' + m.title + ', ' + dayName(m.time));
  }

  function count() {
    var n = unread();
    byId('bell-count').textContent = n > 99 ? '99+' : n;
    byId('bell-count').hidden = !n;
    byId('menu-bell').setAttribute('aria-label', 'Notifications' + (n ? ', ' + n + ' unread' : ''));
    changed();
  }

  // Rebuilds the list, but never under a finger.
  function draw() {
    if (drag || document.querySelector('.news-row.moving')) { drawLater = true; return; }
    drawLater = false;
    var box = byId('news-list');
    var here = document.activeElement;
    var row = here && box.contains(here) ? here.closest('.news-row') : null;
    var focus = row && { id: row.getAttribute('data-id'), flip: here.classList.contains('news-flip') };
    box.textContent = '';
    box.classList.toggle('empty', !list.length);
    if (!list.length) {
      box.innerHTML = '<div class="news-empty"><strong>No notifications yet</strong><span>Each one sent to this phone will also show here.</span></div>';
      return;
    }
    var day = '';
    var ul;
    list.forEach(function (m) {
      var name = dayName(m.time);
      if (name !== day) {
        day = name;
        var head = document.createElement('h3');
        head.className = 'news-day';
        head.textContent = name;
        box.appendChild(head);
        ul = box.appendChild(document.createElement('ul'));
      }
      ul.appendChild(makeRow(m));
    });
    if (focus) {
      var again = box.querySelector('[data-id="' + focus.id + '"] ' + (focus.flip ? '.news-flip' : '.news-open'));
      if (again) again.focus({ preventScroll: true });
    }
  }

  function repaint(id) {
    var li = document.querySelector('.news-row[data-id="' + id + '"]');
    var m = find(id);
    if (li && m) paint(li, m);
    count();
  }

  // ---- The door --------------------------------------------------------------

  // say: a pull to refresh, so a failure is worth mentioning.
  async function refresh(say) {
    if (!send) return;
    var mine = turn;
    var before = marks;
    try {
      var reply = await send({ action: 'messages' });
      if (mine !== turn) return;
      if (!reply.ok) throw new Error('refused');
      // Something was marked while this was on its way, so it may be out of date.
      if (before !== marks) return refresh(say);
      var was = JSON.stringify(list);
      take(reply.messages);
      if (JSON.stringify(list) !== was) draw();
      if (say) note('');
      count();
    } catch (e) {
      if (say && mine === turn) note('Could not check. Pull down to try again.');
    }
  }

  // Changes at once and is saved behind it. The last of several quick changes wins.
  async function mark(id, read) {
    var m = find(id);
    if (m && isRead(m) === read) return;
    wanted[id] = read;
    marks++;
    note('');
    repaint(id);
    if (sending[id]) return;
    sending[id] = true;
    var mine = turn;
    try {
      while (Object.prototype.hasOwnProperty.call(wanted, id)) {
        var now = wanted[id];
        var reply = await send({ action: 'mark', id: id, read: now });
        if (mine !== turn) return;
        if (!reply.ok || reply.busy) throw new Error('refused');
        if (find(id)) find(id).read = now;
        if (wanted[id] === now) delete wanted[id];
      }
    } catch (e) {
      if (mine !== turn) return;
      delete wanted[id];
      if (m) note('Not saved. Check your connection and try again.');
    }
    marks++;
    delete sending[id];
    repaint(id);
  }

  // ---- Touch -----------------------------------------------------------------

  // Either way, and it always springs back. Past FAR it also switches.
  var FAR = 84;
  var box = byId('news-list');

  function slide(x) {
    drag.li.querySelector('.news-slide').style.transform = x ? 'translateX(' + x + 'px)' : '';
    drag.li.classList.toggle('far', Math.abs(x) >= FAR);
  }
  box.addEventListener('pointerdown', function (e) {
    dragEnded = 0;
    var li = e.target.closest('.news-row');
    if (drag || !li || !e.isPrimary || e.button) return;
    drag = { id: e.pointerId, li: li, x: e.clientX, y: e.clientY, on: false, by: 0 };
  });
  // On the whole page until the swipe is certain, in case a mouse leaves the row.
  addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var x = e.clientX - drag.x;
    var y = Math.abs(e.clientY - drag.y);
    if (!drag.on) {
      if (Math.abs(x) < 8 && y < 8) return;
      if (y > Math.abs(x)) { drag = null; if (drawLater) draw(); return; }
      drag.on = true;
      drag.li.classList.add('moving', 'held');
      try { drag.li.setPointerCapture(e.pointerId); } catch (x2) { /* already lifted */ }
    }
    // Slower past the mark, so it feels held.
    var far = Math.abs(x);
    drag.by = (x < 0 ? -1 : 1) * (far <= FAR ? far : Math.min(130, FAR + (far - FAR) * 0.3));
    slide(drag.by);
  });
  function letGo(e) {
    if (!drag || e.pointerId !== drag.id) return;
    var was = drag;
    if (was.on) {
      dragEnded = Date.now();
      was.li.classList.remove('held');
      slide(0);
    }
    drag = null;
    if (!was.on) { if (drawLater) draw(); return; }
    // The words behind it change only once they are covered again.
    setTimeout(function () {
      was.li.classList.remove('moving', 'far');
      var id = was.li.getAttribute('data-id');
      if (e.type === 'pointerup' && Math.abs(was.by) >= FAR && find(id)) mark(id, !isRead(find(id)));
      if (drawLater) draw();
    }, 210);
  }
  addEventListener('pointerup', letGo);
  addEventListener('pointercancel', letGo);

  box.addEventListener('click', function (e) {
    var button = e.target.closest('button');
    // The end of a swipe is not a tap.
    if (!button || Date.now() - dragEnded < 400) return;
    var m = find(button.closest('.news-row').getAttribute('data-id'));
    if (!m) return;
    if (button.classList.contains('news-flip')) { mark(m.id, !isRead(m)); return; }
    mark(m.id, true);
    openView(m.view);
  });

  window.stageMessages = {
    load: function (sender, messages, onChange, open) {
      turn++;
      send = sender; changed = onChange; openView = open;
      wanted = {}; sending = {};
      note('');
      take(messages);
      draw();
      count();
    },
    open: function () { note(''); draw(); },
    refresh: refresh,
    unread: unread,
    // The pushed one was tapped. It may be newer than the list.
    opened: function (id) {
      if (!send || !ID.test(String(id))) return;
      var known = !!find(id);
      mark(id, true).then(function () { if (!known) refresh(); });
    }
  };
})();
