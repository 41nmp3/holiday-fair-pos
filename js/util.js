// Small helpers with no knowledge of the database or the screen.

// ---------- Building HTML safely ----------
// h('button', { class: 'big', onclick: fn }, 'Text', child, ...)
// Text is always inserted as text (never as HTML), so names from the CSV
// cannot break the page.
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') el.className = value;
      else if (key === 'style' && typeof value === 'object') Object.assign(el.style, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (key === 'value') el.value = value;
      else if (key === 'checked' || key === 'disabled' || key === 'selected') el[key] = Boolean(value);
      else if (value === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(value));
    }
  }
  appendChildren(el, children);
  return el;
}

function appendChildren(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(el, child);
    else if (child instanceof Node) el.appendChild(child);
    else el.appendChild(document.createTextNode(String(child)));
  }
}

// Replace everything inside `el`, keeping keyboard focus and the cursor
// position in a text box if that box is drawn again (same id).
export function replaceContent(el, ...children) {
  const active = document.activeElement;
  const focusId = active && el.contains(active) && active.id ? active.id : null;
  let selStart = null;
  let selEnd = null;
  if (focusId && typeof active.selectionStart === 'number') {
    try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch { /* not a text box */ }
  }
  el.replaceChildren();
  appendChildren(el, children);
  if (focusId) {
    const again = document.getElementById(focusId);
    if (again) {
      again.focus({ preventScroll: true });
      if (selStart !== null) {
        try { again.setSelectionRange(selStart, selEnd); } catch { /* not a text box */ }
      }
    }
  }
}

// ---------- Money, numbers, time ----------
const idNumber = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

// 300000 -> "Rp 300.000"
export function money(n) {
  return 'Rp ' + idNumber.format(Math.round(Number(n) || 0));
}

// 300000 -> "300.000" (for buttons like +100.000)
export function plainNumber(n) {
  return idNumber.format(Math.round(Number(n) || 0));
}

export function calendars(n) {
  return n === 1 ? '1 calendar' : `${n} calendars`;
}

export function timeHM(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function dateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

export function sum(list, pick) {
  let total = 0;
  for (const item of list) total += Number(pick(item)) || 0;
  return total;
}

// A random id for each sale / pick-up, so sending it twice never records it twice.
export function newRequestId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  const b = new Uint8Array(16);
  window.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------- Pre-order search ----------
// "CAL-003", "cal003" -> "CAL003"
export function orderKey(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Last group of digits in an Order ID: "CAL-003" -> 3
function orderNumber(orderId) {
  const groups = String(orderId || '').match(/\d+/g);
  return groups ? parseInt(groups[groups.length - 1], 10) : NaN;
}

// Lower case, no accents, single spaces
export function fold(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Finds pre-orders by Order ID ("CAL-003", "cal003" or "3"), part of a
// name (any case) or part of an email. Best matches first.
export function searchPreorders(preorders, query) {
  const q = fold(query);
  if (!q) return [];
  const key = orderKey(query);
  const onlyDigits = key !== '' && /^\d+$/.test(key);
  const num = onlyDigits ? parseInt(key, 10) : NaN;
  const words = q.split(' ').filter(Boolean);

  const found = [];
  for (const p of preorders) {
    const pKey = orderKey(p.order_id);
    const name = fold(p.name);
    const email = fold(p.email);
    let score = 0;
    if (key && pKey === key) score = 100;
    else if (onlyDigits && orderNumber(p.order_id) === num) score = 90;
    else if (key.length >= 2 && /\d/.test(key) && /[A-Z]/.test(key) && pKey.startsWith(key)) score = 70;
    else if (name.startsWith(q)) score = 60;
    else if (name.includes(q)) score = 50;
    else if (words.length > 1 && words.every((w) => name.includes(w))) score = 45;
    else if (email && email.includes(q)) score = 40;
    if (score) found.push({ p, score });
  }
  found.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
  return found.map((f) => f.p);
}

// ---------- Payment check ----------
// "OK", "ok", "OK ✅" -> true; "CHECK", "SHORT", "" -> false
export function isAmountCheckOk(value) {
  return String(value || '').replace(/[^A-Za-z]/g, '').toUpperCase() === 'OK';
}

// ---------- CSV ----------
// Reads CSV text (as saved by Google Sheets / Excel) into rows of fields.
export function parseCSV(text) {
  const src = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQuotes) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else if (c !== '\r') {
      field += c;
    }
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((f) => f.trim() !== ''));
}

// "Rp 300.000", "300000", "IDR 300,000.00" -> 300000. Empty -> null.
export function parseAmount(value) {
  let s = String(value ?? '').trim();
  if (!s || s === '-') return null;
  s = s.replace(/^(rp|idr)\.?\s*/i, '').trim();
  const negative = /^-/.test(s) || /^\(.*\)$/.test(s);
  s = s.replace(/[.,]\d{1,2}\s*\)?$/, '');
  const digits = s.replace(/\D/g, '');
  if (!digits) return null;
  const n = parseInt(digits, 10);
  return negative ? -n : n;
}

// "2", "2 copies" -> 2. Anything else -> null.
export function parseQty(value) {
  const m = String(value ?? '').match(/\d+/);
  return m ? parseInt(m[0], 10) : null;
}

// The columns we read from the "Orders" sheet, and header names we recognise.
export const IMPORT_FIELDS = [
  { key: 'order_id', label: 'Order ID', required: true,
    names: ['order id', 'order', 'order no', 'order number', 'order code', 'id', 'no pesanan'] },
  { key: 'name', label: 'Name', required: true,
    names: ['name', 'full name', 'buyer name', 'buyer', 'customer name', 'customer', 'parent name', 'nama'] },
  { key: 'email', label: 'Email',
    names: ['email', 'e mail', 'email address'] },
  { key: 'payment_method', label: 'Payment method',
    names: ['payment method', 'payment', 'method', 'pay method', 'payment type'] },
  { key: 'qty', label: 'Copies', required: true,
    names: ['qty', 'quantity', 'copies', 'number of copies', 'calendars', 'no of calendars', 'number of calendars', 'jumlah'] },
  { key: 'amount_paid', label: 'Amount paid',
    names: ['amount paid', 'paid', 'paid amount', 'payment amount', 'amount received', 'received', 'total paid'] },
  { key: 'amount_billed', label: 'Amount billed',
    names: ['amount billed', 'billed', 'amount due', 'due', 'invoice', 'invoice amount', 'total', 'total amount', 'total due', 'amount', 'expected amount'] },
  { key: 'amount_check', label: 'Amount Check',
    names: ['amount check', 'check', 'payment check', 'payment status', 'status'] },
  { key: 'notes', label: 'Notes',
    names: ['notes', 'note', 'memo', 'remarks', 'comment', 'comments'] },
];

function normHeader(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// Guess which CSV column holds which field. Returns { fieldKey: columnIndex | -1 }.
export function guessColumns(headers) {
  const candidates = [];
  headers.forEach((header, index) => {
    const n = normHeader(header);
    if (!n) return;
    for (const field of IMPORT_FIELDS) {
      for (const name of field.names) {
        let score = 0;
        if (n === name) score = 3000;
        else if (` ${n} `.includes(` ${name} `)) score = 1000;
        if (score) candidates.push({ key: field.key, index, score: score + name.length });
      }
    }
  });
  candidates.sort((a, b) => b.score - a.score);
  const result = {};
  const usedColumns = new Set();
  for (const field of IMPORT_FIELDS) result[field.key] = -1;
  for (const c of candidates) {
    if (result[c.key] !== -1 || usedColumns.has(c.index)) continue;
    result[c.key] = c.index;
    usedColumns.add(c.index);
  }
  return result;
}
