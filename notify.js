// Turning notifications on, keeping the sign-up current and asking for a test.
(function () {
  'use strict';
  var WAS_ON = 'trialApp.notify';
  var send;
  var publicKey;
  var taps = 0;

  function byId(id) { return document.getElementById(id); }

  function show(text, canTurnOn, canTest) {
    byId('notify-state').textContent = text;
    byId('notify-on').hidden = !canTurnOn;
    byId('notify-test').hidden = !canTest;
  }

  function bytes(base64Url) {
    var plain = atob(base64Url.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(plain, function (c) { return c.charCodeAt(0); });
  }

  async function register(subscription) {
    var reply = await send({ action: 'subscribe', subscription: subscription.toJSON() });
    if (!reply.ok) throw new Error('refused');
    localStorage.setItem(WAS_ON, '1');
    show('Notifications are on.', false, true);
  }

  async function subscribe() {
    var worker = await navigator.serviceWorker.ready;
    var current = await worker.pushManager.getSubscription();
    return current || worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
  }

  // Each time the app opens: check the sign-up, renew it, and say if it was lost.
  async function check() {
    if (!('Notification' in window) || !('PushManager' in window)) return show('This phone cannot do notifications here.', false, false);
    try {
      // Fetched ahead, so the tap below can sign up without waiting on the door.
      var reply = await send({ action: 'pushKey' });
      if (!reply.ok) return show('The door refused notifications.', false, false);
      publicKey = reply.publicKey;
      if (Notification.permission === 'denied') return show('Notifications are blocked in the phone settings.', false, false);
      var wasOn = localStorage.getItem(WAS_ON) === '1';
      var worker = await navigator.serviceWorker.ready;
      var current = await worker.pushManager.getSubscription();
      if (current && Notification.permission === 'granted') return register(current);
      show(wasOn ? 'The notification sign-up was lost. Turn it on again.' : 'Notifications are off.', true, false);
    } catch (e) {
      show('Could not check notifications.', false, false);
    }
  }

  async function turnOn() {
    // Asked first, straight from the tap, as the iPhone requires.
    var permission = await Notification.requestPermission();
    if (permission !== 'granted') return show('Not allowed.', true, false);
    show('Turning on...', false, false);
    try {
      await register(await subscribe());
    } catch (e) {
      show('Could not turn them on: ' + e.name + '.', true, false);
    }
  }

  async function test(event) {
    // What set this off, to trace tests nobody remembers asking for.
    taps += 1;
    var tap = {
      id: Math.random().toString(36).slice(2, 10),
      n: taps,
      by: event.pointerType || '',
      down: Math.round(100 * event.clientY / window.innerHeight)
    };
    show('Sending in 20 seconds. Close the app or lock the phone now.', false, false);
    try {
      var reply = await send({ action: 'testPush', tap: tap });
      var accepted = reply.ok && reply.status >= 200 && reply.status < 300;
      show(accepted ? 'Sent. The push service accepted it.' : 'Not sent' + (reply.ok ? ' (' + reply.status + ').' : '.'), false, true);
    } catch (e) {
      show('No reply. See whether it arrived.', false, true);
    }
  }

  byId('notify-on').addEventListener('click', turnOn);
  byId('notify-test').addEventListener('click', test);

  window.trialNotify = {
    load: function (sender) {
      send = sender;
      byId('notify-card').hidden = false;
      show('Checking notifications...', false, false);
      check();
    },
    hide: function () { byId('notify-card').hidden = true; }
  };
})();
