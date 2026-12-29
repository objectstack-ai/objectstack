// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive a running HotERP through one order of its demo company, from the customer to the payment, and
// photograph every screen the film shows. Each step is done by the person whose work it is.
//
// The buttons that the film shows are pressed here, on the screen. The steps between them, which no scene
// shows, go over the same REST actions, signed in as the person who does them. Every number the voice says
// is compared with what the server answers: another number stops the run.

import { Refusal } from './refusal.mjs';
import { openScreens, PHONE, union, VIEW, WAIT_MS } from './screens.mjs';

const PLAN_MS = 150_000; // a plan begins within a minute, and is calculated in seconds

/** The REST API as one person of the demo company. */
async function personAt(base, { email, password }) {
  const signIn = await fetch(`${base}/api/v1/auth/sign-in/email`, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify({ email, password }),
  });
  if (!signIn.ok) throw new Refusal(4, `sign-in as ${email} answered ${signIn.status}: ${await signIn.text()}`);
  const cookie = signIn.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const call = async (method, path, body) => {
    const res = await fetch(`${base}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', origin: base, cookie }, body: body && JSON.stringify(body) });
    const answer = await res.text();
    if (!res.ok) throw new Refusal(5, `${email}: ${method} ${path} answered ${res.status}: ${answer.slice(0, 400)}`);
    return JSON.parse(answer);
  };
  return {
    rows: async (object) => (await call('GET', `/data/${object}?limit=500`)).records,
    create: async (object, fields) => (await call('POST', `/data/${object}`, fields)).record,
    press: async (object, action, id, params = {}) => (await call('POST', `/actions/${object}/${action}/${id}`, { params })).data ?? {},
    pressTicked: async (object, action, ids, params = {}) => (await call('POST', `/actions/${object}/${action}`, { params: { ...params, _selectedIds: ids } })).data ?? {},
    start: (object, action) => call('POST', `/actions/${object}/${action}`, { params: {} }),
  };
}

const same = (what, got, wanted) => {
  if (Number.isFinite(wanted) ? Number(got) !== wanted : got !== wanted) throw new Refusal(5, `the film says ${what} ${wanted}, and HotERP has ${got}`);
};
/** The table goes on beyond the right edge of the screen; a lift can show only what was photographed. */
const inFrame = ([x, y, w, h]) => [x, y, Math.min(w, VIEW.width - x), h];
const found = (row, what) => { if (!row) throw new Refusal(5, `HotERP has no ${what}`); return row; };

export async function captureHoterp({ storyboard, ...run }) {
  const { base, log } = run;
  const { labels } = run.text;
  const { people, story } = storyboard;
  const shots = {};
  const screensOf = (who, view) => openScreens({ ...run, app: storyboard.app, persona: people[who], shots, ...(view ? { view } : {}) });
  const names = Object.keys(people);
  const api = Object.fromEntries(await Promise.all(names.map(async (who) => [who, await personAt(base, people[who])])));
  const byName = async (object, name) => found((await api.sales.rows(object)).find((r) => r.name === name), `${object} "${name}"`);
  const button = (page, label, scope = page) => scope.getByRole('button', { name: label, exact: true }).filter({ visible: true });
  const dialogOf = (page) => page.getByRole('dialog').or(page.getByRole('alertdialog')).filter({ visible: true });

  // ── the order comes in ─────────────────────────────────────────────────────

  const [customer, desk, chair, warehouse, shop] = await Promise.all([
    byName('erp_customer', labels.customer), byName('erp_item', labels.desk), byName('erp_item', labels.chair),
    byName('erp_warehouse', labels.warehouse), byName('erp_warehouse', labels.shop),
  ]);
  const promised = new Date(Date.now() + 18 * 864e5).toISOString().slice(0, 10);
  const order = await api.sales.create('erp_sales_order', { customer: customer.id, customer_order_number: story.theirNumber, warehouse: warehouse.id });
  const orderLine = await api.sales.create('erp_sales_order_line', { sales_order: order.id, item: desk.id, quantity: story.desks, promised_on: promised });
  same('the price of a desk is', orderLine.price * story.desks, story.total);
  await api.sales.press('erp_sales_order', 'erp_confirm_sales_order', order.id);
  log(`  ${order.order_number} is confirmed`);

  const sales = await screensOf('sales');
  const rowOf = (s, text) => s.main.getByRole('row').filter({ hasText: text });
  const cell = (row, column) => row.locator(`td[data-cell-column="${column}"]`);
  /** The part of a table from its head down to `row`, between two columns: a number with the words that say what it is. */
  const part = async (s, row, from, to, what) => {
    const boxes = [];
    for (const column of [from, to]) {
      const one = cell(row, column).first();
      boxes.push(await s.box(one, `${what}, column ${column}`));
      const index = await one.evaluate((td) => td.cellIndex);
      boxes.push(await s.box(row.first().locator('xpath=ancestor::table[1]').locator('thead th').nth(index), `the head of the column ${column}`));
    }
    return inFrame(union(boxes));
  };
  const field = (s, name) => s.main.locator(`[data-detail-field="${name}"]`);
  const menu = async (s, name) => {
    s.at(name);
    await (await s.must(s.page.getByTestId('sidebar-app-menu-trigger'), 'the name of the module at the top left')).click();
    const list = s.page.getByTestId('sidebar-app-menu');
    for (const module of labels.modules[name]) await s.must(list.getByTitle(module, { exact: true }), `the module "${module}"`);
    await s.page.waitForTimeout(700);
    await s.shoot([], { menu: await s.box(list, 'the menu of modules') });
    await s.page.keyboard.press('Escape');
  };

  sales.at('salesOverview');
  await sales.open('/dashboard/erp_sales_home');
  await sales.shoot([]);
  await menu(sales, 'menuSales');

  sales.at('order');
  await sales.open(`/erp_sales_order/record/${order.id}`);
  const line = rowOf(sales, labels.desk);
  await sales.shoot([labels.customer, labels.confirmed], {
    line: await part(sales, line, 'item', 'promised_on', 'the line of the order'),
    customer: await sales.box(sales.exact(labels.customer), `the customer "${labels.customer}"`),
    reserved: await part(sales, line.filter({ has: cell(sales.page, 'reserved_quantity').filter({ hasText: /^0\s/ }) }), 'reserved_quantity', 'reserved_quantity', '"0 piece" under Reserved'),
  });

  // ── the work order ─────────────────────────────────────────────────────────

  const making = await screensOf('production');
  making.at('makingOverview');
  await making.open('/dashboard/erp_production_home');
  await making.shoot([]);
  await menu(making, 'menuMaking');

  making.at('missing');
  await making.open(`/erp_sales_order/record/${order.id}`);
  const make = button(making.page, labels.make);
  await making.shoot([labels.customer], { make: await making.box(make, `the button "${labels.make}"`) });
  await make.first().click();
  const made = dialogOf(making.page).filter({ hasText: labels.madeTitle });
  making.at('made');
  await making.must(made, `the answer "${labels.madeTitle}"`);
  await making.page.waitForTimeout(700);
  await making.shoot([], { dialog: await making.box(made, 'the answer') });
  const workOrder = found((await api.production.rows('erp_work_order')).find((w) => w.sales_order_line === orderLine.id), 'work order for the line');
  same('the work order is for', workOrder.quantity, story.desks);
  await api.production.press('erp_work_order', 'erp_release_work_order', workOrder.id);
  const legs = found((await api.production.rows('erp_work_order_material')).find((m) => m.work_order === workOrder.id && m.item_code === story.leg), `material ${story.leg}`);
  same('the legs needed are', legs.required_quantity, story.legsNeeded);
  same('the legs here are', legs.reserved_quantity, story.legsHere);

  making.at('materials');
  await making.open(`/erp_work_order/record/${workOrder.id}`);
  const legRow = rowOf(making, labels.leg);
  await (await making.must(legRow, `the material "${labels.leg}"`)).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await making.settle();
  await making.shoot([], {
    legs: await part(making, legRow, 'item', 'reserved_quantity', `the material "${labels.leg}"`),
    here: await making.box(cell(legRow, 'reserved_quantity').filter({ hasText: `${story.legsHere} piece` }), `${story.legsHere} reserved`),
  });

  // ── the plan, and what it suggests to order ────────────────────────────────

  await api.production.start('erp_suggestion', 'erp_calculate_plan');
  log('  the plan is being calculated, as it is every night');
  const suggested = async () => (await api.production.rows('erp_suggestion')).filter((s) => s.status === 'open' && s.item_code === story.leg);
  const isOurs = (s) => String(s.what_for).includes(workOrder.order_number);
  for (const end = Date.now() + PLAN_MS; !(await suggested()).some(isOurs);) {
    if (Date.now() > end) throw new Refusal(5, `the plan suggests no ${story.leg} for ${workOrder.order_number}: is OS_AUTOMATION_SCHEDULED_WORK_ENABLED set?`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  const ours = (await suggested()).find(isOurs);
  same('the legs to order are', ours.quantity, story.legsToOrder);
  // An older suggestion for the same item, to fill the stock up, has to be ordered before ours.
  const older = (await suggested()).filter((s) => s.id !== ours.id && s.start_on < ours.start_on);
  if (older.length) await api.purchasing.pressTicked('erp_suggestion', 'erp_order_suggestions', older.map((s) => s.id));

  const buying = await screensOf('purchasing');
  buying.at('suggested');
  await buying.open('/erp_suggestion/view/to_order');
  const suggestion = rowOf(buying, workOrder.order_number);
  const tick = suggestion.getByRole('checkbox');
  await buying.shoot([], { row: await part(buying, suggestion, 'item', 'needed_on', 'the suggestion for our work order'), tick: await buying.box(tick, 'its box') });
  await tick.first().click();
  await buying.page.waitForTimeout(700);
  const orderIt = button(buying.page, labels.order, buying.page.locator('[role=region]')).last();
  buying.at('ticked');
  await buying.shoot([], { order: await buying.box(orderIt, `the button "${labels.order}"`) });
  await orderIt.click();
  const ask = dialogOf(buying.page);
  const sendIt = button(buying.page, labels.order, ask).last();
  await buying.must(sendIt, `the button "${labels.order}" in the question`);
  await buying.page.waitForTimeout(700);
  buying.at('asked');
  await buying.shoot([], { order: await buying.box(sendIt, `the button "${labels.order}" in the question`) });
  await sendIt.click();
  const ordered = dialogOf(buying.page).filter({ hasText: /PO-\d+/ });
  buying.at('ordered');
  await buying.must(ordered, 'the number of the purchase order');
  await buying.page.waitForTimeout(700);
  await buying.shoot([], { dialog: await buying.box(ordered, 'the answer') });
  const purchase = /PO-\d+/.exec(await ordered.first().innerText())[0];
  const bought = found((await api.purchasing.rows('erp_purchase_order')).find((p) => p.order_number === purchase), purchase);
  await api.purchasing.press('erp_purchase_order', 'erp_confirm_purchase_order', bought.id);
  const receipt = await api.purchasing.press('erp_purchase_order', 'erp_receive', bought.id);
  await api.stock.press('erp_purchase_receipt', 'erp_post_receipt', receipt.id);
  log(`  ${purchase} is received`);

  // ── the workshop, on a phone ───────────────────────────────────────────────

  const operations = (await api.production.rows('erp_work_order_operation')).filter((o) => o.work_order === workOrder.id);
  const operation = (name) => found(operations.find((o) => o.name === name), `operation "${name}"`);
  await api.shopFloor.press('erp_work_order_operation', 'erp_report_operation', operation(labels.cut).id, { good_quantity: story.desks, minutes: 195 });
  const floor = await screensOf('shopFloor', PHONE);
  floor.at('phoneTask');
  await floor.open(`/erp_work_order_operation/record/${operation(labels.assemble).id}`);
  const report = button(floor.page, labels.report);
  await floor.shoot([], { report: await floor.box(report, `the button "${labels.report}"`) });
  await report.first().click();
  const good = floor.page.getByRole('spinbutton', { name: labels.good }).or(floor.page.getByLabel(labels.good, { exact: true })).filter({ visible: true }).first();
  await (await floor.must(good, `the field "${labels.good}"`)).fill(String(story.desks));
  await floor.page.waitForTimeout(700);
  const post = button(floor.page, labels.report, dialogOf(floor.page)).last();
  floor.at('phoneReport');
  await floor.shoot([], { good: await floor.box(good, `the field "${labels.good}"`), report: await floor.box(post, `the button "${labels.report}"`) });
  await post.click();
  await dialogOf(floor.page).first().waitFor({ state: 'hidden', timeout: WAIT_MS });
  floor.at('phoneDone');
  await floor.must(floor.page.getByText(/RP-\d+ is posted/), 'the number of the report');
  await floor.page.waitForTimeout(500);
  await floor.shoot([], {});

  making.at('worked');
  await making.open(`/erp_work_order/record/${workOrder.id}`);
  const after = found((await api.production.rows('erp_work_order')).find((w) => w.id === workOrder.id), 'work order');
  same('the desks made are', after.made_quantity, story.desks);
  await making.shoot([], {
    progress: await making.box(making.exact(labels.progress).locator('xpath=ancestor::section[1]'), `the section "${labels.progress}"`),
    operations: union([await making.box(rowOf(making, labels.cut), labels.cut), await making.box(rowOf(making, labels.assemble), labels.assemble)]),
    legs: await part(making, rowOf(making, labels.leg), 'item', 'used_quantity', labels.leg),
  });

  // ── what is not there does not go out ──────────────────────────────────────

  const movement = await api.stock.create('erp_stock_movement', { movement_type: 'issue', reason: 'sale', from_warehouse: shop.id });
  await api.stock.create('erp_stock_movement_line', { stock_movement: movement.id, item: chair.id, quantity: story.chairsAsked });
  const stock = await screensOf('stock');
  await stock.open('/erp_stock_balance');
  await menu(stock, 'menuStock');
  stock.at('issue');
  await stock.open(`/erp_stock_movement/record/${movement.id}`);
  const postIt = button(stock.page, labels.post);
  await stock.shoot([], { post: await stock.box(postIt, `the button "${labels.post}"`), line: await stock.box(rowOf(stock, labels.chair), 'the chairs') });
  await postIt.first().click();
  const sure = button(stock.page, labels.post, dialogOf(stock.page)).last();
  await stock.must(sure, `the button "${labels.post}" in the question`);
  await stock.page.waitForTimeout(500);
  stock.at('issueAsked');
  await stock.shoot([], { post: await stock.box(sure, `the button "${labels.post}" in the question`) });
  await sure.click();
  stock.at('refused');
  const why = stock.page.getByText(labels.refusal, { exact: false }).filter({ visible: true });
  await stock.must(why, `the refusal "${labels.refusal}"`);
  await stock.page.waitForTimeout(700);
  const toast = stock.page.locator('[data-sonner-toast]').filter({ hasText: labels.refusal });
  await stock.shoot([], { why: await stock.box((await toast.count()) ? toast : why.locator('xpath=ancestor-or-self::*[@role="alert" or @role="dialog" or @role="alertdialog"][1]').or(why), 'the refusal') });

  // ── delivered, billed and paid ─────────────────────────────────────────────

  const delivery = await api.stock.press('erp_sales_order', 'erp_deliver', order.id);
  await api.stock.press('erp_delivery', 'erp_post_delivery', delivery.id);
  const { drafts: [bill] } = await api.accounts.press('erp_sales_order', 'erp_bill_sales_orders', order.id);
  same('the bill is for', bill.total, story.total);
  await api.accounts.press('erp_sales_bill', 'erp_post_sales_bill', bill.id);
  const account = found((await api.accounts.rows('erp_money_account')).find((a) => a.name === labels.account), labels.account);
  const payment = await api.accounts.press('erp_sales_bill', 'erp_receive_for_sales_bill', bill.id, { money_account: account.id });
  await api.accounts.press('erp_customer_payment', 'erp_post_customer_payment', payment.id);

  sales.at('settled');
  await sales.open(`/erp_sales_order/record/${order.id}`);
  await sales.shoot([labels.confirmed], {
    delivered: await sales.box(field(sales, 'delivered').filter({ hasText: labels.all }), `the field "${labels.delivered}"`),
    billed: await sales.box(field(sales, 'billed').filter({ hasText: labels.all }), `the field "${labels.billed}"`),
  });

  const money = await screensOf('accounts');
  money.at('paid');
  await money.open(`/erp_customer_payment/record/${payment.id}`);
  await money.shoot([labels.posted, labels.customer], {
    amount: await money.box(field(money, 'amount'), `the field "${labels.amount}"`),
    line: await money.box(rowOf(money, bill.number), `the bill ${bill.number}`),
  });

  // ── every number says where it came from ───────────────────────────────────

  stock.at('ledger');
  await stock.open(`/erp_item/record/${desk.id}`);
  await (await stock.must(stock.page.getByRole('tab').filter({ hasText: labels.ledger }), `the tab "${labels.ledger}"`)).click();
  await stock.settle();
  const entries = stock.page.getByRole('tabpanel').filter({ visible: true }).getByRole('row');
  const out = entries.filter({ hasText: /DL-\d+/ }).filter({ hasText: `-${story.desks} piece` });
  const into = entries.filter({ hasText: /RP-\d+/ }).filter({ hasText: `${story.desks} piece` });
  await stock.shoot([], { story: union([await stock.box(out, 'the delivery in the ledger'), await stock.box(into, 'the report in the ledger')]) });

  await Promise.all([sales, making, buying, floor, stock, money].map((s) => s.context.close()));
  return shots;
}
