// Payment pieces shared by Buy Now and Pick-up ("Collect payment").
import { h, money, plainNumber } from './util.js';

// Two big buttons: CASH / QRIS
export function methodButtons({ cashAllowed, cashAt, onPick, disabled = false }) {
  return h('div', { class: 'method-choice' },
    h('div', { class: 'method-row' },
      h('button', {
        class: 'method-btn method-cash',
        disabled: disabled || !cashAllowed,
        onclick: () => onPick('CASH'),
      }, 'CASH'),
      h('button', {
        class: 'method-btn method-qris',
        disabled,
        onclick: () => onPick('QRIS'),
      }, 'QRIS'),
    ),
    cashAllowed ? null : h('p', { class: 'note-cash-off' }, `Cash payments at ${cashAt || 'the cash desk'}`),
  );
}

const CASH_STEPS = [100000, 50000, 20000, 10000];

// Cash received: tap buttons, then show the change in very large numbers
export function cashPad({ due, received, onChange }) {
  const short = due - received;
  const change = received - due;
  return h('div', { class: 'cash-pad' },
    h('div', { class: 'due-line' }, h('span', null, 'To pay'), h('strong', null, money(due))),
    h('div', { class: 'cash-buttons' },
      h('button', { class: 'cash-btn cash-exact', onclick: () => onChange(due) }, 'Exact'),
      CASH_STEPS.map((step) => h('button', { class: 'cash-btn', onclick: () => onChange(received + step) }, `+${plainNumber(step)}`)),
      h('button', { class: 'cash-btn cash-clear', onclick: () => onChange(0) }, 'Clear'),
    ),
    h('div', { class: 'received-line' }, h('span', null, 'Received'), h('strong', null, money(received))),
    received === 0
      ? h('div', { class: 'change-box change-empty' }, 'Tap the notes you received')
      : short > 0
        ? h('div', { class: 'change-box change-short' },
            h('span', { class: 'change-label' }, 'Still needed'),
            h('span', { class: 'change-amount' }, money(short)))
        : h('div', { class: 'change-box change-ok' },
            h('span', { class: 'change-label' }, change === 0 ? 'No change' : 'Change'),
            h('span', { class: 'change-amount' }, money(change))),
  );
}

// QRIS: show the amount, and make staff confirm they saw the success screen
export function qrisPanel({ due, seen, reference, onSeen, onReference, inputId }) {
  return h('div', { class: 'qris-panel' },
    h('p', { class: 'qris-ask' }, 'Ask the buyer to scan the QRIS code and pay'),
    h('div', { class: 'qris-amount' }, money(due)),
    h('button', {
      class: 'tick-btn' + (seen ? ' is-on' : ''),
      'aria-pressed': seen ? 'true' : 'false',
      onclick: () => onSeen(!seen),
    }, h('span', { class: 'tick-box', 'aria-hidden': 'true' }, seen ? '✓' : ''), 'I saw the payment success screen'),
    h('label', { class: 'field field-short' },
      h('span', null, 'Last 4 digits of the transaction ID (optional)'),
      h('input', {
        id: inputId,
        type: 'text',
        inputmode: 'numeric',
        maxlength: '4',
        autocomplete: 'off',
        value: reference,
        oninput: (e) => onReference(e.target.value.replace(/\D/g, '').slice(0, 4)),
      }),
    ),
  );
}
