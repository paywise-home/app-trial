// Linking this phone to the door. The phone makes its own key; it only ever
// travels in the body of a request.
(function () {
  'use strict';
  var STORE_KEY = 'trialApp.link';
  var SETUP = /^([A-Za-z0-9_-]{20,120})\.([A-Za-z0-9]{8})$/;

  function byId(id) { return document.getElementById(id); }

  function base64Url(bytes) {
    return btoa(String.fromCharCode.apply(null, bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function saved() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { return null; }
  }

  // The door's address is built here, so a setup line can only ever point at Apps Script.
  async function ask(door, message) {
    var response = await fetch('https://script.google.com/macros/s/' + door + '/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(message),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store'
    });
    return response.json();
  }

  function show(text, linked) {
    byId('link-state').textContent = text;
    byId('link-form').hidden = linked;
    byId('forget').hidden = !linked;
  }

  async function check() {
    var link = saved();
    window.trialPayments.hide();
    window.trialNotify.hide();
    if (!link) return show('This phone is not linked.', false);
    show('Checking the link...', true);
    var started = Date.now();
    try {
      var reply = await ask(link.door, { action: 'hello', key: link.key });
      var seconds = ((Date.now() - started) / 1000).toFixed(1);
      // The key is kept when refused: the door says the same thing when it is only busy.
      show(reply.ok ? 'Linked as ' + reply.person + ' (' + reply.phone + '). Checked in ' + seconds + ' s.'
        : 'The door refused this phone.', true);
      if (reply.ok) {
        var send = function (message) {
          message.key = link.key;
          return ask(link.door, message);
        };
        window.trialPayments.load(send);
        window.trialNotify.load(send);
      }
    } catch (e) {
      show('Could not reach the door.', true);
    }
  }

  async function link(event) {
    event.preventDefault();
    var match = SETUP.exec(byId('setup').value.trim());
    if (!match) return show('That is not a setup line.', false);
    var button = byId('link-form').querySelector('button');
    button.disabled = true;
    show('Linking...', false);
    var key = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    try {
      var reply = await ask(match[1], { action: 'link', code: match[2], key: key, phone: byId('name').value });
      if (!reply.ok) return show('Not linked. Get a new setup line and try again.', false);
      localStorage.setItem(STORE_KEY, JSON.stringify({ door: match[1], key: key }));
      byId('setup').value = '';
      await check();
    } catch (e) {
      show('Could not reach the door.', false);
    } finally {
      button.disabled = false;
    }
  }

  window.trialLink = {
    start: function () {
      byId('link').hidden = false;
      byId('link-form').addEventListener('submit', link);
      byId('forget').addEventListener('click', function () {
        localStorage.removeItem(STORE_KEY);
        check();
      });
      check();
    }
  };
})();
