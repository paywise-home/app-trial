// Notifications in the menu: turning them on, keeping the sign-up current, the
// switch for each type, and asking for a test.
(function () {
  'use strict';
  var TYPES = ['thursday', 'overdue', 'topup'];
  var send;
  var publicKey;
  var status = '';     // the door's word for this phone
  var types = {};
  var wanted = null;   // switches tapped and not yet saved
  var saving = false;
  var state = 'checking';
  var permission = '';
  var turn = 0;        // only the newest check may draw
  var changed = function () {};

  function byId(id) { return document.getElementById(id); }
  function note(text) { byId('notify-note').textContent = text || ''; }
  function switches() { return document.querySelectorAll('#menu .switch'); }
  function supported() { return 'Notification' in window && 'PushManager' in window && 'serviceWorker' in navigator; }

  // One of: checking, on, unconfirmed, off, stopped, blocked, none, unknown.
  function draw(next) {
    state = next;
    document.querySelectorAll('#menu [data-when]').forEach(function (el) {
      el.hidden = el.getAttribute('data-when').split(' ').indexOf(state) < 0;
    });
    switches().forEach(function (s) { s.setAttribute('aria-checked', String((wanted || types)[s.getAttribute('data-type')] === true)); });
    changed(state === 'stopped');
  }
  // Only the status card says so; the switches and buttons stay put.
  function showChecking() {
    document.querySelectorAll('#notify-status .status').forEach(function (el) { el.hidden = el.getAttribute('data-when') !== 'checking'; });
  }
  function take(notifications) {
    if (!notifications) return;
    status = notifications.status;
    TYPES.forEach(function (t) { types[t] = !!(notifications.types && notifications.types[t] === true); });
  }
  function drawStatus() {
    draw(status === 'Off' ? 'off' : status === 'Stopped' ? 'stopped' : status === 'Not confirmed' ? 'unconfirmed' : 'on');
  }
  function bytes(base64Url) {
    var plain = atob(base64Url.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(plain, function (c) { return c.charCodeAt(0); });
  }

  async function register(subscription, turnOn) {
    var reply = await send({ action: 'subscribe', subscription: subscription.toJSON(), turnOn: turnOn });
    if (!reply.ok || reply.busy) throw new Error('refused');
    take(reply.notifications);
  }

  // Each time the app opens or comes back: check the sign-up and renew it.
  // quiet: leaves what is showing until there is an answer.
  // fresh: a pull to refresh, so the door is asked even if it last said Stopped.
  async function check(quiet, fresh) {
    var mine = ++turn;
    var show = function (next) { if (mine === turn) { if (next) draw(next); else drawStatus(); } };
    if (!quiet) show('checking');
    if (!quiet || fresh) note('');
    if (fresh) showChecking();
    if (!supported()) return show('none');
    permission = Notification.permission;
    try {
      // Fetched ahead, so a tap can sign up without waiting on the door.
      var reply = await send({ action: 'pushKey' });
      if (!reply.ok) return show('unknown');
      publicKey = reply.publicKey;
      if (permission === 'denied') return show('blocked');
      if (status === 'Stopped' && !fresh) return show('stopped');
      var worker = await navigator.serviceWorker.ready;
      var current = await worker.pushManager.getSubscription();
      if (mine !== turn) return;
      if (current && permission === 'granted') {
        await register(current, false);
        return show();
      }
      // The door still counts on a sign-up this phone has lost.
      show(status === 'Off' || !status ? 'off' : 'stopped');
    } catch (e) {
      if (!quiet) show('unknown');
      else if (mine === turn) {
        draw(state);
        if (fresh) note('Could not check. Pull down to try again.');
      }
    }
  }

  // True when notifications are on. Asked first, straight from the tap, as the
  // iPhone requires.
  async function turnOn() {
    if (!supported()) return false;
    var before = state;
    var button = byId('notify-on');
    turn++;
    var words = button.textContent;
    button.disabled = true;
    note('');
    try {
      permission = await Notification.requestPermission();
      if (permission === 'denied') { draw('blocked'); return false; }
      if (permission !== 'granted') { draw(before); note('Not turned on. Tap Allow when the phone asks.'); return false; }
      button.textContent = 'Turning on...';
      if (!publicKey) publicKey = (await send({ action: 'pushKey' })).publicKey;
      var worker = await navigator.serviceWorker.ready;
      var current = await worker.pushManager.getSubscription();
      // A stopped sign-up may be dead, so it is replaced.
      if (current && before === 'stopped') { await current.unsubscribe(); current = null; }
      await register(current || await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) }), true);
      note('');
      drawStatus();
      return true;
    } catch (e) {
      draw(before);
      note('Could not turn them on. Check your connection and try again.');
      return false;
    } finally {
      button.textContent = words;
      button.disabled = false;
    }
  }

  // The switch moves at once and the saving happens behind it. Taps made while
  // one save is on its way go together in the next.
  function flip(button) {
    var name = button.getAttribute('data-type');
    var want = {};
    TYPES.forEach(function (t) { want[t] = (wanted || types)[t] === true; });
    want[name] = !want[name];
    wanted = want;
    note('');
    button.setAttribute('aria-checked', String(want[name]));
    if (!saving) save();
  }

  async function save() {
    saving = true;
    try {
      while (wanted) {
        var sending = wanted;
        var reply = await send({ action: 'notifications', types: sending });
        if (!reply.ok || reply.busy) throw new Error('refused');
        take(reply.notifications);
        if (wanted === sending) wanted = null;
      }
      drawStatus();
      if (state === 'off') byId('drawer').focus({ preventScroll: true });
    } catch (e) {
      wanted = null;
      draw(state);
      note('Not saved. Check your connection and try again.');
    }
    saving = false;
  }

  async function test() {
    var button = byId('notify-test');
    button.disabled = true;
    note('On its way. Lock the phone and wait 20 seconds.');
    try {
      var reply = await send({ action: 'testPush' });
      if (reply.status === 404 || reply.status === 410) { status = 'Stopped'; draw('stopped'); note(''); }
      else note(reply.ok && reply.status >= 200 && reply.status < 300 ? 'Test sent.' : 'Not sent. Try again.');
    } catch (e) {
      note('No reply. See whether it arrived.');
    }
    button.disabled = false;
  }

  byId('notify-on').addEventListener('click', turnOn);
  byId('notify-test').addEventListener('click', test);
  switches().forEach(function (s) { s.addEventListener('click', function () { flip(s); }); });
  // Back from the phone's own settings.
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && send && supported() && Notification.permission !== permission) check();
  });

  window.stageNotifications = {
    load: function (sender, notifications, onChange) { send = sender; changed = onChange; status = ''; types = {}; wanted = null; take(notifications); check(); },
    again: function () { if (send && !byId('notify-on').disabled && !byId('notify-test').disabled) check(true); },
    refresh: function () {
      if (!send || byId('notify-on').disabled || byId('notify-test').disabled) return Promise.resolve();
      return check(true, true);
    },
    turnOn: turnOn,
    stopped: function () { return state === 'stopped'; }
  };
})();
