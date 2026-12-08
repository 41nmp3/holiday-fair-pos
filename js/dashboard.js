// Dashboard: the basic numbers for stock, pick-ups and money.
import { h, replaceContent, money, sum } from './util.js';
import * as store from './store.js';

export function createDashboardView() {
  const root = h('section', { class: 'view view-dashboard', 'aria-label': 'Dashboard' });

  function stat(label, value, extra) {
    return h('div', { class: String(value).startsWith('Rp') ? 'stat stat-money' : 'stat' },
      h('div', { class: 'stat-value' }, value),
      h('div', { class: 'stat-label' }, label),
      extra ? h('div', { class: 'stat-extra muted' }, extra) : null,
    );
  }

  function render() {
    const st = store.state;
    if (!st.settings) {
      replaceContent(root, h('p', { class: 'muted' }, 'Loading…'));
      return;
    }
    const delivered = Number(st.settings.delivered_copies);
    const reserved = store.reservedCopies();
    const sold = store.walkupSold();
    const left = store.walkupRemaining();

    const statuses = st.preorders.map((p) => ({ p, ...store.preorderStatus(p) }));
    const pickedCopies = sum(statuses, (x) => x.picked);
    const waitingCopies = sum(statuses, (x) => Math.max(x.left, 0));
    const ordersDone = statuses.filter((x) => x.left <= 0).length;
    const ordersPartial = statuses.filter((x) => x.left > 0 && x.picked > 0).length;
    const ordersWaiting = statuses.filter((x) => x.left > 0).length;
    const ordersUnpaid = statuses.filter((x) => x.left > 0 && !x.paid).length;

    const sales = store.activeSales();
    const cashSales = sales.filter((x) => x.method === 'CASH');
    const qrisSales = sales.filter((x) => x.method === 'QRIS');
    const cashTotal = sum(cashSales, (x) => Number(x.amount) + Number(x.donation));
    const qrisTotal = sum(qrisSales, (x) => Number(x.amount) + Number(x.donation));
    const donations = sum(sales, (x) => x.donation);
    const calendarSales = sum(sales, (x) => x.amount);
    const walkupCount = sales.filter((x) => x.kind === 'walkup').length;
    const settledCount = sales.filter((x) => x.kind === 'preorder_payment').length;

    replaceContent(root,
      store.isTestMode()
        ? h('div', { class: 'alert alert-warn' }, 'TEST MODE: these numbers include test sales and pick-ups.')
        : null,
      h('h2', { class: 'dash-title' }, 'Calendars'),
      h('div', { class: 'stat-grid' },
        stat('Left for walk-up sale', String(left), left <= 0 ? 'Sold out' : null),
        stat('Sold at the fair', String(sold), `${walkupCount} sales`),
        stat('Reserved for pre-orders', String(reserved), `${st.preorders.length} orders`),
        stat('Delivered', String(delivered), 'Counted at setup'),
      ),
      h('h2', { class: 'dash-title' }, 'Pre-order pick-ups'),
      h('div', { class: 'stat-grid' },
        stat('Picked up', `${pickedCopies}`, `${ordersDone} orders complete${ordersPartial ? `, ${ordersPartial} partly` : ''}`),
        stat('Still to pick up', `${waitingCopies}`, `${ordersWaiting} orders`),
        stat('Payment not confirmed', String(ordersUnpaid), 'orders still to pick up'),
      ),
      h('h2', { class: 'dash-title' }, 'Money at the fair'),
      h('div', { class: 'stat-grid' },
        stat('Cash', money(cashTotal), `${cashSales.length} payments`),
        stat('QRIS', money(qrisTotal), `${qrisSales.length} payments`),
        stat('Donations', money(donations)),
        stat('Total collected', money(cashTotal + qrisTotal),
          `Calendars ${money(calendarSales)}${settledCount ? `, incl. ${settledCount} pre-order payments` : ''}`),
      ),
    );
  }

  return { el: root, render, refresh: render, onShow: render, isBusy: () => false };
}
