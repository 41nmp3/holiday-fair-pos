// Talking to Supabase: login, loading data, realtime sync, and the
// numbers every screen needs (stock left, paid / picked up, ...).
import { isAmountCheckOk, sum } from './util.js';

const cfg = window.APP_CONFIG || {};

// ---------- This device (saved in this browser only) ----------
const DEVICE_KEY = 'hfpos-device';

export function loadDevice() {
  try {
    return JSON.parse(localStorage.getItem(DEVICE_KEY)) || {};
  } catch {
    return {};
  }
}

export function saveDevice(device) {
  localStorage.setItem(DEVICE_KEY, JSON.stringify(device));
}

// ---------- Setup checks ----------
export function setupProblem() {
  if (!window.supabase || typeof window.supabase.createClient !== 'function') {
    return 'The app could not load. Check the internet connection, then reload this page.';
  }
  const url = String(cfg.SUPABASE_URL || '');
  const key = String(cfg.SUPABASE_PUBLISHABLE_KEY || '');
  if (!/^https?:\/\/.+/.test(url) || url.includes('YOUR-PROJECT-REF')) {
    return 'config.js is not filled in yet: SUPABASE_URL is missing.';
  }
  if (!key || key.includes('REPLACE_ME')) {
    return 'config.js is not filled in yet: SUPABASE_PUBLISHABLE_KEY is missing.';
  }
  if (!cfg.TEAM_EMAIL || !cfg.ADMIN_EMAIL) {
    return 'config.js is not filled in yet: TEAM_EMAIL or ADMIN_EMAIL is missing.';
  }
  return null;
}

// ---------- Supabase clients ----------
// sb: the team login, remembered by this browser until "Forget this device".
// adminSb: Aika's admin login, kept in memory only (gone on reload or lock).
export let sb = null;
let adminSb = null;
let adminUnlocked = false;

export function initClients() {
  sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'hfpos-team-auth', detectSessionInUrl: false },
  });
  sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') emit('signed-out');
  });
}

function messageOf(error) {
  if (!error) return 'Something went wrong.';
  const msg = String(error.message || error.error_description || error);
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(msg)) {
    return 'No connection. Check the internet and try again.';
  }
  return msg;
}

function isNetworkError(error) {
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed|no connection/i.test(String(error?.message || error));
}

function authMessage(error, what) {
  const code = error?.code || '';
  const msg = String(error?.message || '');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return `Wrong ${what}.`;
  if (/rate limit|too many/i.test(msg) || code === 'over_request_rate_limit') return 'Too many tries. Wait a minute, then try again.';
  if (/email not confirmed/i.test(msg)) return 'The login account is not confirmed yet. See README step 2.';
  return messageOf(error);
}

export async function hasTeamSession() {
  const { data } = await sb.auth.getSession();
  return Boolean(data.session);
}

export async function teamLogin(passcode) {
  const { error } = await sb.auth.signInWithPassword({ email: cfg.TEAM_EMAIL, password: passcode });
  if (error) throw new Error(authMessage(error, 'passcode'));
  const { data: who, error: whoError } = await sb.rpc('whoami');
  if (whoError || !who || !who.role) {
    await sb.auth.signOut({ scope: 'local' });
    throw new Error(whoError
      ? `Logged in, but the database is not ready: ${messageOf(whoError)} (run supabase/schema.sql)`
      : 'This login is not allowed. The emails in config.js and supabase/schema.sql must match.');
  }
}

// Signs out on THIS browser only (other devices stay logged in).
export async function forgetDevice() {
  await adminLock();
  try { await sb.auth.signOut({ scope: 'local' }); } catch { /* offline: still clear below */ }
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('hfpos-') || key.startsWith('sb-')) localStorage.removeItem(key);
  }
}

// ---------- Admin (Aika) ----------
export function isAdminUnlocked() {
  return adminUnlocked;
}

export async function adminUnlock(password) {
  if (!adminSb) {
    adminSb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: true, storageKey: 'hfpos-admin-auth', detectSessionInUrl: false },
    });
  }
  const { error } = await adminSb.auth.signInWithPassword({ email: cfg.ADMIN_EMAIL, password });
  if (error) throw new Error(authMessage(error, 'admin password'));
  const { data: who } = await adminSb.rpc('whoami');
  if (!who || who.role !== 'admin') {
    await adminSb.auth.signOut({ scope: 'local' });
    throw new Error('This is not the admin account. Check ADMIN_EMAIL in config.js and supabase/schema.sql.');
  }
  adminUnlocked = true;
  emit('admin');
}

export async function adminLock() {
  const was = adminUnlocked;
  adminUnlocked = false;
  if (adminSb) {
    try { await adminSb.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
  }
  if (was) emit('admin');
}

export async function adminRpc(name, args) {
  if (!adminUnlocked || !adminSb) throw new Error('Admin is locked. Enter the admin password again.');
  const { data, error } = await adminSb.rpc(name, args);
  if (error) throw new Error(messageOf(error));
  scheduleReload(0);
  return data;
}

// Reads everything the end-of-day report needs with the admin login,
// fresh from the database (not the copy on screen). In LIVE mode test
// records are filtered out by the database query itself; in TEST mode
// they are included (the report is then marked TEST DATA).
export async function adminReportData() {
  if (!adminUnlocked || !adminSb) throw new Error('Admin is locked. Enter the admin password again.');
  const all = async (table, order, liveOnly) => {
    const rows = [];
    const page = 1000; // Supabase sends at most 1000 rows per request
    for (let from = 0; ; from += page) {
      let query = adminSb.from(table).select('*');
      if (liveOnly) query = query.eq('is_test', false);
      const { data, error } = await query.order(order).range(from, from + page - 1);
      if (error) throw new Error(messageOf(error));
      rows.push(...data);
      if (data.length < page) return rows;
    }
  };
  try {
    const settings = await all('settings', 'id', false);
    if (!settings.length) throw new Error('No settings found. Run supabase/schema.sql in Supabase, then reload.');
    const liveOnly = settings[0].mode !== 'TEST';
    const [preorders, sales, pickups, cashCounts] = await Promise.all([
      all('preorders', 'order_id', false),
      all('sales', 'id', liveOnly),
      all('pickups', 'id', liveOnly),
      all('cash_counts', 'id', liveOnly),
    ]);
    return { settings: settings[0], preorders, sales, pickups, cashCounts };
  } catch (error) {
    throw new Error(messageOf(error));
  }
}

// ---------- Shared data ----------
export const state = {
  settings: null,
  staff: [],
  preorders: [],
  sales: [],
  pickups: [],
  loaded: false,
  loadError: null,
  restOk: false, // last request to the database worked
  realtime: 'CONNECTING', // Supabase Realtime status
};

const listeners = new Set();
export function onChange(fn) {
  listeners.add(fn);
}
function emit(reason) {
  for (const fn of listeners) {
    try { fn(reason); } catch (e) { console.error(e); }
  }
}

let loading = null;
let reloadAgain = false;

export async function loadAll() {
  if (loading) { reloadAgain = true; return loading; }
  loading = (async () => {
    try {
      // Supabase returns at most 1000 rows per request; this sale has 300 calendars.
      const [settings, staff, preorders, sales, pickups] = await Promise.all([
        sb.from('settings').select('*').eq('id', 1),
        sb.from('staff').select('*').order('sort_order'),
        sb.from('preorders').select('*').order('order_id'),
        sb.from('sales').select('*').order('id'),
        sb.from('pickups').select('*').order('id'),
      ]);
      const failed = [settings, staff, preorders, sales, pickups].find((r) => r.error);
      if (failed) throw failed.error;
      if (!settings.data.length) {
        throw new Error('No settings found. Run supabase/schema.sql in Supabase, then reload.');
      }
      state.settings = settings.data[0];
      state.staff = staff.data;
      state.preorders = preorders.data;
      state.sales = sales.data;
      state.pickups = pickups.data;
      state.loaded = true;
      state.loadError = null;
      state.restOk = true;
    } catch (error) {
      state.loadError = messageOf(error);
      state.restOk = false;
      if (/jwt/i.test(String(error?.message))) {
        // Usually an old login token after the PC slept: get a fresh one and retry.
        const { data } = await sb.auth.getSession();
        if (!data.session) emit('signed-out');
        else scheduleReload(1000);
      }
    } finally {
      loading = null;
      emit('data');
    }
    if (reloadAgain) { reloadAgain = false; await loadAll(); }
  })();
  return loading;
}

let reloadTimer = null;
export function scheduleReload(delay = 250) {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(loadAll, delay);
}

// Realtime: when any device changes something, every device reloads (1-2 s).
// A slow 30-second refresh runs as a safety net.
let channel = null;
export function startSync() {
  if (channel) return;
  channel = sb.channel('pos-changes');
  for (const table of ['settings', 'preorders', 'sales', 'pickups', 'cash_counts']) {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => scheduleReload());
  }
  channel.subscribe((status) => {
    state.realtime = status;
    if (status === 'SUBSCRIBED') scheduleReload(0); // catch up on anything missed while away
    emit('connection');
  });
  setInterval(() => loadAll(), 30000);
  window.addEventListener('online', () => { scheduleReload(0); emit('connection'); });
  window.addEventListener('offline', () => { state.restOk = false; emit('connection'); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') scheduleReload(0);
  });
}

// 'online' | 'slow' (saving works, live updates do not) | 'offline'
export function connectionStatus() {
  if (!navigator.onLine || !state.restOk) return 'offline';
  return state.realtime === 'SUBSCRIBED' ? 'online' : 'slow';
}

// Calls a database function as the team. Safe to call again with the same
// request id after a network error: the database will not record it twice.
export async function teamRpc(name, args) {
  let result;
  try {
    result = await sb.rpc(name, args);
  } catch (error) {
    state.restOk = false;
    emit('connection');
    const e = new Error(messageOf(error));
    e.network = true;
    throw e;
  }
  const { data, error } = result;
  if (error) {
    const e = new Error(messageOf(error));
    e.network = isNetworkError(error);
    if (e.network) { state.restOk = false; emit('connection'); }
    throw e;
  }
  state.restOk = true;
  scheduleReload(0);
  return data;
}

// ---------- Numbers used by the screens ----------
// Test records count only while the app is in TEST mode, so leftover
// rehearsal data can never block a real sale or pick-up.
export function isTestMode() {
  return state.settings?.mode === 'TEST';
}

function counts(row) {
  return !row.voided && (!row.is_test || isTestMode());
}

export function price() {
  return Number(state.settings?.price) || 0;
}

export function activeSales() {
  return state.sales.filter(counts);
}

export function activePickups() {
  return state.pickups.filter(counts);
}

export function reservedCopies() {
  return sum(state.preorders, (p) => p.qty);
}

export function walkupSold() {
  return sum(activeSales().filter((s) => s.kind === 'walkup'), (s) => s.qty);
}

// Same formula as public.walkup_remaining() in schema.sql
export function walkupRemaining() {
  if (!state.settings) return 0;
  return Number(state.settings.delivered_copies) - reservedCopies() - walkupSold();
}

export function pickupsFor(orderId) {
  return activePickups().filter((k) => k.preorder_id === orderId);
}

export function paymentAtFair(orderId) {
  return activeSales().find((s) => s.kind === 'preorder_payment' && s.preorder_id === orderId) || null;
}

export function paidInAdvance(p) {
  return isAmountCheckOk(p.amount_check) && Number(p.amount_paid) > 0;
}

// Same rules as public.preorder_is_paid() and public.preorder_amount_due()
export function isPaid(p) {
  return paidInAdvance(p) || Boolean(paymentAtFair(p.order_id));
}

export function amountDue(p) {
  const billed = p.amount_billed ?? p.qty * price();
  return Math.max(Number(billed) - Number(p.amount_paid ?? 0), 0);
}

export function preorderStatus(p) {
  const picked = sum(pickupsFor(p.order_id), (k) => k.qty);
  const left = p.qty - picked;
  const paid = isPaid(p);
  let stage;
  if (left <= 0) stage = 'done';
  else if (!paid) stage = 'unpaid';
  else if (picked > 0) stage = 'partial';
  else stage = 'ready';
  return { picked, left, paid, stage };
}

export function ordersWaiting() {
  return state.preorders.filter((p) => preorderStatus(p).left > 0).length;
}

export function staffNames() {
  return state.staff.map((s) => s.name);
}

export function isAdminStaff(name) {
  return state.staff.some((s) => s.name === name && s.role === 'admin');
}
