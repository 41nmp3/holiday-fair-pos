// Buy Now: walk-up sale in a few taps.
// Copies & method -> Payment -> Buyer -> Confirm -> Done (back to start after 3 s)
import { h, replaceContent, money, calendars, timeHM, newRequestId } from './util.js';
import * as store from './store.js';
import { methodButtons, cashPad, qrisPanel } from './payment.js';

const BUYER_TYPES = ['Parent', 'Student', 'Staff', 'Other'];
const STEPS = [
  { key: 'qty', label: 'Copies & method' },
  { key: 'pay', label: 'Payment' },
  { key: 'buyer', label: 'Buyer' },
  { key: 'confirm', label: 'Confirm' },
];

export function createBuyView(app) {
  const root = h('section', { class: 'view view-buy', 'aria-label': 'Buy Now' });
  const main = h('div', { class: 'buy-main' });
  const side = h('aside', { class: 'recent', 'aria-label': 'Recent at this device' });
  root.append(main, side);

  let s = fresh();
  let doneTimer = null;

  function fresh() {
    return {
      step: 'qty', qty: 1, method: null,
      received: 0, qrisSeen: false, qrisRef: '',
      name: '', email: '', type: null, later: false,
      requestId: null, busy: false, error: null, result: null,
    };
  }

  function reset() {
    clearTimeout(doneTimer);
    s = fresh();
    render();
  }

  function go(step) {
    s.step = step;
    s.error = null;
    // Back at the start means a new sale: never reuse the previous request id
    if (step === 'qty') s.requestId = null;
    render();
  }

  function total() {
    return s.qty * store.price();
  }

  // ---------- Steps ----------
  function stepper() {
    const index = STEPS.findIndex((x) => x.key === s.step);
    return h('ol', { class: 'stepper' },
      STEPS.map((x, i) => h('li', {
        class: i === index ? 'is-current' : i < index ? 'is-done' : '',
        'aria-current': i === index ? 'step' : null,
      }, h('span', { class: 'step-num' }, String(i + 1)), x.label)),
    );
  }

  function viewQty() {
    const left = store.walkupRemaining();
    if (s.qty > left) s.qty = Math.max(1, left);
    const soldOut = left <= 0;
    const device = app.device();
    return [
      h('h2', { class: 'step-title' }, 'How many calendars?'),
      soldOut
        ? h('div', { class: 'state-panel state-stop' },
            h('div', { class: 'state-big' }, 'SOLD OUT'),
            h('p', null, 'No calendars are left for walk-up sale. Pre-order pick-ups still work.'))
        : h('div', { class: 'qty-total' },
            h('div', { class: 'qty-row' },
              h('button', {
                class: 'qty-btn', 'aria-label': 'One fewer',
                disabled: s.qty <= 1,
                onclick: () => { s.qty -= 1; render(); },
              }, '−'),
              h('output', { class: 'qty-value', 'aria-live': 'polite' }, String(s.qty)),
              h('button', {
                class: 'qty-btn', 'aria-label': 'One more',
                disabled: s.qty >= left,
                onclick: () => { s.qty += 1; render(); },
              }, '+'),
            ),
            h('div', { class: 'total-block' },
              h('span', null, 'Total'),
              h('strong', null, money(total())),
              h('small', { class: 'muted' }, `${left} left for walk-up sale`),
            ),
          ),
      soldOut ? null : methodButtons({
        cashAllowed: device.cashOn !== false,
        cashAt: device.cashAt,
        onPick: (method) => {
          s.method = method;
          s.received = 0;
          s.qrisSeen = false;
          go('pay');
        },
      }),
    ];
  }

  function viewPay() {
    const due = total();
    const ok = s.method === 'CASH' ? s.received >= due : s.qrisSeen;
    return [
      h('h2', { class: 'step-title' }, s.method === 'CASH' ? 'Cash payment' : 'QRIS payment',
        h('span', { class: 'step-sub' }, ` for ${calendars(s.qty)}`)),
      s.method === 'CASH'
        ? cashPad({ due, received: s.received, onChange: (v) => { s.received = v; render(); } })
        : qrisPanel({
            due, seen: s.qrisSeen, reference: s.qrisRef, inputId: 'buy-qris-ref',
            onSeen: (v) => { s.qrisSeen = v; render(); },
            onReference: (v) => { s.qrisRef = v; },
          }),
      h('div', { class: 'nav-row' },
        h('button', { class: 'btn btn-quiet', onclick: () => go('qty') }, 'Back'),
        h('button', { class: 'btn btn-primary', disabled: !ok, onclick: () => go('buyer') }, 'Next'),
      ),
    ];
  }

  function viewBuyer() {
    const nextBtn = h('button', {
      class: 'btn btn-primary',
      disabled: !s.name.trim(),
      onclick: () => { s.later = false; go('confirm'); },
    }, 'Next');
    const view = [
      h('h2', { class: 'step-title' }, 'Buyer details'),
      h('p', { class: 'muted' }, 'You can turn the screen to the buyer and let them type.'),
      h('label', { class: 'field' },
        h('span', null, 'Name ', h('em', { class: 'req' }, '(required)')),
        h('input', {
          id: 'buy-name', type: 'text', autocomplete: 'off', value: s.name,
          oninput: (e) => { s.name = e.target.value; nextBtn.disabled = !s.name.trim(); },
          onkeydown: (e) => { if (e.key === 'Enter' && s.name.trim()) { s.later = false; go('confirm'); } },
        }),
      ),
      h('label', { class: 'field' },
        h('span', null, 'Email (optional)'),
        h('input', {
          id: 'buy-email', type: 'email', autocomplete: 'off', value: s.email,
          oninput: (e) => { s.email = e.target.value; },
        }),
      ),
      h('div', { class: 'field' },
        h('span', null, 'Buyer is a (optional)'),
        h('div', { class: 'chip-row' },
          BUYER_TYPES.map((t) => h('button', {
            class: 'chip' + (s.type === t ? ' is-on' : ''),
            'aria-pressed': s.type === t ? 'true' : 'false',
            onclick: () => { s.type = s.type === t ? null : t; render(); },
          }, t)),
        ),
      ),
      h('div', { class: 'nav-row' },
        h('button', { class: 'btn btn-quiet', onclick: () => go('pay') }, 'Back'),
        h('button', { class: 'btn btn-secondary', onclick: () => { s.later = true; go('confirm'); } }, 'Add details later'),
        nextBtn,
      ),
    ];
    return view;
  }

  function viewConfirm() {
    const due = total();
    const rows = [
      ['Calendars', String(s.qty)],
      ['Payment', s.method],
      ...(s.method === 'CASH'
        ? [['Received', money(s.received)], ['Change', money(s.received - due)]]
        : [['QRIS reference', s.qrisRef ? `…${s.qrisRef}` : 'Not entered']]),
      ['Name', s.later && !s.name.trim() ? 'Add details later' : s.name.trim()],
      ['Email', s.email.trim() || '—'],
      ['Buyer is a', s.type || '—'],
    ];
    if (s.later) rows.push(['Details', 'Marked to complete later']);
    return [
      h('h2', { class: 'step-title' }, 'Check and complete'),
      h('dl', { class: 'summary' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      h('div', { class: 'total-line' }, h('span', null, 'Total'), h('strong', null, money(due))),
      s.error ? h('div', { class: 'alert alert-stop', role: 'alert' }, s.error) : null,
      h('div', { class: 'nav-row' },
        h('button', { class: 'btn btn-quiet', disabled: s.busy, onclick: () => go('buyer') }, 'Back'),
        h('button', { class: 'btn btn-done btn-xl', disabled: s.busy, onclick: complete },
          s.busy ? 'Saving…' : 'Complete'),
      ),
    ];
  }

  function viewDone() {
    const r = s.result;
    return h('div', { class: 'state-panel state-done state-full', role: 'status' },
      h('div', { class: 'receipt-no' }, r.receipt_no),
      h('div', { class: 'state-big' }, `Hand ${calendars(r.qty)}`),
      r.method === 'CASH' && Number(r.change_given) > 0
        ? h('div', { class: 'state-mid' }, `Give change ${money(r.change_given)}`)
        : null,
      r.is_test ? h('p', null, 'Test sale (TEST MODE)') : null,
      h('button', { class: 'btn btn-on-color', onclick: reset }, 'Start the next sale now'),
    );
  }

  async function complete() {
    if (s.busy) return;
    const device = app.device();
    if (!device.staff) { app.openStaffPicker(); return; }
    s.busy = true;
    s.error = null;
    if (!s.requestId) s.requestId = newRequestId();
    render();
    try {
      const result = await store.teamRpc('record_sale', {
        p_client_ref: s.requestId,
        p_qty: s.qty,
        p_method: s.method,
        p_staff: device.staff,
        p_device: device.name,
        p_cash_received: s.method === 'CASH' ? s.received : null,
        p_donation: 0,
        p_buyer_name: s.name.trim() || null,
        p_buyer_email: s.email.trim() || null,
        p_buyer_type: s.type,
        p_details_later: s.later,
        p_qris_ref: s.method === 'QRIS' ? (s.qrisRef || null) : null,
        p_preorder_id: null,
      });
      s.busy = false;
      s.result = result;
      s.step = 'done';
      render();
      doneTimer = setTimeout(reset, 3000);
    } catch (error) {
      s.busy = false;
      s.error = error.network
        ? 'Not saved: no connection. Check the internet, then tap Complete again. (It will not be recorded twice.)'
        : `Not saved: ${error.message}`;
      render();
    }
  }

  // ---------- Recent at this device ----------
  function renderSide() {
    const device = app.device();
    const mine = [
      ...state().sales.filter((x) => x.device_name === device.name).map((x) => ({ type: 'sale', at: x.created_at, row: x })),
      ...state().pickups.filter((x) => x.device_name === device.name).map((x) => ({ type: 'pickup', at: x.created_at, row: x })),
    ]
      .filter((x) => !x.row.is_test || store.isTestMode())
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
      .slice(0, 5);

    replaceContent(side,
      h('h2', { class: 'side-title' }, `Recent at ${device.name || 'this device'}`),
      mine.length === 0
        ? h('p', { class: 'muted' }, 'Sales and pick-ups made here will show up here.')
        : h('ul', { class: 'recent-list' }, mine.map(recentItem)),
    );
  }

  function recentItem({ type, row }) {
    const voided = row.voided;
    const title = type === 'sale'
      ? (row.kind === 'preorder_payment' ? `${row.receipt_no} payment ${row.preorder_id}` : row.receipt_no)
      : `Pick-up ${row.preorder_id}`;
    const detail = type === 'sale'
      ? `${calendars(row.qty)}, ${row.method} ${money(row.amount)}`
      : `${calendars(row.qty)} to ${row.receiver_type === 'proxy' ? row.receiver_name : 'the customer'}`;
    return h('li', { class: 'recent-item' + (voided ? ' is-void' : '') },
      h('div', { class: 'recent-top' },
        h('strong', null, title),
        h('span', { class: 'muted' }, timeHM(row.created_at)),
      ),
      h('div', null, detail),
      h('div', { class: 'muted small' },
        row.staff_name,
        type === 'sale' && row.details_later ? ', details later' : '',
        row.is_test ? ', test' : '',
        voided ? `, VOID: ${row.void_reason || ''}` : ''),
    );
  }

  function state() {
    return store.state;
  }

  // ---------- Drawing ----------
  function render() {
    let body;
    if (s.step === 'qty') body = viewQty();
    else if (s.step === 'pay') body = viewPay();
    else if (s.step === 'buyer') body = viewBuyer();
    else if (s.step === 'confirm') body = viewConfirm();
    else body = viewDone();
    replaceContent(main, s.step === 'done' ? null : stepper(), h('div', { class: 'step-body' }, body));
    if (s.step === 'buyer' && !main.contains(document.activeElement)) {
      document.getElementById('buy-name')?.focus();
    }
    renderSide();
  }

  return {
    el: root,
    render,
    // New data arrived from another device
    refresh() {
      if (s.step === 'qty' || s.step === 'done') render();
      else renderSide();
    },
    onShow() { render(); },
    isBusy() { return s.step !== 'qty' && s.step !== 'done'; },
  };
}
