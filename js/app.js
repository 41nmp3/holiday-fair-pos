// App start-up, the shared header, tabs, and pop-up dialogs.
import { h, replaceContent, calendars, dateTime } from './util.js';
import * as store from './store.js';
import { createBuyView } from './buy.js';
import { createPickupView } from './pickup.js';
import { createDashboardView } from './dashboard.js';
import { createAdminView } from './admin.js';

const ADMIN_IDLE_MS = 5 * 60 * 1000;
const DEVICE_NAMES = ['PC-1', 'PC-2', 'PC-3', 'Phone-1', 'Tablet-1'];

const appEl = document.getElementById('app');
let device = store.loadDevice();
let views = null;
let currentTab = 'buy';
let shell = null;
let lastActivity = Date.now();

const app = {
  device: () => device,
  switchTab,
  openStaffPicker,
  confirm: confirmDialog,
  touch: () => { lastActivity = Date.now(); },
  printPreorders,
};

boot();

// ---------- Start-up ----------
async function boot() {
  const problem = store.setupProblem();
  if (problem) { showSetupProblem(problem); return; }
  store.initClients();
  store.onChange(onStoreChange);
  if (!(await store.hasTeamSession())) { showLogin(); return; }
  await afterLogin();
}

async function afterLogin() {
  showMessage('Loading…');
  await store.loadAll();
  if (!store.state.loaded) {
    showMessage(`Could not load data: ${store.state.loadError}`, true);
    return;
  }
  if (!device.name) { showDeviceSetup(); return; }
  if (!device.staff || !store.staffNames().includes(device.staff)) { showStaffSetup(); return; }
  showMain();
}

function gate(...children) {
  views = null;
  shell = null;
  replaceContent(appEl, h('main', { class: 'gate' }, h('div', { class: 'gate-card' }, children)));
}

function showSetupProblem(problem) {
  gate(
    h('h1', null, 'Setup needed'),
    h('p', { class: 'alert alert-stop' }, problem),
    h('p', null, 'Open config.js and fill in SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY (see README, step 4).'),
  );
}

function showMessage(text, withRetry = false) {
  gate(
    h('h1', null, 'Holiday Fair calendar sale'),
    h('p', { class: withRetry ? 'alert alert-stop' : 'muted' }, text),
    withRetry ? h('div', { class: 'nav-row nav-row-start' },
      h('button', { class: 'btn btn-primary', onclick: () => afterLogin() }, 'Try again'),
      h('button', { class: 'btn btn-quiet', onclick: forgetThisDevice }, 'Forget this device'),
    ) : null,
  );
}

function showLogin(error) {
  let busy = false;
  const input = h('input', { id: 'passcode', type: 'password', autocomplete: 'current-password', required: true });
  const button = h('button', { class: 'btn btn-primary btn-xl', type: 'submit' }, 'Unlock this device');
  const errorBox = h('div', { class: 'alert alert-stop', role: 'alert', hidden: !error }, error || '');
  gate(
    h('h1', null, 'Holiday Fair calendar sale'),
    h('form', {
      class: 'gate-form',
      onsubmit: async (e) => {
        e.preventDefault();
        if (busy || !input.value) return;
        busy = true;
        button.disabled = true;
        button.textContent = 'Checking…';
        errorBox.hidden = true;
        try {
          await store.teamLogin(input.value);
          await afterLogin();
        } catch (err) {
          busy = false;
          button.disabled = false;
          button.textContent = 'Unlock this device';
          errorBox.textContent = err.message;
          errorBox.hidden = false;
          input.select();
        }
      },
    },
    h('label', { class: 'field' }, h('span', null, 'Team passcode'), input),
    errorBox,
    button,
    ),
    h('p', { class: 'muted' }, 'Ask Aika for the passcode. This browser remembers it until someone taps "Forget this device".'),
  );
  input.focus();
}

// ---------- This device ----------
function deviceForm(initial, onSave, saveLabel) {
  const d = {
    name: initial.name || '',
    cashOn: initial.cashOn !== false,
    cashAt: initial.cashAt || '',
  };
  const box = h('div', { class: 'device-form' });
  function draw() {
    const custom = d.name && !DEVICE_NAMES.includes(d.name);
    const others = DEVICE_NAMES.filter((n) => n !== d.name && n.startsWith('PC'));
    if (!d.cashOn && !d.cashAt) d.cashAt = others[0] || 'PC-1';
    replaceContent(box,
      h('div', { class: 'field' },
        h('span', null, 'Device name'),
        h('div', { class: 'chip-row' },
          DEVICE_NAMES.map((n) => h('button', {
            type: 'button', class: 'chip' + (d.name === n ? ' is-on' : ''), 'aria-pressed': d.name === n ? 'true' : 'false',
            onclick: () => { d.name = n; if (d.cashAt === n) d.cashAt = ''; draw(); },
          }, n)),
        ),
        h('label', { class: 'field field-medium' },
          h('span', { class: 'muted' }, 'Or type another name'),
          h('input', {
            id: 'device-custom', type: 'text', maxlength: '20', value: custom ? d.name : '',
            oninput: (e) => { d.name = e.target.value.trim(); saveBtn.disabled = !d.name; },
            onchange: () => draw(),
          })),
      ),
      h('div', { class: 'field' },
        h('span', null, 'Cash at this device'),
        h('div', { class: 'chip-row' },
          h('button', {
            type: 'button', class: 'chip chip-wide' + (d.cashOn ? ' is-on' : ''), 'aria-pressed': d.cashOn ? 'true' : 'false',
            onclick: () => { d.cashOn = true; draw(); },
          }, 'Cash ON: this device has the cash box'),
          h('button', {
            type: 'button', class: 'chip chip-wide' + (!d.cashOn ? ' is-on' : ''), 'aria-pressed': !d.cashOn ? 'true' : 'false',
            onclick: () => { d.cashOn = false; draw(); },
          }, 'Cash OFF: QRIS only'),
        ),
      ),
      d.cashOn ? null : h('div', { class: 'field' },
        h('span', null, 'Send cash customers to'),
        h('div', { class: 'chip-row' },
          others.map((n) => h('button', {
            type: 'button', class: 'chip' + (d.cashAt === n ? ' is-on' : ''), 'aria-pressed': d.cashAt === n ? 'true' : 'false',
            onclick: () => { d.cashAt = n; draw(); },
          }, n)),
        ),
      ),
      h('div', { class: 'nav-row nav-row-start' }, saveBtn),
    );
    saveBtn.disabled = !d.name;
  }
  const saveBtn = h('button', {
    type: 'button', class: 'btn btn-primary',
    onclick: () => { if (d.name) onSave({ name: d.name, cashOn: d.cashOn, cashAt: d.cashOn ? '' : d.cashAt }); },
  }, saveLabel);
  draw();
  return box;
}

function showDeviceSetup() {
  gate(
    h('h1', null, 'Set up this device'),
    h('p', { class: 'muted' }, 'Every sale and pick-up is recorded with this device name.'),
    deviceForm(device, (d) => {
      device = { ...device, ...d };
      store.saveDevice(device);
      if (!device.staff || !store.staffNames().includes(device.staff)) showStaffSetup();
      else showMain();
    }, 'Next'),
  );
}

function staffButtons(onPick) {
  return h('div', { class: 'staff-grid' },
    store.state.staff.map((s) => h('button', {
      class: 'staff-btn' + (device.staff === s.name ? ' is-on' : ''),
      onclick: () => onPick(s.name),
    }, s.name, s.role === 'admin' ? h('small', null, 'Admin') : null)),
  );
}

function showStaffSetup() {
  gate(
    h('h1', null, 'Who is working at this device?'),
    h('p', { class: 'muted' }, 'Your name is saved with every sale. Change it with one tap when you swap.'),
    staffButtons((name) => { setStaff(name); showMain(); }),
  );
}

function setStaff(name) {
  device = { ...device, staff: name };
  store.saveDevice(device);
  if (!store.isAdminStaff(name)) store.adminLock();
  renderHeader();
  if (views) views[currentTab].render();
}

// ---------- Main screen ----------
function showMain() {
  const header = h('header', { class: 'topbar' });
  const band = h('div', { class: 'test-band', role: 'status' });
  const tabs = h('nav', { class: 'tabs', 'aria-label': 'Screens' });
  const main = h('main', { class: 'views' });
  shell = { header, band, tabs, main };

  views = {
    buy: createBuyView(app),
    pickup: createPickupView(app),
    dashboard: createDashboardView(app),
    admin: createAdminView(app),
  };
  for (const [key, view] of Object.entries(views)) {
    view.el.hidden = key !== currentTab;
    main.appendChild(view.el);
  }
  replaceContent(appEl, band, header, tabs, main);
  renderHeader();
  views[currentTab].onShow();
  store.startSync();
}

const TABS = [
  { key: 'buy', label: 'Buy Now' },
  { key: 'pickup', label: 'Pick-up' },
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'admin', label: 'Admin' },
];

function renderHeader() {
  if (!shell) return;
  const st = store.state;
  const test = store.isTestMode();
  shell.band.hidden = !test;
  replaceContent(shell.band, 'TEST MODE: practice only. Test sales can be deleted later.');
  document.body.classList.toggle('is-test', test);

  const conn = store.connectionStatus();
  const connText = { online: 'Online', slow: 'Online, updates delayed', offline: 'Offline' }[conn];
  const left = st.settings ? store.walkupRemaining() : null;

  replaceContent(shell.header,
    h('button', { class: 'tb-device', onclick: openDeviceSettings, title: 'Device settings' },
      h('span', { class: 'tb-device-name' }, device.name || 'No name'),
      h('span', { class: 'tb-cash ' + (device.cashOn !== false ? 'is-on' : 'is-off') },
        device.cashOn !== false ? 'Cash ON' : 'Cash OFF')),
    h('button', { class: 'tb-staff', onclick: openStaffPicker, title: 'Change staff' },
      h('span', { class: 'tb-label' }, 'Staff'),
      h('strong', null, device.staff || 'Choose')),
    h('div', { class: `tb-conn conn-${conn}`, role: 'status', title: st.loadError || '' },
      h('span', { class: 'dot', 'aria-hidden': 'true' }), connText),
    h('div', { class: 'tb-left' + (left !== null && left <= 0 ? ' is-out' : '') },
      h('strong', null, left === null ? '…' : String(Math.max(left, 0))),
      h('span', null, left !== null && left <= 0 ? 'sold out' : 'left for walk-up')),
  );

  const waiting = st.loaded ? store.ordersWaiting() : 0;
  replaceContent(shell.tabs,
    TABS.map((t) => h('button', {
      class: 'tab' + (currentTab === t.key ? ' is-current' : ''),
      'aria-current': currentTab === t.key ? 'page' : null,
      onclick: () => switchTab(t.key),
    },
    t.label,
    t.key === 'pickup' && waiting ? h('span', { class: 'badge', title: 'Orders not picked up yet' }, String(waiting)) : null,
    t.key === 'admin' ? h('span', { class: 'tab-lock' }, store.isAdminUnlocked() ? 'open' : 'locked') : null,
    )),
  );
}

function switchTab(key) {
  if (!views || !views[key]) return;
  currentTab = key;
  for (const [k, view] of Object.entries(views)) view.el.hidden = k !== key;
  renderHeader();
  views[key].onShow();
  window.scrollTo(0, 0);
}

function onStoreChange(reason) {
  if (reason === 'signed-out') {
    store.adminLock();
    showLogin('This device was logged out. Enter the team passcode again.');
    return;
  }
  if (!views) return;
  renderHeader();
  if (reason === 'data' || reason === 'admin') views[currentTab].refresh();
}

// ---------- Pop-ups ----------
// Opens a dialog. Returns close(). onClose runs once however it is closed.
function modal(title, children, onClose) {
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  };
  const onKey = (e) => {
    const open = document.querySelectorAll('.overlay');
    if (e.key === 'Escape' && open[open.length - 1] === overlay) close();
  };
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'dialog-head' },
        h('h2', null, title),
        h('button', { class: 'btn btn-quiet btn-small', onclick: close }, 'Close'),
      ),
      children,
    ),
  );
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  return close;
}

function openStaffPicker() {
  const close = modal('Who is working at this device?',
    [staffButtons((name) => { close(); setStaff(name); })]);
}

function openDeviceSettings() {
  const close = modal('This device', [
    deviceForm(device, (d) => {
      device = { ...device, ...d };
      store.saveDevice(device);
      close();
      renderHeader();
      if (views) views[currentTab].render();
    }, 'Save'),
    h('div', { class: 'danger-zone' },
      h('h3', null, 'At the end of the day'),
      h('p', { class: 'muted' }, 'Logs this browser out and clears the device name. Records stay in the database.'),
      h('button', {
        class: 'btn btn-stop',
        onclick: async () => {
          if (await confirmDialog('Forget this device? You will need the team passcode to use it again.', 'Forget this device')) {
            close();
            forgetThisDevice();
          }
        },
      }, 'Forget this device'),
    ),
  ]);
}

async function forgetThisDevice() {
  await store.forgetDevice();
  device = {};
  window.location.reload();
}

function confirmDialog(text, okLabel = 'OK') {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => { if (!done) { done = true; close(); resolve(value); } };
    // Closing with Esc or the Close button counts as Cancel
    const close = modal('Please check', [
      h('p', { class: 'confirm-text' }, text),
      h('div', { class: 'nav-row' },
        h('button', { class: 'btn btn-quiet', onclick: () => finish(false) }, 'Cancel'),
        h('button', { class: 'btn btn-primary', onclick: () => finish(true) }, okLabel),
      ),
    ], () => finish(false));
  });
}

// ---------- Printed pre-order list ----------
function printPreorders() {
  const area = document.getElementById('print-area');
  const list = [...store.state.preorders].sort((a, b) =>
    a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.order_id.localeCompare(b.order_id));
  const copies = list.reduce((n, p) => n + p.qty, 0);
  replaceContent(area,
    h('h1', null, 'Holiday Fair: pre-order pick-up list'),
    h('p', null, `Printed ${dateTime(new Date().toISOString())}. ${list.length} orders, ${calendars(copies)}.`
      + (store.isTestMode() ? ' (TEST MODE)' : '')),
    h('table', null,
      h('thead', null, h('tr', null,
        ['Given', 'Name', 'Order ID', 'Copies', 'Payment', 'Paid?', 'Picked up', 'Notes'].map((t) => h('th', null, t)))),
      h('tbody', null, list.map((p) => {
        const st = store.preorderStatus(p);
        return h('tr', null,
          h('td', { class: 'box' }, '☐'),
          h('td', null, p.name),
          h('td', null, p.order_id),
          h('td', { class: 'num' }, String(p.qty)),
          h('td', null, p.payment_method || ''),
          h('td', null, st.paid ? 'Paid' : 'NOT CONFIRMED'),
          h('td', null, st.picked ? `${st.picked} of ${p.qty}` : ''),
          h('td', null, p.notes || ''),
        );
      })),
    ),
  );
  window.print();
}

// ---------- Admin auto-lock ----------
for (const type of ['pointerdown', 'keydown']) {
  document.addEventListener(type, () => { lastActivity = Date.now(); }, { passive: true, capture: true });
}
setInterval(() => {
  if (store.isAdminUnlocked() && Date.now() - lastActivity > ADMIN_IDLE_MS) store.adminLock();
}, 10000);
