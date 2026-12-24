// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive HotCRM, in the language of the storyboard, through the short films: who sees what, the dashboards, one
// set of deals in several views, a deletion taken back, a sheet imported, a public form that becomes a lead, a
// discount that needs approval, and a field added in Studio.
//
// The walks share one database, so their order matters: the lists and figures are filmed before anything is
// added, and the recycle bin before an undone import fills it.

import { readFileSync } from 'node:fs';

import { Refusal } from './refusal.mjs';
import { openScreens, union, VIEW, WAIT_MS } from './screens.mjs';

const FORM = { width: 900, height: 1200 }; // tall, so the whole public form fits

/** Give the demo people the names the films call them by, each through their own account. */
export async function rename(browser, base, people) {
  for (const { name, ...persona } of Object.values(people)) {
    const context = await browser.newContext();
    const post = (path, data) => context.request.post(`${base}/api/v1/auth/${path}`, { data, headers: { origin: base } });
    const signIn = await post('sign-in/email', persona);
    const renamed = signIn.ok() ? await post('update-user', { name }) : signIn;
    await context.close();
    if (!renamed.ok()) throw new Refusal(4, `naming ${persona.email} "${name}" answered ${renamed.status()}`);
  }
}

/** Write a draft quote for a deal, as the salesperson, when the sample data has none that may be shown. */
async function quoteFor({ deal, name, lines }, base, request) {
  const call = async (method, path, data) => {
    const answer = await request.fetch(`${base}/api/v1/data/${path}`, { method, data, headers: { origin: base } });
    if (!answer.ok()) throw new Refusal(4, `${method} ${path} answered ${answer.status()}: ${(await answer.text()).slice(0, 200)}`);
    return answer.json();
  };
  const find = async (object, field, value) => {
    const { records } = await call('GET', `${object}?limit=200`);
    return records.find((record) => record[field] === value) ?? (() => { throw new Refusal(4, `no ${object} with ${field} "${value}"`); })();
  };
  const { id, crm_account, primary_contact } = await find('crm_opportunity', 'name', deal);
  const { crm_price_book, quote_date, expiration_date } = await find('crm_quote', 'status', 'draft');
  const made = await call('POST', 'crm_quote', { name, crm_opportunity: id, crm_account, crm_contact: primary_contact, crm_price_book, quote_date, expiration_date, status: 'draft' });
  const quote = made.record ?? made;
  for (const [i, [sku, quantity]] of lines.entries()) {
    const product = await find('crm_product', 'sku', sku);
    await call('POST', 'crm_quote_line_item', { crm_quote: quote.id, crm_product: product.id, quantity, unit_price: product.unit_price ?? product.list_price, list_price: product.unit_price ?? product.list_price, line_number: i + 1 });
  }
  return quote.quote_number;
}

export async function captureShorts({ browser, base, storyboard, text, dir, log, only }) {
  const { labels: L, app, studio, setup, people, visitor, quote, field, views, lost, sheet } = storyboard;
  const shots = {};
  const as = (who, at = app) => openScreens({ browser, base, app: at, persona: { email: people[who].email, password: people[who].password }, text, dir, log, shots });
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const row = (page, label) => page.getByRole('row').filter({ hasText: label });
  const toastGone = async (page) => {
    await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
    await page.waitForTimeout(500);
  };
  await rename(browser, base, people);

  const walks = {
    async access() {
      for (const [who, accounts, deals, sum] of [['manager', 9, 10, '2,017,500.00'], ['europe', 2, 3, '226,500.00']]) {
        const s = await as(who);
        for (const [name, object, count] of [['Accounts', 'crm_account', accounts], ['Deals', 'crm_opportunity', deals]]) {
          s.at(`${who}${name}`);
          await s.open(`/${object}`);
          const rows = s.page.locator('tbody').getByRole('row');
          const seen = s.exact(`${count} ${L.records}`);
          const boxes = {
            count: await s.textBox(seen, `"${count} ${L.records}"`),
            table: union([await s.box(rows, 'the first row'), await s.box(seen, 'the count')]),
          };
          if (name === 'Deals') boxes.sum = await s.box(s.main.getByText(sum, { exact: false }).last(), `the sum ${sum}`);
          await s.shoot([], boxes);
        }
        await s.context.close();
      }
    },

    async dashboard() {
      const s = await as('manager');
      const { page } = s;
      s.at('home');
      await s.open('/dashboard/executive_dashboard');
      await s.shoot([L.revenueYear, L.activeAccounts], {
        revenue: await s.box(s.card(L.revenueYear), L.revenueYear),
        customers: await s.box(s.card(L.activeAccounts), L.activeAccounts),
        trend: await s.box(s.card(L.revenueTrend), L.revenueTrend),
        industries: await s.box(s.card(L.byIndustry), L.byIndustry),
      });
      s.at('overview');
      await s.open('/dashboard/crm_overview_dashboard');
      const period = s.main.getByText(L.thisQuarter, { exact: true });
      await s.shoot([], { period: await s.box(period, L.thisQuarter) });
      s.at('periods');
      await period.first().click();
      const next = page.getByText(L.nextQuarter, { exact: true }).last();
      await page.waitForTimeout(500);
      await s.shoot([], { next: await s.box(next, L.nextQuarter) });
      s.at('nextQuarter');
      await next.click();
      await s.settle();
      await s.must(s.exact(L.negotiation), `the stage "${L.negotiation}" in the chart`);
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(400);
      await s.shoot([], {
        open: await s.box(s.card(L.openDeals), 'the open deals'),
        stages: await s.box(s.card(L.byStage), 'the stages'),
      });
      s.at('owners');
      await s.exact(L.byOwner).first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await s.settle();
      await s.shoot([people.north.name], { table: await s.box(s.main.locator('table').last(), 'the owners') });
      await s.context.close();
    },

    async views() {
      const s = await as('north');
      const { page } = s;
      const deal = () => s.exact(views.deal).first();
      s.at('tableBefore');
      await s.open('/crm_opportunity');
      await s.shoot([], { row: await s.box(row(page, views.deal), `the row of ${views.deal}`) });
      s.at('board');
      await s.open('/crm_opportunity/view/pipeline_kanban');
      const target = await s.box(s.exact(views.beside), views.beside);
      const card = await s.box(deal(), views.deal);
      await s.shoot([], { deal: card });
      s.at('boardDrag');
      await page.mouse.move(card[0] + 30, card[1] + 8);
      await page.mouse.down();
      await page.mouse.move(card[0] + 60, card[1] + 20, { steps: 5 });
      // Further right the board scrolls on by itself, up to the last column.
      await page.mouse.move(target[0] - 20, target[1] + 60, { steps: 15 });
      await page.waitForTimeout(300);
      await s.shoot([], {}, { held: true });
      s.at('boardMoved');
      await page.mouse.up();
      await toastGone(page);
      await s.settle();
      await s.shoot([], { deal: await s.box(deal(), views.deal) });
      s.at('table');
      await s.open('/crm_opportunity');
      const line = row(page, views.deal).first();
      await s.shoot([], {
        row: await s.box(line, `the row of ${views.deal}`),
        stage: await s.box(line.getByText(views.stage, { exact: true }), `the stage "${views.stage}"`),
        chance: await s.box(line.getByText(views.chance, { exact: true }), `the chance "${views.chance}"`),
      });
      s.at('calendar');
      await s.open('/crm_opportunity/view/close_date_calendar');
      const next = button(page, L.nextPeriod);
      await s.shoot([], { next: await s.box(next, L.nextPeriod) });
      s.at('calendarNext');
      await next.first().click();
      await s.settle();
      await s.shoot([], {});
      s.at('gantt');
      await s.open('/crm_contract/view/contract_gantt');
      await s.shoot([views.contract], {});
      await s.context.close();
    },

    async 'recycle-bin'() {
      const s = await as('admin');
      const { page } = s;
      const title = `${lost.name} - ${lost.company}`;
      s.at('lead');
      await s.open('/crm_lead');
      await s.exact(lost.name).first().click();
      await s.settle();
      const more = page.getByRole('button', { name: L.more }).last();
      await s.shoot([], { more: await s.box(more, 'the menu with more actions') });
      s.at('leadMenu');
      await more.click();
      await page.waitForTimeout(500);
      const remove = page.getByRole('menuitem', { name: L.delete });
      await s.shoot([], { remove: await s.box(remove, L.delete) });
      s.at('leadConfirm');
      await remove.click();
      const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      await s.must(ask.getByText(L.alsoDeletes), 'the warning about related records');
      await page.waitForTimeout(400);
      const sure = ask.getByRole('button', { name: L.delete, exact: true });
      await s.shoot([], { dialog: await s.box(ask, 'the question'), sure: await s.box(sure, `"${L.delete}" in the question`) });
      await sure.click();
      await s.must(page.getByText(L.inBin), L.inBin);
      await s.context.close();

      const a = await as('admin', setup);
      a.at('bin');
      await a.open('/component/data/recycle-bin');
      const gone = row(a.page, title).first();
      const back = gone.getByRole('button', { name: L.restore });
      await a.shoot([], { row: await a.box(gone, `${title} in the recycle bin`), restore: await a.box(back, L.restore) });
      a.at('binRestored');
      await back.click();
      const toast = await a.must(a.page.getByText(L.restored), L.restored);
      await a.page.waitForTimeout(700);
      await a.shoot([], { toast: await a.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message') });
      const list = await as('admin');
      list.at('leadBack');
      await list.open('/crm_lead');
      await list.exact(lost.name).first().click();
      await list.settle();
      await (await list.must(list.tab(L.campaignMembers), `the tab "${L.campaignMembers}"`)).click();
      await list.settle();
      await list.shoot([title], { related: await list.box(row(list.page, /CM-/), 'the campaign member back on the lead') });
      await list.context.close();
      a.at('audit');
      await a.open('/component/audit/log');
      await button(a.page, L.writes).first().click();
      await a.settle();
      const entry = (what) => a.page.getByRole('row').filter({ hasText: title }).filter({ has: a.page.getByText(what, { exact: true }) }).first();
      await a.shoot([], { restored: await a.box(entry(L.restore), 'the restore in the log'), deleted: await a.box(entry(L.delete), 'the deletion in the log') });
      await a.context.close();
    },

    async 'excel-import'() {
      const s = await as('admin');
      const { page } = s;
      const dialog = page.getByRole('dialog').first();
      const openImport = async () => {
        await s.open('/crm_lead');
        await page.getByRole('button', { name: L.import }).first().click();
        await page.waitForTimeout(500);
        await page.getByRole('menuitem', { name: L.import, exact: true }).click();
        await s.must(dialog.getByText(L.importLeads), 'the import dialog');
        await page.waitForTimeout(800);
      };
      s.at('importOpen');
      await openImport();
      await s.shoot([], { dialog: await s.box(dialog, 'the import dialog') });
      s.at('importMapped');
      await dialog.locator('input[type=file]').first().setInputFiles({
        name: sheet.name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: readFileSync(new URL(sheet.file, import.meta.url)),
      });
      await s.settle();
      // A saved mapping is chosen at first; without it, the headers match the fields by themselves.
      await dialog.getByText(L.savedMapping, { exact: true }).first().click();
      await page.getByRole('option', { name: L.manualMapping }).click();
      await s.settle();
      const matched = await dialog.getByText(L.autoMatched).count();
      if (matched !== sheet.columns) throw new Refusal(5, `${matched} of ${sheet.columns} columns matched by themselves`);
      await s.shoot([], { dialog: await s.box(dialog, 'the matched columns') });
      s.at('importChecked');
      await button(dialog, L.next).click();
      await s.settle();
      await s.must(dialog.getByText(L.line4), 'the error in line 4');
      const cell = dialog.locator('tbody tr').nth(3).locator('input').nth(2);
      const line = await s.box(dialog.locator('tbody tr').nth(3), 'line 4');
      await s.shoot([], { cell: await s.box(cell, 'the empty cell'), line });
      s.at('importFixed');
      await cell.fill(sheet.fix);
      await cell.press('Tab');
      await dialog.getByText(L.background).first().click();
      await page.waitForTimeout(700);
      const go = dialog.getByRole('button', { name: L.importRows });
      await s.shoot([], { cell: await s.box(cell, 'the corrected cell'), line, go: await s.box(go, L.importRows) });
      s.at('importDone');
      await go.click();
      await s.must(dialog.getByText(L.importDone), L.importDone);
      await toastGone(page);
      await s.shoot([L.created], { dialog: await s.box(dialog, 'the result') });
      s.at('importList');
      await s.open('/crm_lead');
      const rows = page.locator('tbody').getByRole('row');
      const five = [];
      for (const company of sheet.companies) five.push(await s.box(rows.filter({ hasText: company }), `the lead from ${company}`));
      await s.shoot([], { rows: union(five), count: await s.textBox(s.exact(`26 ${L.records}`), `26 ${L.records}`) });
      s.at('importHistory');
      await openImport();
      await button(dialog, L.history).click();
      const undo = dialog.getByRole('button', { name: L.undoImport }).first();
      await s.shoot([], { undo: await s.box(undo, L.undoImport) });
      s.at('importUndone');
      page.once('dialog', (question) => question.accept());
      await undo.click();
      await s.must(dialog.getByText(L.undone), L.undone);
      await toastGone(page);
      await s.shoot([], { row: await s.box(row(dialog, L.undone), 'the undone import') });
      s.at('importListAfter');
      await s.open('/crm_lead');
      await s.shoot([], { count: await s.textBox(s.exact(`21 ${L.records}`), `21 ${L.records}`) });
      await s.context.close();
    },

    async 'lead-form'() {
      const guest = await browser.newContext({ viewport: FORM, deviceScaleFactor: VIEW.scale, locale: text.browserLocale, reducedMotion: 'reduce' });
      const page = await guest.newPage();
      await page.goto(`${base}/forms/contact-us`, { waitUntil: 'domcontentloaded' });
      await button(page, L.submit).waitFor({ timeout: WAIT_MS });
      await page.waitForTimeout(1500);
      const input = (label) => page.getByLabel(label).first();
      const send = button(page, L.submit);
      const boxOf = async (l) => { const b = await l.boundingBox(); return [b.x, b.y, b.width, b.height]; };
      const shoot = async (name, boxes = {}) => {
        const file = `${dir}/${name}.png`;
        await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
        shots[name] = { file, boxes, size: [FORM.width, FORM.height] };
        log(`  ${text.id} ${name}: /forms/contact-us`);
      };
      await shoot('form0');
      await input(L.firstName).fill(visitor.first);
      await input(L.lastName).fill(visitor.last);
      await shoot('form1');
      await input(L.email).fill(visitor.email);
      await input(L.company).fill(visitor.company);
      await shoot('form2');
      await page.locator('[contenteditable=true]').first().click();
      await page.keyboard.type(visitor.need);
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(400);
      await shoot('form3', { send: await boxOf(send), fields: union([await boxOf(input(L.firstName)), await boxOf(input(L.company))]) });
      await send.click();
      await send.waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => { throw new Refusal(5, `the public form is still there after "${L.submit}"`); });
      await guest.close();

      const manager = await as('manager');
      manager.at('leads');
      await manager.open('/crm_lead');
      await manager.shoot([], {
        row: await manager.box(row(manager.page, visitor.company), `the lead from ${visitor.company}`),
        source: await manager.box(manager.exact(L.web, row(manager.page, visitor.company)), 'where the lead came from'),
      });
      // The app picks the owner, so the film follows whoever got this lead.
      const answer = await manager.context.request.get(`${base}/api/v1/data/crm_lead?limit=100&expand=owner_id`);
      const lead = JSON.stringify((await answer.json()).records?.find((r) => r.company === visitor.company) ?? {});
      const owner = Object.keys(people).find((who) => lead.includes(`"${people[who].name}"`));
      if (!owner) throw new Refusal(5, `the lead from ${visitor.company} went to nobody the film knows: ${lead.slice(0, 300)}`);
      await manager.context.close();

      const seller = await as(owner);
      seller.at('notice');
      await seller.open('/crm_lead/view/my_leads');
      await seller.page.locator('button:has(svg.lucide-bell)').first().click();
      await seller.settle();
      // The record beside the notice loads after the notice itself.
      await seller.must(seller.page.getByText(visitor.need), `the request from ${visitor.company} beside the notice`);
      const [x, y] = await seller.box(seller.page.getByText(L.newLead).first(), 'the notification');
      await seller.shoot([], { item: [x - 36, y - 30, 395, 84] });
      await seller.context.close();

      const admin = await as('admin', studio);
      admin.at('flow');
      await admin.open('/flow/lead_assignment');
      const node = (label) => admin.box(admin.page.locator('[role="button"]').filter({ has: admin.page.getByText(label, { exact: true }) }), `the step "${label}"`);
      await admin.shoot([], { start: await node(L.flowStart), due: await node(L.flowDue), tell: await node(L.flowTell) });
      await admin.context.close();
    },

    async discount() {
      const rep = await as('north');
      const number = quote.number ?? await quoteFor(quote, base, rep.context.request);
      rep.at('quote');
      await rep.open('/crm_quote');
      await rep.page.getByText(number).first().click();
      await rep.settle();
      await (await rep.must(rep.tab(L.details), `the tab "${L.details}"`)).click();
      await rep.settle();
      await rep.shoot([quote.name], { edit: await rep.box(button(rep.page, L.edit), L.edit) });
      rep.at('quoteOpen');
      await button(rep.page, L.edit).first().click();
      await rep.settle();
      // The first line of the quote; its approval rule reads the deepest line as well as the quote's own discount.
      const discount = rep.page.getByLabel(L.discount).first();
      await rep.must(discount, 'the discount of the first line');
      await rep.shoot([], { discount: await rep.box(discount, 'the discount') });
      rep.at('quoteEdit');
      await discount.fill(quote.discount);
      await rep.page.waitForTimeout(500);
      await rep.shoot([], { discount: await rep.box(discount, 'the discount'), save: await rep.box(button(rep.page, L.save), L.save) });
      rep.at('quoteSaved');
      await button(rep.page, L.save).first().click();
      await toastGone(rep.page);
      await rep.settle();
      await rep.must(rep.page.getByText(`${quote.discount}.00%`), 'the discount on the saved line');
      await rep.shoot([], { submit: await rep.box(button(rep.page, L.review), L.review) });
      rep.at('quoteLocked');
      await button(rep.page, L.review).first().click();
      await rep.must(rep.page.getByText(L.inApproval), L.inApproval);
      await toastGone(rep.page);
      await rep.settle();
      if (await button(rep.page, L.edit).count()) throw new Refusal(5, `the quote still has "${L.edit}" while it waits for approval`);
      const state = rep.page.getByText(L.inApproval).first();
      await rep.shoot([], {
        state: await rep.box(state, L.inApproval),
        actions: union([await rep.box(button(rep.page, L.recall), L.recall), await rep.box(button(rep.page, L.remind), L.remind)]),
      });

      const manager = await as('manager');
      manager.at('inbox');
      await manager.open('/component/approvals/inbox');
      const waiting = row(manager.page, L.quoteApproval).first();
      await manager.shoot([], {
        row: await manager.box(waiting, 'the request'),
        open: await manager.textBox(waiting.getByText(L.quoteApproval), 'the name of the request'),
      });
      manager.at('request');
      await waiting.getByText(L.quoteApproval).first().click();
      await manager.settle();
      const next = manager.page.getByRole('checkbox', { name: L.openNext });
      if (await next.count() && await next.first().isChecked()) await next.first().click();
      await manager.shoot([], {
        approve: await manager.box(button(manager.page, L.approve), L.approve),
        discount: await manager.box(manager.exact(L.maxDiscount), L.maxDiscount),
        total: await manager.box(manager.exact(L.totalPrice), L.totalPrice),
      });
      manager.at('requestConfirm');
      await button(manager.page, L.approve).first().click();
      await manager.page.waitForTimeout(800);
      const sure = manager.page.locator('[role=dialog],[role=alertdialog]').getByRole('button', { name: new RegExp(`${L.approve}|${L.confirm}`) }).last();
      await manager.shoot([], { confirm: await manager.box(sure, 'the confirming button') });
      manager.at('approved');
      await sure.click();
      await manager.page.waitForTimeout(1500);
      await toastGone(manager.page);
      await manager.settle();
      await manager.shoot([], { activity: await manager.box(manager.page.getByTestId('approval-decision-activity'), 'the approval activity') });
      await manager.context.close();
      await rep.context.close();
    },

    async 'add-field'() {
      const admin = await as('admin', studio);
      const { page } = admin;
      admin.at('object');
      await admin.open('/object/crm_opportunity');
      const add = page.getByRole('button', { name: L.addField }).first();
      await admin.shoot([], { add: await admin.box(add, L.addField) });
      admin.at('fieldNew');
      await add.click();
      const name = page.getByPlaceholder(L.newField);
      await admin.must(name, 'the name of the new field');
      await page.waitForTimeout(500);
      await admin.shoot([], { name: await admin.box(name, 'the name') });
      admin.at('fieldNamed');
      await name.fill(field.name);
      const type = page.getByRole('combobox').last();
      await admin.shoot([], { type: await admin.box(type, 'the type') });
      admin.at('fieldTypes');
      await type.click();
      await page.keyboard.type(field.type);
      await page.waitForTimeout(500);
      const choice = page.getByRole('option').filter({ hasText: field.type }).first();
      await admin.shoot([], { choice: await admin.box(choice, `the type "${field.type}"`) });
      admin.at('fieldReady');
      await choice.click();
      await page.waitForTimeout(500);
      await admin.shoot([], { create: await admin.box(button(page, L.create), L.create) });
      admin.at('fieldAdded');
      await button(page, L.create).click();
      await page.waitForTimeout(1500);
      await admin.shoot([], { save: await admin.box(button(page, L.save), L.save) });
      admin.at('fieldLive');
      await button(page, L.save).first().click();
      const toast = await admin.must(page.getByText(L.savedLive), L.savedLive);
      await page.waitForTimeout(700);
      await admin.shoot([], { toast: await admin.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message') });
      await admin.context.close();

      const rep = await as('north');
      rep.at('deal');
      await rep.open('/crm_opportunity');
      await rep.page.getByText(field.deal).first().click();
      await rep.settle();
      await (await rep.must(rep.tab(L.details), `the tab "${L.details}"`)).click();
      await rep.settle();
      await rep.shoot([field.deal], { edit: await rep.box(button(rep.page, L.edit), L.edit) });
      rep.at('dealEdit');
      await button(rep.page, L.edit).first().click();
      await rep.settle();
      const input = rep.page.locator('[data-detail-field-row]').filter({ hasText: field.name }).locator('input').first();
      await rep.must(input, `the field "${field.name}"`);
      await input.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await rep.page.waitForTimeout(500);
      const line = () => rep.box(rep.page.locator('[data-detail-field-row]').filter({ hasText: field.name }), `the line "${field.name}"`);
      const group = async () => ({ row: await line(), field: await rep.box(input, `the field "${field.name}"`), save: await rep.box(button(rep.page, L.save), L.save) });
      await rep.shoot([field.name], await group());
      rep.at('dealFilled');
      await input.fill(field.value);
      await rep.shoot([field.name], await group());
      rep.at('dealSaved');
      await button(rep.page, L.save).first().click();
      await rep.page.waitForTimeout(2500);
      const shown = await rep.must(rep.exact(field.name), `"${field.name}" on the saved record`);
      await shown.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await rep.page.waitForTimeout(500);
      await rep.shoot([], { row: await line() });
      await rep.context.close();
    },
  };
  for (const [name, walk] of Object.entries(walks)) if (!only || only === name) await walk();
  return shots;
}
