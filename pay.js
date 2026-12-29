// The payment list. Everything from the door is shown as text, never as markup.
(function () {
  'use strict';
  var send;

  function byId(id) { return document.getElementById(id); }
  function say(text) { byId('pay-state').textContent = text; }

  function draw(list) {
    byId('payments').textContent = '';
    list.forEach(function (p) {
      var li = document.createElement('li');
      var text = document.createElement('span');
      text.textContent = p.due + ', ' + p.merchant + ', part ' + p.installmentNo;
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Pay $' + Number(p.remaining).toFixed(2);
      button.addEventListener('click', function () { pay(p, button); });
      li.append(text, button);
      byId('payments').append(li);
    });
    // In the list, so it never covers the result of the last save.
    if (!list.length) {
      var none = document.createElement('li');
      none.textContent = 'Nothing left to pay.';
      byId('payments').append(none);
    }
  }

  async function refresh() {
    try {
      var reply = await send({ action: 'payments' });
      if (!reply.ok) return say('The door refused the list.');
      draw(reply.payments);
    } catch (e) {
      say('Could not reach the door.');
    }
  }

  async function pay(p, button) {
    button.disabled = true;
    say('Saving...');
    var started = Date.now();
    try {
      var reply = await send({ action: 'pay', orderNo: p.orderNo, installmentNo: p.installmentNo, amount: p.remaining });
      var seconds = ((Date.now() - started) / 1000).toFixed(1);
      if (!reply.ok) say('The door refused the save.');
      else say((reply.result.success ? 'Recorded ' + p.merchant + '.' : reply.result.message) + ' (' + seconds + ' s)');
    } catch (e) {
      say('No reply. Refresh before trying again.');
    }
    await refresh();
  }

  byId('pay-refresh').addEventListener('click', function () { say(''); refresh(); });

  window.trialPayments = {
    load: function (sender) {
      send = sender;
      byId('payments-card').hidden = false;
      refresh();
    },
    hide: function () { byId('payments-card').hidden = true; }
  };
})();
