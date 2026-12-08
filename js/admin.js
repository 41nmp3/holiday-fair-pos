// Admin (Aika only): settings, TEST/LIVE, pre-order import, print list,
// export report (Excel / CSV), delete test data.
import { h, replaceContent, money, calendars, parseCSV, parseAmount, parseQty, guessColumns,
  IMPORT_FIELDS, orderKey, isAmountCheckOk, sum } from './util.js';
import * as store from './store.js';
import { buildReport, toCSV, columnWidths, reportFileName } from './report.js';

// SheetJS (makes the .xlsx file). Loaded from its official CDN only when
// Aika taps "Export report (Excel)", so the sale screens never wait for it.
const SHEETJS_URL = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
let sheetjsLoading = null;

function loadSheetJS() {
  if (window.XLSX?.utils) return Promise.resolve(window.XLSX);
  if (!sheetjsLoading) {
    sheetjsLoading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = SHEETJS_URL;
      script.async = true;
      script.onload = () => {
        if (window.XLSX?.utils) resolve(window.XLSX);
        else fail();
      };
      script.onerror = fail;
      function fail() {
        sheetjsLoading = null; // try again next time
        script.remove();
        reject(new Error('The Excel maker (SheetJS) could not be loaded. Check the internet and try again, or download the CSV files below.'));
      }
      document.head.append(script);
    });
  }
  return sheetjsLoading;
}

// Saves a file made in the browser to the Downloads folder
function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: fileName, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function createAdminView(app) {
  const root = h('section', { class: 'view view-admin', 'aria-label': 'Admin' });

  const ui = {
    password: '', unlockBusy: false, unlockError: null,
    draft: null, draftDirty: false, settingsBusy: false, settingsMsg: null, settingsError: null,
    imp: null, // { fileName, headers, rows, mapping, busy, error, result }
    resetText: '', resetBusy: false, resetMsg: null, resetError: null,
    exportBusy: null, exportMsg: null, exportError: null, // exportBusy: 'xlsx' or a sheet key
  };

  // ---------- Locked ----------
  function viewLocked() {
    const device = app.device();
    if (!store.isAdminStaff(device.staff)) {
      return h('div', { class: 'admin-locked' },
        h('h2', null, 'Admin is for Aika'),
        h('p', null, `The staff name at this device is ${device.staff || 'not set'}. Switch it to Aika to unlock Admin.`),
        h('button', { class: 'btn btn-primary', onclick: () => app.openStaffPicker() }, 'Change staff'),
      );
    }
    const submit = async () => {
      if (ui.unlockBusy || !ui.password) return;
      ui.unlockBusy = true;
      ui.unlockError = null;
      render();
      try {
        await store.adminUnlock(ui.password);
        ui.password = '';
        ui.draft = null;
        app.touch();
      } catch (error) {
        ui.unlockError = error.message;
      }
      ui.unlockBusy = false;
      render();
    };
    return h('form', {
      class: 'admin-locked',
      onsubmit: (e) => { e.preventDefault(); submit(); },
    },
    h('h2', null, 'Unlock Admin'),
    h('p', { class: 'muted' }, 'Admin locks again after 5 minutes without use, or when the staff name changes.'),
    h('label', { class: 'field field-medium' },
      h('span', null, 'Admin password'),
      h('input', {
        id: 'admin-password', type: 'password', autocomplete: 'current-password', value: ui.password,
        oninput: (e) => { ui.password = e.target.value; },
      })),
    ui.unlockError ? h('div', { class: 'alert alert-stop', role: 'alert' }, ui.unlockError) : null,
    h('button', { class: 'btn btn-primary', type: 'submit', disabled: ui.unlockBusy }, ui.unlockBusy ? 'Checking…' : 'Unlock Admin'),
    );
  }

  // ---------- Settings ----------
  function syncDraft() {
    const st = store.state.settings;
    if (!st) return;
    if (!ui.draft || !ui.draftDirty) {
      ui.draft = {
        delivered: String(st.delivered_copies),
        price: String(st.price),
        cost: String(st.unit_cost),
        mode: st.mode,
      };
      ui.draftDirty = false;
    }
  }

  function viewSettings() {
    syncDraft();
    const d = ui.draft;
    const st = store.state.settings;
    const edit = (key) => (e) => { d[key] = e.target.value; ui.draftDirty = true; ui.settingsMsg = null; };
    const save = async () => {
      const delivered = parseQty(d.delivered);
      const priceValue = parseAmount(d.price);
      const cost = parseAmount(d.cost);
      if (delivered === null || priceValue === null || cost === null) {
        ui.settingsError = 'Enter numbers for delivered copies, price and cost.';
        render();
        return;
      }
      if (d.mode !== st.mode) {
        const text = d.mode === 'LIVE'
          ? 'Switch to LIVE? From now on every sale and pick-up is real. Test data is hidden (delete it below if you want).'
          : 'Switch to TEST? New sales and pick-ups will be marked as test and can be deleted later.';
        if (!(await app.confirm(text, d.mode === 'LIVE' ? 'Switch to LIVE' : 'Switch to TEST'))) return;
      }
      ui.settingsBusy = true;
      ui.settingsError = null;
      render();
      try {
        await store.adminRpc('admin_update_settings', {
          p_delivered_copies: delivered, p_price: priceValue, p_unit_cost: cost,
          p_mode: d.mode, p_staff: app.device().staff,
        });
        ui.draftDirty = false;
        ui.draft = null;
        ui.settingsMsg = 'Settings saved.';
      } catch (error) {
        ui.settingsError = error.message;
      }
      ui.settingsBusy = false;
      render();
    };

    return h('section', { class: 'admin-section' },
      h('h2', null, 'Settings'),
      h('div', { class: 'form-grid' },
        h('label', { class: 'field' },
          h('span', null, 'Delivered copies (count at setup)'),
          h('input', { id: 'set-delivered', type: 'text', inputmode: 'numeric', value: d.delivered, oninput: edit('delivered') })),
        h('label', { class: 'field' },
          h('span', null, 'Price per calendar'),
          h('input', { id: 'set-price', type: 'text', inputmode: 'numeric', value: d.price, oninput: edit('price') }),
          h('small', { class: 'muted' }, `Now ${money(st.price)}`)),
        h('label', { class: 'field' },
          h('span', null, 'Cost per calendar'),
          h('input', { id: 'set-cost', type: 'text', inputmode: 'numeric', value: d.cost, oninput: edit('cost') }),
          h('small', { class: 'muted' }, `Now ${money(st.unit_cost)}`)),
      ),
      h('div', { class: 'field' },
        h('span', null, 'Mode'),
        h('div', { class: 'chip-row' },
          ['TEST', 'LIVE'].map((m) => h('button', {
            class: 'chip chip-wide' + (d.mode === m ? ' is-on' : '') + (m === 'TEST' ? ' chip-test' : ''),
            'aria-pressed': d.mode === m ? 'true' : 'false',
            onclick: () => { d.mode = m; ui.draftDirty = true; ui.settingsMsg = null; render(); },
          }, m === 'TEST' ? 'TEST (practice)' : 'LIVE (the real sale)')),
        ),
        h('small', { class: 'muted' }, `Now ${st.mode}. Last changed ${st.updated_by ? `by ${st.updated_by}` : 'at setup'}.`),
      ),
      ui.settingsError ? h('div', { class: 'alert alert-stop', role: 'alert' }, ui.settingsError) : null,
      ui.settingsMsg ? h('div', { class: 'alert alert-done' }, ui.settingsMsg) : null,
      h('div', { class: 'nav-row nav-row-start' },
        h('button', { class: 'btn btn-primary', disabled: ui.settingsBusy, onclick: save }, ui.settingsBusy ? 'Saving…' : 'Save settings'),
        ui.draftDirty ? h('button', { class: 'btn btn-quiet', onclick: () => { ui.draftDirty = false; ui.draft = null; render(); } }, 'Undo changes') : null,
      ),
    );
  }

  // ---------- Import ----------
  function readFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const rows = parseCSV(reader.result);
      if (rows.length < 2) {
        ui.imp = { fileName: file.name, error: 'This file has no rows. Save the "Orders" sheet as CSV and choose it again.' };
      } else {
        const headers = rows[0].map((x) => x.trim());
        ui.imp = { fileName: file.name, headers, rows: rows.slice(1), mapping: guessColumns(headers) };
      }
      render();
    };
    reader.onerror = () => { ui.imp = { fileName: file.name, error: 'The file could not be read.' }; render(); };
    reader.readAsText(file);
  }

  function buildPreview(imp) {
    const existing = new Map(store.state.preorders.map((p) => [orderKey(p.order_id), p]));
    const lines = [];
    let skipped = 0;
    const firstLine = new Map();
    imp.rows.forEach((cells, i) => {
      const get = (key) => (imp.mapping[key] >= 0 ? String(cells[imp.mapping[key]] ?? '').trim() : '');
      const rec = {
        order_id: get('order_id'),
        name: get('name'),
        email: get('email') || null,
        payment_method: get('payment_method') || null,
        qty: parseQty(get('qty')),
        amount_paid: parseAmount(get('amount_paid')),
        amount_billed: parseAmount(get('amount_billed')),
        amount_check: get('amount_check') || null,
        notes: get('notes') || null,
      };
      if (!rec.order_id && !rec.name) { skipped++; return; }
      const line = { n: i + 2, rec, problems: [], warnings: [], status: 'new' };
      const key = orderKey(rec.order_id);
      if (!rec.order_id) line.problems.push('No Order ID');
      else if (!key) line.problems.push('Order ID has no letters or numbers');
      if (!rec.name) line.problems.push('No name');
      if (!rec.qty || rec.qty < 1) line.problems.push('No copies');
      if (key) {
        if (firstLine.has(key)) {
          const first = firstLine.get(key);
          line.problems.push(`Same Order ID as line ${first.n}`);
          if (!first.problems.some((x) => x.startsWith('Same Order ID'))) first.problems.push(`Same Order ID as line ${line.n}`);
        } else {
          firstLine.set(key, line);
        }
      }
      if (!isAmountCheckOk(rec.amount_check)) line.warnings.push(`Amount Check is ${rec.amount_check ? `"${rec.amount_check}"` : 'blank'}`);
      if (!(rec.amount_paid > 0)) line.warnings.push('Amount paid is blank');
      const old = existing.get(key);
      if (old) {
        const picked = store.preorderStatus(old).picked;
        if (rec.qty && rec.qty < picked) line.problems.push(`${picked} already picked up`);
        const same = old.name === rec.name && (old.email || null) === rec.email
          && (old.payment_method || null) === rec.payment_method && old.qty === rec.qty
          && (old.amount_paid ?? null) === rec.amount_paid && (old.amount_billed ?? null) === rec.amount_billed
          && (old.amount_check || null) === rec.amount_check && (old.notes || null) === rec.notes;
        line.status = same ? 'same' : 'update';
      }
      lines.push(line);
    });
    const good = lines.filter((l) => !l.problems.length);
    const bad = lines.filter((l) => l.problems.length);
    const fileKeys = new Set(good.map((l) => orderKey(l.rec.order_id)));
    const notInFile = store.state.preorders.filter((p) => !fileKeys.has(orderKey(p.order_id)));
    const copiesAfter = sum(good, (l) => l.rec.qty) + sum(notInFile, (p) => p.qty);
    const remainingAfter = Number(store.state.settings.delivered_copies) - copiesAfter - store.walkupSold();
    return { lines, good, bad, skipped, notInFile, copiesAfter, remainingAfter };
  }

  function viewImport() {
    const imp = ui.imp;
    const picker = h('input', {
      id: 'import-file', type: 'file', accept: '.csv,text/csv', class: 'file-input',
      onchange: (e) => { const f = e.target.files[0]; if (f) readFile(f); e.target.value = ''; },
    });
    const head = [
      h('h2', null, 'Import pre-orders'),
      h('p', { class: 'muted' }, 'In the pre-order spreadsheet, open the "Orders" tab, then File > Download > Comma-separated values (.csv). '
        + 'You can import again at any time: new orders are added, changed ones are updated, and nothing is deleted.'),
      h('label', { class: 'btn btn-secondary file-label' }, picker, imp ? 'Choose another CSV file' : 'Choose CSV file'),
    ];
    if (!imp) return h('section', { class: 'admin-section' }, head);
    if (imp.error && !imp.rows) {
      return h('section', { class: 'admin-section' }, head, h('div', { class: 'alert alert-stop' }, imp.error));
    }

    const mappingUi = h('div', { class: 'mapping' },
      h('h3', null, `Columns in ${imp.fileName}`),
      h('div', { class: 'form-grid' },
        IMPORT_FIELDS.map((f) => h('label', { class: 'field' },
          h('span', null, f.label, f.required ? h('em', { class: 'req' }, ' (required)') : null),
          h('select', {
            onchange: (e) => { imp.mapping[f.key] = Number(e.target.value); imp.result = null; render(); },
          },
          h('option', { value: '-1', selected: imp.mapping[f.key] === -1 }, '(not in this file)'),
          imp.headers.map((hd, i) => h('option', { value: String(i), selected: imp.mapping[f.key] === i }, hd || `Column ${i + 1}`)),
          ))),
      ),
    );

    const missing = IMPORT_FIELDS.filter((f) => f.required && imp.mapping[f.key] < 0);
    if (missing.length) {
      return h('section', { class: 'admin-section' }, head, mappingUi,
        h('div', { class: 'alert alert-stop' }, `Choose the column for: ${missing.map((f) => f.label).join(', ')}.`));
    }

    const pv = buildPreview(imp);
    const warnCount = pv.good.filter((l) => l.warnings.length).length;
    const newCount = pv.good.filter((l) => l.status === 'new').length;
    const updCount = pv.good.filter((l) => l.status === 'update').length;

    const doImport = async () => {
      if (!pv.good.length || imp.busy) return;
      if (pv.bad.length && !(await app.confirm(
        `${pv.bad.length === 1 ? '1 line has a problem' : `${pv.bad.length} lines have problems`} and will be skipped. Import the other ${pv.good.length} orders?`,
        'Import and skip'))) return;
      imp.busy = true;
      imp.error = null;
      render();
      try {
        imp.result = await store.adminRpc('admin_import_preorders', {
          p_rows: pv.good.map((l) => l.rec), p_staff: app.device().staff,
        });
      } catch (error) {
        imp.error = error.message;
      }
      imp.busy = false;
      render();
    };

    const table = h('div', { class: 'table-wrap' },
      h('table', { class: 'preview' },
        h('thead', null, h('tr', null,
          ['Line', 'Order ID', 'Name', 'Copies', 'Method', 'Paid', 'Billed', 'Amount Check', 'Result'].map((t) => h('th', null, t)))),
        h('tbody', null, pv.lines.map((l) => h('tr', {
          class: l.problems.length ? 'row-stop' : l.warnings.length ? 'row-warn' : '',
        },
        h('td', null, String(l.n)),
        h('td', null, l.rec.order_id),
        h('td', null, l.rec.name),
        h('td', { class: 'num' }, l.rec.qty == null ? '' : String(l.rec.qty)),
        h('td', null, l.rec.payment_method || ''),
        h('td', { class: 'num' }, l.rec.amount_paid == null ? '' : money(l.rec.amount_paid)),
        h('td', { class: 'num' }, l.rec.amount_billed == null ? '' : money(l.rec.amount_billed)),
        h('td', null, l.rec.amount_check || ''),
        h('td', null, l.problems.length
          ? `Skipped: ${l.problems.join(', ')}`
          : [l.status === 'new' ? 'New' : l.status === 'update' ? 'Update' : 'No change',
            l.warnings.length ? `. Payment not confirmed (${l.warnings.join(', ')})` : ''].join('')),
        ))),
      ),
    );

    return h('section', { class: 'admin-section' }, head, mappingUi,
      h('h3', null, 'Check before importing'),
      h('ul', { class: 'check-list' },
        h('li', null, `${pv.good.length} orders, ${calendars(sum(pv.good, (l) => l.rec.qty))} in total`),
        h('li', null, `${newCount} new, ${updCount} updated, ${pv.good.length - newCount - updCount} unchanged`),
        warnCount ? h('li', { class: 'text-warn' }, `${warnCount} orders: payment not confirmed (Amount Check is not OK or Amount paid is blank). Staff will be asked to collect payment.`) : null,
        pv.bad.length ? h('li', { class: 'text-stop' }, `${pv.bad.length === 1 ? '1 line has a problem' : `${pv.bad.length} lines have problems`} and will be skipped (red rows). Fix them in the sheet and import again.`) : null,
        pv.skipped ? h('li', { class: 'muted' }, `${pv.skipped === 1 ? '1 line' : `${pv.skipped} lines`} without Order ID and name ignored (for example a total row).`) : null,
        pv.notInFile.length ? h('li', null, `${pv.notInFile.length} orders already in the app are not in this file. They will be kept.`) : null,
        h('li', { class: pv.remainingAfter < 0 ? 'text-stop' : '' },
          `After import: ${pv.copiesAfter} copies reserved for pre-orders, ${pv.remainingAfter} left for walk-up sale.`),
      ),
      table,
      imp.error ? h('div', { class: 'alert alert-stop', role: 'alert' }, imp.error) : null,
      imp.result
        ? h('div', { class: 'alert alert-done' },
            `Imported: ${imp.result.added} new, ${imp.result.updated} updated, ${imp.result.unchanged} unchanged. `
            + `Now ${imp.result.orders} pre-orders (${imp.result.copies} copies); ${imp.result.remaining} left for walk-up sale.`)
        : h('div', { class: 'nav-row nav-row-start' },
            h('button', { class: 'btn btn-primary', disabled: imp.busy || !pv.good.length, onclick: doImport },
              imp.busy ? 'Importing…' : pv.bad.length
                ? `Import ${pv.good.length} orders, skip ${pv.bad.length}`
                : `Import ${pv.good.length} orders`),
            h('button', { class: 'btn btn-quiet', onclick: () => { ui.imp = null; render(); } }, 'Cancel'),
          ),
    );
  }

  // ---------- Print list ----------
  function viewPrint() {
    return h('section', { class: 'admin-section' },
      h('h2', null, 'Printed pre-order list'),
      h('p', { class: 'muted' }, 'A paper backup in case the internet stops: all pre-orders A to Z with a box to tick. Print it after the last import.'),
      h('button', { class: 'btn btn-secondary', onclick: () => app.printPreorders() }, 'Print the pre-order list'),
    );
  }

  // ---------- Export report ----------
  const REPORT_SHEETS = [
    { key: 'summary', label: 'Summary' },
    { key: 'sales', label: 'Walk-in Sales' },
    { key: 'preorders', label: 'Pre-orders' },
    { key: 'pickups', label: 'Pickups' },
    { key: 'cash', label: 'Cash Counts' },
  ];

  // what: 'xlsx' for the Excel file, or one sheet key for a CSV file
  async function exportReport(what) {
    if (ui.exportBusy) return;
    ui.exportBusy = what;
    ui.exportMsg = null;
    ui.exportError = null;
    render();
    try {
      // Start loading SheetJS while the data downloads
      const xlsxReady = what === 'xlsx' ? loadSheetJS() : null;
      xlsxReady?.catch(() => {}); // a failure is reported below, when it is awaited
      const data = await store.adminReportData();
      const generatedAt = Date.now();
      const report = buildReport({ ...data, generatedAt });
      let fileName;
      if (what === 'xlsx') {
        const XLSX = await xlsxReady;
        const book = XLSX.utils.book_new();
        for (const sheet of report.sheets) {
          const ws = XLSX.utils.aoa_to_sheet(sheet.rows);
          ws['!cols'] = columnWidths(sheet.rows).map((wch) => ({ wch }));
          if (sheet.key !== 'summary' && sheet.rows.length > 1) {
            ws['!autofilter'] = { ref: ws['!ref'] }; // filter buttons on the header row
          }
          XLSX.utils.book_append_sheet(book, ws, sheet.name);
        }
        fileName = reportFileName(generatedAt, null, report.testMode);
        XLSX.writeFile(book, fileName, { compression: true });
      } else {
        const sheet = report.sheets.find((x) => x.key === what);
        fileName = reportFileName(generatedAt, what, report.testMode);
        // \uFEFF tells Excel the file is UTF-8, so names with accents show correctly
        downloadBlob(new Blob(['\uFEFF' + toCSV(sheet.rows)], { type: 'text/csv;charset=utf-8' }), fileName);
      }
      ui.exportMsg = `Downloaded ${fileName}. Look in the Downloads folder.`;
    } catch (error) {
      ui.exportError = `Not downloaded: ${error.message}`;
    }
    ui.exportBusy = null;
    render();
  }

  function viewExport() {
    const busy = ui.exportBusy;
    return h('section', { class: 'admin-section' },
      h('h2', null, 'Export report'),
      h('p', { class: 'muted' },
        'One Excel file with 5 sheets: Summary, Walk-in Sales, Pre-orders, Pickups and Cash Counts. '
        + 'It reads the latest data from the database. In LIVE mode test records are left out. '
        + 'Times are Bali time (WITA). Money is a plain number (300000) so Excel can add it up.'),
      store.isTestMode()
        ? h('div', { class: 'alert alert-warn' }, 'The app is in TEST mode: the report includes test records, '
          + 'is named holiday-fair-report-TEST-(date) and says TEST DATA at the top of Summary.')
        : null,
      h('div', { class: 'nav-row nav-row-start' },
        h('button', { id: 'export-xlsx', class: 'btn btn-primary', disabled: !!busy, onclick: () => exportReport('xlsx') },
          busy === 'xlsx' ? 'Making the Excel file…' : 'Export report (Excel)'),
      ),
      h('h3', { class: 'export-sub' }, 'One sheet as CSV'),
      h('p', { class: 'muted' }, 'The same sheets as separate CSV files, for Google Sheets or other apps.'),
      h('div', { class: 'chip-row' },
        REPORT_SHEETS.map((x) => h('button', {
          class: 'btn btn-secondary btn-small', 'data-export': x.key, disabled: !!busy,
          onclick: () => exportReport(x.key),
        }, busy === x.key ? 'Downloading…' : `${x.label} (CSV)`)),
      ),
      ui.exportError ? h('div', { class: 'alert alert-stop', role: 'alert' }, ui.exportError) : null,
      ui.exportMsg ? h('div', { class: 'alert alert-done', role: 'status' }, ui.exportMsg) : null,
      h('p', { class: 'text-warn export-note' },
        'These files hold buyers\' names and emails. Keep them on this computer or the school drive only: '
        + 'do not upload them to GitHub or share them publicly, and delete them when they are no longer needed.'),
    );
  }

  // ---------- Delete test data ----------
  function viewReset() {
    const st = store.state;
    const testSales = st.sales.filter((x) => x.is_test).length;
    const testPickups = st.pickups.filter((x) => x.is_test).length;
    const run = async () => {
      if (ui.resetText !== 'RESET' || ui.resetBusy) return;
      ui.resetBusy = true;
      ui.resetError = null;
      ui.resetMsg = null;
      render();
      try {
        const r = await store.adminRpc('admin_reset_test_data', { p_confirm: 'RESET' });
        ui.resetMsg = `Deleted ${r.sales} test sales, ${r.pickups} test pick-ups and ${r.cash_counts} test cash counts.`;
        ui.resetText = '';
      } catch (error) {
        ui.resetError = error.message;
      }
      ui.resetBusy = false;
      render();
    };
    const button = h('button', { class: 'btn btn-stop', disabled: ui.resetBusy || ui.resetText !== 'RESET', onclick: run },
      ui.resetBusy ? 'Deleting…' : 'Delete test data');
    return h('section', { class: 'admin-section' },
      h('h2', null, 'Delete test data'),
      h('p', null, `Deletes only records marked as test: now ${testSales} sales and ${testPickups} pick-ups. Real sales, pre-orders and settings stay.`),
      h('label', { class: 'field field-short' },
        h('span', null, 'Type RESET to confirm'),
        h('input', {
          id: 'reset-confirm', type: 'text', autocomplete: 'off', value: ui.resetText,
          oninput: (e) => { ui.resetText = e.target.value.trim(); button.disabled = ui.resetBusy || ui.resetText !== 'RESET'; },
        })),
      ui.resetError ? h('div', { class: 'alert alert-stop', role: 'alert' }, ui.resetError) : null,
      ui.resetMsg ? h('div', { class: 'alert alert-done' }, ui.resetMsg) : null,
      h('div', { class: 'nav-row nav-row-start' }, button),
    );
  }

  // ---------- Drawing ----------
  function render() {
    if (!store.isAdminUnlocked()) {
      replaceContent(root, viewLocked());
      return;
    }
    if (!store.state.settings) {
      replaceContent(root, h('p', { class: 'muted' }, 'Loading…'));
      return;
    }
    replaceContent(root,
      h('div', { class: 'admin-bar' },
        h('span', null, 'Admin unlocked. It locks after 5 minutes without use.'),
        h('button', { class: 'btn btn-quiet btn-small', onclick: () => store.adminLock() }, 'Lock now'),
      ),
      viewSettings(),
      viewImport(),
      viewPrint(),
      viewExport(),
      viewReset(),
    );
  }

  return {
    el: root,
    render,
    refresh: render,
    onShow() {
      render();
      if (!store.isAdminUnlocked()) document.getElementById('admin-password')?.focus();
    },
    isBusy: () => false,
  };
}
