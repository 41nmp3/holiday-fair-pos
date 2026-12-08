// Pick-up: find a pre-order, check it, hand over the calendars.
// After a pick-up is confirmed, the app goes back to Buy Now after 3 s.
import { h, replaceContent, money, calendars, timeHM, dateTime, newRequestId, searchPreorders } from './util.js';
import * as store from './store.js';
import { methodButtons, cashPad, qrisPanel } from './payment.js';

export function createPickupView(app) {
  const root = h('section', { class: 'view view-pickup', 'aria-label': 'Pick-up' });
  const search = h('input', {
    id: 'pickup-search',
    class: 'search-input',
    type: 'search',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: 'Order ID, name or email',
    'aria-label': 'Search pre-orders by Order ID, name or email',
    oninput: () => { s.query = search.value; s.selected = null; s.mode = 'list'; render(); },
    onkeydown: (e) => {
      if (e.key === 'Enter') {
        const first = results()[0];
        if (first) open(first.order_id);
      }
      if (e.key === 'Escape') clearSearch();
    },
  });
  const body = h('div', { class: 'pickup-body' });
  root.append(
    h('div', { class: 'search-bar' },
      search,
      h('button', { class: 'btn btn-quiet', onclick: clearSearch }, 'Clear'),
    ),
    body,
  );

  let s = fresh();
  let doneTimer = null;

  function fresh() {
    return {
      query: '', selected: null, mode: 'list', // list | detail | pay | done
      qty: 0, receiver: 'customer', receiverName: '',
      method: null, received: 0, qrisSeen: false, qrisRef: '',
      requestId: null, payRequestId: null, busy: false, error: null,
      result: null, paidNote: null,
    };
  }

  function clearSearch() {
    clearTimeout(doneTimer);
    s = fresh();
    search.value = '';
    render();
    search.focus();
  }

  function results() {
    return searchPreorders(store.state.preorders, s.query);
  }

  function order() {
    return store.state.preorders.find((p) => p.order_id === s.selected) || null;
  }

  function open(orderId) {
    s.selected = orderId;
    s.mode = 'detail';
    s.error = null;
    s.paidNote = null;
    s.requestId = null;
    s.payRequestId = null;
    s.receiver = 'customer';
    s.receiverName = '';
    const p = order();
    s.qty = p ? Math.max(store.preorderStatus(p).left, 0) : 0;
    render();
  }

  function backToList() {
    s.mode = 'list';
    s.selected = null;
    s.error = null;
    render();
    search.focus();
  }

  // ---------- Pieces ----------
  function paymentLabel(p) {
    if (store.paidInAdvance(p)) return { text: 'Paid', cls: 'tag-done' };
    if (store.paymentAtFair(p.order_id)) return { text: 'Paid at the fair', cls: 'tag-done' };
    return { text: 'Payment not confirmed', cls: 'tag-warn' };
  }

  function pickupLabel(st) {
    if (st.left <= 0) return { text: 'All picked up', cls: 'tag-stop' };
    if (st.picked > 0) return { text: `${st.picked} of ${st.picked + st.left} picked up`, cls: 'tag-warn' };
    return { text: 'Not picked up', cls: 'tag-plain' };
  }

  function card(p) {
    const st = store.preorderStatus(p);
    const pay = paymentLabel(p);
    const pick = pickupLabel(st);
    return h('button', { class: 'order-card', onclick: () => open(p.order_id) },
      h('div', { class: 'order-card-main' },
        h('div', { class: 'order-id' }, p.order_id),
        h('div', { class: 'order-name' }, p.name),
        h('div', { class: 'tag-row' },
          h('span', { class: 'tag tag-plain' }, p.payment_method || 'Payment method not set'),
          h('span', { class: `tag ${pay.cls}` }, pay.text),
          h('span', { class: `tag ${pick.cls}` }, pick.text),
        ),
      ),
      h('div', { class: 'order-qty' }, h('strong', null, String(p.qty)), h('span', null, p.qty === 1 ? 'calendar' : 'calendars')),
    );
  }

  function viewList() {
    const q = s.query.trim();
    if (!q) {
      const waiting = store.ordersWaiting();
      return h('div', { class: 'empty-hint' },
        h('p', { class: 'lead' }, 'Type an Order ID (CAL-003, cal003 or just 3), part of a name, or an email.'),
        h('p', { class: 'muted' }, store.state.preorders.length
          ? `${waiting} of ${store.state.preorders.length} pre-orders still to pick up.`
          : 'No pre-orders yet. Aika imports them in Admin.'),
      );
    }
    const list = results();
    if (!list.length) {
      return h('div', { class: 'state-panel state-plain' },
        h('div', { class: 'state-big' }, 'Not found'),
        h('ol', { class: 'steps-list' },
          h('li', null, 'Check the spelling, or search by email or Order ID.'),
          h('li', null, 'Check the printed pre-order list.'),
          h('li', null, 'Still not found? Call Aika. Only Aika can add a pre-order.'),
        ),
      );
    }
    return h('div', { class: 'order-list' },
      list.length > 1 ? h('p', { class: 'muted' }, `${list.length} orders found`) : null,
      list.slice(0, 30).map(card),
    );
  }

  function historyList(p) {
    const rows = store.pickupsFor(p.order_id);
    if (!rows.length) return null;
    return h('table', { class: 'history' },
      h('thead', null, h('tr', null,
        h('th', null, 'When'), h('th', null, 'Copies'), h('th', null, 'Given to'),
        h('th', null, 'Staff'), h('th', null, 'Device'))),
      h('tbody', null, rows.map((k) => h('tr', null,
        h('td', null, dateTime(k.created_at)),
        h('td', null, String(k.qty)),
        h('td', null, k.receiver_type === 'proxy' ? `${k.receiver_name} (for the buyer)` : k.receiver_name || 'The buyer'),
        h('td', null, k.staff_name),
        h('td', null, k.device_name),
      ))),
    );
  }

  function orderHeader(p) {
    const pay = paymentLabel(p);
    return h('div', { class: 'detail-head' },
      h('div', null,
        h('div', { class: 'order-id' }, p.order_id),
        h('div', { class: 'detail-name' }, p.name),
        h('div', { class: 'tag-row' },
          h('span', { class: 'tag tag-plain' }, p.payment_method || 'Payment method not set'),
          h('span', { class: `tag ${pay.cls}` }, pay.text),
        ),
        p.notes ? h('p', { class: 'muted' }, `Note: ${p.notes}`) : null,
      ),
      h('div', { class: 'order-qty order-qty-xl' }, h('strong', null, String(p.qty)), h('span', null, 'ordered')),
    );
  }

  function viewDetail() {
    const p = order();
    if (!p) return viewList();
    const st = store.preorderStatus(p);
    const back = h('button', { class: 'btn btn-quiet', onclick: backToList }, 'Back to search');

    if (st.left <= 0) {
      return h('div', { class: 'state-panel state-stop state-full', role: 'alert' },
        h('div', { class: 'state-big' }, 'ALREADY PICKED UP'),
        h('p', { class: 'state-mid' }, `${p.order_id}, ${p.name}: all ${calendars(p.qty)} were handed over.`),
        h('p', null, 'Do not hand over calendars. Call Aika.'),
        historyList(p),
        h('button', { class: 'btn btn-on-color', onclick: backToList }, 'Back to search'),
      );
    }

    if (!st.paid) {
      const due = store.amountDue(p);
      return h('div', { class: 'detail' },
        orderHeader(p),
        h('div', { class: 'state-panel state-warn' },
          h('div', { class: 'state-big' }, 'Payment not confirmed'),
          h('dl', { class: 'summary summary-tight' },
            h('dt', null, 'Amount Check'), h('dd', null, p.amount_check || '(blank)'),
            h('dt', null, 'Paid'), h('dd', null, p.amount_paid == null ? '(blank)' : money(p.amount_paid)),
            h('dt', null, 'Billed'), h('dd', null, money(p.amount_billed ?? p.qty * store.price())),
            h('dt', null, 'To collect now'), h('dd', null, h('strong', null, money(due))),
          ),
          due > 0
            ? h('p', null, 'Collect the payment first. Then hand over the calendars.')
            : h('p', null, 'There is nothing to collect, but the payment is not confirmed. Call Aika.'),
        ),
        s.error ? h('div', { class: 'alert alert-stop', role: 'alert' }, s.error) : null,
        h('div', { class: 'nav-row' },
          back,
          due > 0 ? h('button', {
            class: 'btn btn-primary',
            onclick: () => { s.mode = 'pay'; s.method = null; s.received = 0; s.qrisSeen = false; s.qrisRef = ''; s.error = null; render(); },
          }, `Collect payment ${money(due)}`) : null,
        ),
      );
    }

    // Paid, copies left: choose how many and who collects
    if (s.qty > st.left || s.qty < 1) s.qty = st.left;
    const confirmBtn = h('button', {
      class: 'btn btn-done btn-xl',
      disabled: s.busy || (s.receiver === 'proxy' && !s.receiverName.trim()),
      onclick: confirmPickup,
    }, s.busy ? 'Saving…' : `Confirm: hand ${calendars(s.qty)}`);

    return h('div', { class: 'detail' },
      orderHeader(p),
      s.paidNote ? h('div', { class: 'alert alert-done' }, s.paidNote) : null,
      st.picked > 0
        ? h('div', { class: 'state-panel state-warn' },
            h('div', { class: 'state-mid' }, `${st.picked} already picked up. ${calendars(st.left)} left.`),
            historyList(p))
        : null,
      h('div', { class: 'pick-form' },
      h('div', { class: 'field' },
        h('span', null, 'Calendars to hand over now'),
        h('div', { class: 'qty-row qty-row-sm' },
          h('button', { class: 'qty-btn', 'aria-label': 'One fewer', disabled: s.qty <= 1, onclick: () => { s.qty -= 1; render(); } }, '−'),
          h('output', { class: 'qty-value' }, String(s.qty)),
          h('button', { class: 'qty-btn', 'aria-label': 'One more', disabled: s.qty >= st.left, onclick: () => { s.qty += 1; render(); } }, '+'),
          h('span', { class: 'muted' }, `of ${st.left} left`),
        ),
      ),
      h('div', { class: 'field' },
        h('span', null, 'Who is collecting?'),
        h('div', { class: 'chip-row' },
          h('button', {
            class: 'chip chip-wide' + (s.receiver === 'customer' ? ' is-on' : ''),
            'aria-pressed': s.receiver === 'customer' ? 'true' : 'false',
            onclick: () => { s.receiver = 'customer'; render(); },
          }, `${p.name} (the buyer)`),
          h('button', {
            class: 'chip chip-wide' + (s.receiver === 'proxy' ? ' is-on' : ''),
            'aria-pressed': s.receiver === 'proxy' ? 'true' : 'false',
            onclick: () => { s.receiver = 'proxy'; render(); document.getElementById('pickup-proxy')?.focus(); },
          }, 'Someone else'),
        ),
      ),
      ),
      s.receiver === 'proxy'
        ? h('label', { class: 'field' },
            h('span', null, 'Name of the person collecting ', h('em', { class: 'req' }, '(required)')),
            h('input', {
              id: 'pickup-proxy', type: 'text', autocomplete: 'off', value: s.receiverName,
              oninput: (e) => { s.receiverName = e.target.value; confirmBtn.disabled = s.busy || !s.receiverName.trim(); },
            }))
        : null,
      s.error ? h('div', { class: 'alert alert-stop', role: 'alert' }, s.error) : null,
      h('div', { class: 'nav-row' }, back, confirmBtn),
    );
  }

  function viewPay() {
    const p = order();
    if (!p) return viewList();
    const due = store.amountDue(p);
    const device = app.device();
    const ready = s.method === 'CASH' ? s.received >= due : s.method === 'QRIS' && s.qrisSeen;
    return h('div', { class: 'detail' },
      orderHeader(p),
      h('h2', { class: 'step-title' }, `Collect payment for ${p.order_id}`),
      !s.method
        ? [
            h('div', { class: 'total-line' }, h('span', null, 'To collect'), h('strong', null, money(due))),
            methodButtons({
              cashAllowed: device.cashOn !== false,
              cashAt: device.cashAt,
              onPick: (m) => { s.method = m; s.received = 0; s.qrisSeen = false; render(); },
            }),
          ]
        : s.method === 'CASH'
          ? cashPad({ due, received: s.received, onChange: (v) => { s.received = v; render(); } })
          : qrisPanel({
              due, seen: s.qrisSeen, reference: s.qrisRef, inputId: 'pickup-qris-ref',
              onSeen: (v) => { s.qrisSeen = v; render(); },
              onReference: (v) => { s.qrisRef = v; },
            }),
      s.error ? h('div', { class: 'alert alert-stop', role: 'alert' }, s.error) : null,
      h('div', { class: 'nav-row' },
        h('button', {
          class: 'btn btn-quiet', disabled: s.busy,
          onclick: () => { if (s.method) { s.method = null; } else { s.mode = 'detail'; } s.error = null; render(); },
        }, 'Back'),
        s.method ? h('button', { class: 'btn btn-done', disabled: !ready || s.busy, onclick: () => recordPayment(due) },
          s.busy ? 'Saving…' : 'Payment received') : null,
      ),
    );
  }

  function viewDone() {
    const r = s.result;
    return h('div', { class: 'state-panel state-done state-full', role: 'status' },
      h('div', { class: 'state-big' }, `Done – hand ${calendars(r.qty)}`),
      h('div', { class: 'state-mid' }, `${r.preorder_id}, to ${r.receiver_type === 'proxy' ? `${r.receiver_name} (for the buyer)` : r.receiver_name}`),
      r.left_after > 0 ? h('p', null, `${calendars(r.left_after)} still to pick up later.`) : null,
      r.is_test ? h('p', null, 'Test pick-up (TEST MODE)') : null,
      h('button', { class: 'btn btn-on-color', onclick: () => { finish(); } }, 'Back to Buy Now'),
    );
  }

  // ---------- Saving ----------
  async function recordPayment(due) {
    if (s.busy) return;
    const p = order();
    const device = app.device();
    s.busy = true;
    s.error = null;
    if (!s.payRequestId) s.payRequestId = newRequestId();
    render();
    try {
      const sale = await store.teamRpc('record_sale', {
        p_client_ref: s.payRequestId,
        p_qty: p.qty,
        p_method: s.method,
        p_staff: device.staff,
        p_device: device.name,
        p_cash_received: s.method === 'CASH' ? s.received : null,
        p_donation: 0,
        p_qris_ref: s.method === 'QRIS' ? (s.qrisRef || null) : null,
        p_preorder_id: p.order_id,
      });
      // Show it as paid right away, even before the data reload finishes
      if (!store.state.sales.some((x) => x.id === sale.id)) store.state.sales.push(sale);
      s.busy = false;
      s.mode = 'detail';
      s.paidNote = `Payment recorded: ${sale.receipt_no}, ${sale.method} ${money(sale.amount)}`
        + (sale.method === 'CASH' && Number(sale.change_given) > 0 ? `. Give change ${money(sale.change_given)}.` : '.');
      render();
    } catch (error) {
      s.busy = false;
      s.error = error.network
        ? 'Not saved: no connection. Check the internet, then tap Payment received again. (It will not be recorded twice.)'
        : `Not saved: ${error.message}`;
      render();
    }
  }

  async function confirmPickup() {
    if (s.busy) return;
    const p = order();
    const device = app.device();
    if (!device.staff) { app.openStaffPicker(); return; }
    s.busy = true;
    s.error = null;
    if (!s.requestId) s.requestId = newRequestId();
    render();
    try {
      const result = await store.teamRpc('record_pickup', {
        p_client_ref: s.requestId,
        p_preorder_id: p.order_id,
        p_qty: s.qty,
        p_receiver_type: s.receiver,
        p_staff: device.staff,
        p_device: device.name,
        p_receiver_name: s.receiver === 'proxy' ? s.receiverName.trim() : null,
      });
      if (!store.state.pickups.some((x) => x.id === result.id)) store.state.pickups.push(result);
      s.busy = false;
      s.result = result;
      s.mode = 'done';
      render();
      doneTimer = setTimeout(finish, 3000);
    } catch (error) {
      s.busy = false;
      s.error = error.network
        ? 'Not saved: no connection. Check the internet, then tap Confirm again. (It will not be recorded twice.)'
        : `Not saved: ${error.message}`;
      render();
    }
  }

  function finish() {
    clearTimeout(doneTimer);
    s = fresh();
    search.value = '';
    render();
    app.switchTab('buy');
  }

  // ---------- Drawing ----------
  function render() {
    let view;
    if (s.mode === 'detail') view = viewDetail();
    else if (s.mode === 'pay') view = viewPay();
    else if (s.mode === 'done') view = viewDone();
    else view = viewList();
    replaceContent(body, view);
  }

  return {
    el: root,
    render,
    refresh() {
      if (!s.busy) render();
    },
    onShow() {
      render();
      if (s.mode === 'list') {
        search.focus();
        search.select();
      }
    },
    isBusy() { return s.mode === 'pay' || (s.mode === 'detail' && s.busy); },
  };
}
