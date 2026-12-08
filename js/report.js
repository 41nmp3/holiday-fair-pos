// Builds the end-of-day report as plain tables (rows of cells).
// No screen and no database here, so it can be tested on its own.
// - LIVE mode: test records are left out.
//   TEST mode: test records are included and the report is marked TEST DATA.
// - Money is a plain number (300000), never text like "Rp 300.000".
// - Dates and times are Bali time (WITA, UTC+8), e.g. "2026-12-11 14:05:09".
import { isAmountCheckOk } from './util.js';

const WITA_OFFSET_MS = 8 * 60 * 60 * 1000; // Bali has no daylight saving time

export const DENOMINATIONS = [100000, 50000, 20000, 10000, 5000, 2000, 1000];

// ISO time from the database -> "YYYY-MM-DD HH:mm:ss" in WITA. Empty -> null.
export function witaDateTime(value) {
  if (!value) return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms + WITA_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' ');
}

// -> "YYYY-MM-DD" in WITA (used in file names)
export function witaDate(value) {
  return witaDateTime(value).slice(0, 10);
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function text(value) {
  if (value === null || value === undefined) return null;
  const s = String(value);
  return s === '' ? null : s;
}

function total(list, pick) {
  return list.reduce((sum, item) => sum + (Number(pick(item)) || 0), 0);
}

// 1 -> "1 order", 2 -> "2 orders"
function count(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function byNumber(a, b) {
  return Number(a.id) - Number(b.id);
}

function byOrderId(a, b) {
  return String(a.order_id).localeCompare(String(b.order_id), 'en', { numeric: true, sensitivity: 'base' });
}

function voidColumns(row) {
  return [
    witaDateTime(row.voided_at),
    text(row.voided_by),
    text(row.voided_device),
    text(row.void_reason),
  ];
}
const VOID_HEADERS = ['Void time (WITA)', 'Voided by', 'Void device', 'Void reason'];

const CASH_KIND = { start: 'Start', shift: 'Shift change', end: 'End of day', move: 'Moved to safe' };

export const SHEET_FILES = {
  summary: 'summary',
  sales: 'walk-in-sales',
  preorders: 'pre-orders',
  pickups: 'pickups',
  cash: 'cash-counts',
};

// holiday-fair-report-2026-12-11.xlsx, or holiday-fair-report-TEST-2026-12-11.xlsx in TEST mode
export function reportFileName(generatedAt, sheetKey, testMode = false) {
  const base = `holiday-fair-report-${testMode ? 'TEST-' : ''}${witaDate(generatedAt)}`;
  return sheetKey ? `${base}-${SHEET_FILES[sheetKey]}.csv` : `${base}.xlsx`;
}

// Payment method typed in the pre-order sheet -> 'QRIS' | 'Bank Transfer' | 'Other'
export function advanceMethod(value) {
  const v = String(value || '').toLowerCase();
  if (v.includes('qris')) return 'QRIS';
  if (v.includes('transfer') || v.includes('bank')) return 'Bank Transfer';
  return 'Other';
}

// data: { settings, preorders, sales, pickups, cashCounts, generatedAt }
// Test records are included only when settings.mode is 'TEST'.
// Returns { sheets: [{ key, name, rows }] }; rows[0] is the header row
// (the Summary sheet is a list of Item / Value / Note instead).
export function buildReport(data) {
  const settings = data.settings || {};
  const preorders = [...(data.preorders || [])].sort(byOrderId);
  const testMode = settings.mode === 'TEST';
  const keep = (x) => testMode || !x.is_test;
  const sales = (data.sales || []).filter(keep).sort(byNumber);
  const pickups = (data.pickups || []).filter(keep).sort(byNumber);
  const cashCounts = (data.cashCounts || []).filter(keep).sort(byNumber);
  // In a TEST report every list gets a "Test record" column at the end
  const testHeader = testMode ? ['Test record'] : [];
  const testCell = (x) => (testMode ? [x.is_test ? 'Yes' : 'No'] : []);

  const validSales = sales.filter((x) => !x.voided);
  const validPickups = pickups.filter((x) => !x.voided);
  const nameOf = new Map(preorders.map((p) => [p.order_id, p.name]));

  // ----- Pre-orders -----
  const preorderRows = preorders.map((p) => {
    const mine = validPickups.filter((k) => k.preorder_id === p.order_id);
    const picked = total(mine, (k) => k.qty);
    const atFair = validSales.filter((x) => x.kind === 'preorder_payment' && x.preorder_id === p.order_id);
    const paidAtFair = total(atFair, (x) => x.amount);
    const inAdvance = isAmountCheckOk(p.amount_check) && Number(p.amount_paid) > 0;
    const lastPickup = mine.length ? mine[mine.length - 1].created_at : null;
    return {
      p, picked, left: Math.max(p.qty - picked, 0), paidAtFair,
      status: inAdvance ? 'Paid in advance' : atFair.length ? 'Paid at the fair' : 'Not confirmed',
      lastPickup,
    };
  });

  // ----- Summary numbers -----
  const delivered = num(settings.delivered_copies) ?? 0;
  const unitCost = num(settings.unit_cost) ?? 0;
  const walkins = validSales.filter((x) => x.kind === 'walkup');
  const walkinCopies = total(walkins, (x) => x.qty);
  const preCopies = total(preorders, (p) => p.qty);
  const pickedCopies = total(preorderRows, (r) => r.picked);
  const notPickedCopies = total(preorderRows, (r) => r.left);
  const ordersDone = preorderRows.filter((r) => r.left === 0).length;
  const ordersWaiting = preorderRows.length - ordersDone;
  const cash = validSales.filter((x) => x.method === 'CASH');
  const qris = validSales.filter((x) => x.method === 'QRIS');
  const cashTotal = total(cash, (x) => Number(x.amount) + Number(x.donation || 0));
  const qrisTotal = total(qris, (x) => Number(x.amount) + Number(x.donation || 0));
  const donations = total(validSales, (x) => x.donation);
  const walkinAmount = total(walkins, (x) => x.amount);
  const preAtFair = total(validSales.filter((x) => x.kind === 'preorder_payment'), (x) => x.amount);
  const preAdvance = total(preorders, (p) => p.amount_paid);
  const salesTotal = walkinAmount + preAtFair + preAdvance;
  const cost = delivered * unitCost;
  const profit = salesTotal - cost;
  const voidCount = sales.length - validSales.length;

  // ----- Sales breakdown -----
  const advanceBy = { QRIS: 0, 'Bank Transfer': 0, Other: 0 };
  const advanceCount = { QRIS: 0, 'Bank Transfer': 0, Other: 0 };
  for (const p of preorders) {
    const paid = Number(p.amount_paid) || 0;
    if (!paid) continue;
    const m = advanceMethod(p.payment_method);
    advanceBy[m] += paid;
    advanceCount[m] += 1;
  }
  const fairCashSales = total(cash, (x) => x.amount);
  const fairQrisSales = total(qris, (x) => x.amount);
  const cashDonations = total(cash, (x) => x.donation);
  const qrisDonations = total(qris, (x) => x.donation);

  const summary = [
    ...(testMode ? [['TEST DATA', 'The app was in TEST mode: this report includes test records', null]] : []),
    ['Holiday Fair calendar sale: report', null, null],
    ['Created (WITA)', witaDateTime(data.generatedAt), null],
    testMode
      ? ['Test records', 'Included', 'TEST mode: test and real records are both counted (as on the app screens)']
      : ['Test records', 'Not included', 'Only real (LIVE) records are in this report'],
    [null, null, null],
    ['Item', 'Value', 'How it is counted'],
    ['Delivered copies', delivered, 'Counted at setup (Admin settings)'],
    ['Walk-in copies sold', walkinCopies, `${count(walkins.length, 'walk-in sale')}. Void sales are not counted`],
    ['Pre-order copies', preCopies, count(preorders.length, 'order')],
    ['Pre-order copies picked up', pickedCopies, `${count(ordersDone, 'order')} fully picked up`],
    ['Pre-order copies not picked up', notPickedCopies, `${count(ordersWaiting, 'order')} not fully picked up`],
    ['Copies not sold', delivered - preCopies - walkinCopies, 'Delivered - pre-order copies - walk-in copies sold'],
    ['Cash total', cashTotal, `Cash taken at the fair, including donations (${count(cash.length, 'payment')})`],
    ['QRIS total', qrisTotal, `QRIS taken at the fair, including donations (${count(qris.length, 'payment')})`],
    ['Donations total', donations, 'Cash and QRIS donations'],
    ['Walk-in sales', walkinAmount, 'Calendars sold at the fair'],
    ['Pre-order payments at the fair', preAtFair, 'Unpaid pre-orders paid at the pick-up desk'],
    ['Pre-order payments in advance', preAdvance, 'Amount paid in the Orders sheet (as imported)'],
    ['Sales total', salesTotal, 'Walk-in sales + all pre-order payments. Donations not included'],
    ['Cost', cost, `Delivered copies ${delivered} x unit cost ${unitCost}`],
    ['Profit', profit, 'Sales total - cost'],
    ['Profit + donations', profit + donations, 'Everything raised for the charity'],
    ['Void sales', voidCount, 'Listed in Walk-in Sales with Status "Void", not counted above'],
    [null, null, null],
    ['Sales breakdown', 'Value', 'How it is counted'],
    ['Pre-order payments in advance: QRIS', advanceBy.QRIS,
      `Amount paid of ${count(advanceCount.QRIS, 'order')} with Payment method QRIS`],
    ['Pre-order payments in advance: Bank Transfer', advanceBy['Bank Transfer'],
      `Amount paid of ${count(advanceCount['Bank Transfer'], 'order')} with Payment method Bank Transfer`],
    ...(advanceBy.Other
      ? [['Pre-order payments in advance: other / blank', advanceBy.Other,
          `${count(advanceCount.Other, 'order')} with another or no Payment method. Check the Pre-orders sheet`]]
      : []),
    ['Cash sales at the fair', fairCashSales, 'Calendars paid in cash at the fair (walk-in + pre-order payments at the desk). Donations not included'],
    ['QRIS sales at the fair', fairQrisSales, 'Calendars paid by QRIS at the fair (walk-in + pre-order payments at the desk). Donations not included'],
    ['Breakdown total', advanceBy.QRIS + advanceBy['Bank Transfer'] + advanceBy.Other + fairCashSales + fairQrisSales,
      'The rows above added up. Same as Sales total'],
    ['Donations: cash', cashDonations, `Cash donations (${count(cash.filter((x) => Number(x.donation) > 0).length, 'payment')})`],
    ['Donations: QRIS', qrisDonations, `QRIS donations (${count(qris.filter((x) => Number(x.donation) > 0).length, 'payment')})`],
  ];

  // ----- Walk-in Sales (every sale, valid and void) -----
  const salesRows = [[
    'Receipt No', 'Status', 'Type', 'Date/time (WITA)', 'Pre-order ID', 'Copies', 'Unit price',
    'Amount', 'Donation', 'Total paid', 'Method', 'Cash received', 'Change', 'QRIS ref (last 4)',
    'Buyer name', 'Buyer email', 'Buyer type', 'Details later', 'Staff', 'Device', ...VOID_HEADERS,
    ...testHeader,
  ]];
  for (const x of sales) {
    salesRows.push([
      text(x.receipt_no),
      x.voided ? 'Void' : 'Valid',
      x.kind === 'preorder_payment' ? 'Pre-order payment' : 'Walk-in',
      witaDateTime(x.created_at),
      text(x.preorder_id),
      num(x.qty),
      num(x.unit_price),
      num(x.amount),
      num(x.donation) ?? 0,
      (num(x.amount) ?? 0) + (num(x.donation) ?? 0),
      text(x.method),
      num(x.cash_received),
      x.method === 'CASH' ? num(x.change_given) : null,
      text(x.qris_ref),
      text(x.buyer_name),
      text(x.buyer_email),
      text(x.buyer_type),
      x.details_later ? 'Yes' : 'No',
      text(x.staff_name),
      text(x.device_name),
      ...voidColumns(x),
      ...testCell(x),
    ]);
  }

  // ----- Pre-orders -----
  const preRows = [[
    'Order ID', 'Name', 'Email', 'Payment method', 'Copies', 'Picked up', 'Not picked up',
    'Amount billed', 'Amount paid in advance', 'Amount Check', 'Paid at the fair', 'Payment status',
    'Last pick-up (WITA)', 'Notes',
  ]];
  for (const r of preorderRows) {
    preRows.push([
      text(r.p.order_id), text(r.p.name), text(r.p.email), text(r.p.payment_method),
      num(r.p.qty), r.picked, r.left,
      num(r.p.amount_billed), num(r.p.amount_paid), text(r.p.amount_check),
      r.paidAtFair, r.status, witaDateTime(r.lastPickup), text(r.p.notes),
    ]);
  }

  // ----- Pickups (every record, valid and void) -----
  const pickupRows = [[
    'ID', 'Status', 'Date/time (WITA)', 'Order ID', 'Buyer name', 'Copies', 'Collected by',
    'Receiver name', 'Staff', 'Device', ...VOID_HEADERS, ...testHeader,
  ]];
  for (const k of pickups) {
    pickupRows.push([
      num(k.id), k.voided ? 'Void' : 'Valid', witaDateTime(k.created_at), text(k.preorder_id),
      text(nameOf.get(k.preorder_id)), num(k.qty),
      k.receiver_type === 'proxy' ? 'Someone else' : 'Buyer',
      text(k.receiver_name), text(k.staff_name), text(k.device_name), ...voidColumns(k), ...testCell(k),
    ]);
  }

  // ----- Cash Counts (every record, valid and void) -----
  const extraKeys = new Set();
  for (const c of cashCounts) {
    for (const key of Object.keys(c.denominations || {})) {
      if (!DENOMINATIONS.includes(Number(key))) extraKeys.add(key);
    }
  }
  const extras = [...extraKeys].sort((a, b) => Number(b) - Number(a));
  const cashRows = [[
    'ID', 'Status', 'Date/time (WITA)', 'Type',
    ...DENOMINATIONS.map((d) => `${d} count`),
    ...extras.map((d) => `${d} count`),
    'Counted amount', 'Expected amount', 'Difference', 'Note', 'Counted by', 'Witness',
    'Staff', 'Device', ...VOID_HEADERS, ...testHeader,
  ]];
  for (const c of cashCounts) {
    const d = c.denominations || {};
    cashRows.push([
      num(c.id), c.voided ? 'Void' : 'Valid', witaDateTime(c.created_at), CASH_KIND[c.kind] || text(c.kind),
      ...DENOMINATIONS.map((v) => num(d[String(v)]) ?? 0),
      ...extras.map((v) => num(d[v]) ?? 0),
      num(c.counted_amount), num(c.expected_amount), num(c.difference), text(c.note),
      text(c.counted_by), text(c.witness), text(c.staff_name), text(c.device_name), ...voidColumns(c), ...testCell(c),
    ]);
  }

  return {
    testMode,
    sheets: [
      { key: 'summary', name: 'Summary', rows: summary },
      { key: 'sales', name: 'Walk-in Sales', rows: salesRows },
      { key: 'preorders', name: 'Pre-orders', rows: preRows },
      { key: 'pickups', name: 'Pickups', rows: pickupRows },
      { key: 'cash', name: 'Cash Counts', rows: cashRows },
    ],
  };
}

// Rows -> CSV text (comma separated, Windows line ends, as Excel expects).
// Text that starts with = + - @ gets a leading ' so Excel shows it as text
// instead of running it as a formula (names come from a public form).
export function toCSV(rows) {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Column widths for Excel: fit the longest cell, between 8 and 45 characters
export function columnWidths(rows) {
  const widths = [];
  for (const row of rows) {
    row.forEach((cell, i) => {
      const len = cell === null || cell === undefined ? 0 : String(cell).length;
      widths[i] = Math.max(widths[i] || 8, Math.min(len + 2, 45));
    });
  }
  return widths;
}
