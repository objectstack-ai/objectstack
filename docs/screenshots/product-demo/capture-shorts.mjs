// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive a Chinese HotCRM through the short films: who sees what, the dashboards, one set of deals in several
// views, a deletion taken back, a sheet imported, a public form that becomes a lead, a discount that needs
// approval, and a field added in Studio.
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

export async function captureShorts({ browser, base, storyboard, text, dir, log, only }) {
  const { app, studio, setup, people, visitor, quote, field, views, lost, sheet } = storyboard;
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
          const seen = s.exact(`${count} 条记录`);
          const boxes = {
            count: await s.textBox(seen, `"${count} 条记录"`),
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
      await s.shoot(['年度累计收入', '活跃客户'], {
        revenue: await s.box(s.card('年度累计收入'), 'the card "年度累计收入"'),
        customers: await s.box(s.card('活跃客户'), 'the card "活跃客户"'),
        trend: await s.box(s.card('收入趋势'), 'the card "收入趋势"'),
        industries: await s.box(s.card('行业收入分布'), 'the card "行业收入分布"'),
      });
      s.at('overview');
      await s.open('/dashboard/crm_overview_dashboard');
      const period = s.main.getByText('本季度', { exact: true });
      await s.shoot([], { period: await s.box(period, '"本季度"') });
      s.at('periods');
      await period.first().click();
      const next = page.getByText('下季度', { exact: true }).last();
      await page.waitForTimeout(500);
      await s.shoot([], { next: await s.box(next, '"下季度"') });
      s.at('nextQuarter');
      await next.click();
      await s.settle();
      await s.must(s.exact('谈判'), 'the stage "谈判" in the chart');
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(400);
      await s.shoot([], {
        open: await s.box(s.card('进行中商机（所选期间）'), 'the open deals'),
        stages: await s.box(s.card('阶段管道分布'), 'the stages'),
      });
      s.at('owners');
      await s.exact('按负责人统计管道').first().evaluate((el) => el.scrollIntoView({ block: 'start' }));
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
      const next = button(page, '下一时段');
      await s.shoot([], { next: await s.box(next, '"下一时段"') });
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
      const more = page.getByRole('button', { name: /更多/ }).last();
      await s.shoot([], { more: await s.box(more, 'the menu with more actions') });
      s.at('leadMenu');
      await more.click();
      await page.waitForTimeout(500);
      const remove = page.getByRole('menuitem', { name: '删除' });
      await s.shoot([], { remove: await s.box(remove, '"删除"') });
      s.at('leadConfirm');
      await remove.click();
      const ask = page.getByRole('alertdialog').or(page.getByRole('dialog')).last();
      await s.must(ask.getByText(/同时会删除/), 'the warning about related records');
      await page.waitForTimeout(400);
      const sure = ask.getByRole('button', { name: '删除', exact: true });
      await s.shoot([], { dialog: await s.box(ask, 'the question'), sure: await s.box(sure, '"删除" in the question') });
      await sure.click();
      await s.must(page.getByText(/已移入回收站/), '"已移入回收站"');
      await s.context.close();

      const a = await as('admin', setup);
      a.at('bin');
      await a.open('/component/data/recycle-bin');
      const gone = row(a.page, title).first();
      const back = gone.getByRole('button', { name: '恢复' });
      await a.shoot([], { row: await a.box(gone, `${title} in the recycle bin`), restore: await a.box(back, '"恢复"') });
      a.at('binRestored');
      await back.click();
      const toast = await a.must(a.page.getByText(/已恢复/), '"已恢复"');
      await a.page.waitForTimeout(700);
      await a.shoot([], { toast: await a.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message') });
      const list = await as('admin');
      list.at('leadBack');
      await list.open('/crm_lead');
      await list.exact(lost.name).first().click();
      await list.settle();
      await (await list.must(list.tab('营销活动成员'), 'the tab "营销活动成员"')).click();
      await list.settle();
      await list.shoot([title], { related: await list.box(row(list.page, /CM-/), 'the campaign member back on the lead') });
      await list.context.close();
      a.at('audit');
      await a.open('/component/audit/log');
      await button(a.page, '写入').first().click();
      await a.settle();
      const entry = (what) => a.page.getByRole('row').filter({ hasText: title }).filter({ has: a.page.getByText(what, { exact: true }) }).first();
      await a.shoot([], { restored: await a.box(entry('恢复'), 'the restore in the log'), deleted: await a.box(entry('删除'), 'the deletion in the log') });
      await a.context.close();
    },

    async 'excel-import'() {
      const s = await as('admin');
      const { page } = s;
      const dialog = page.getByRole('dialog').first();
      const openImport = async () => {
        await s.open('/crm_lead');
        await page.getByRole('button', { name: /导入/ }).first().click();
        await page.waitForTimeout(500);
        await page.getByRole('menuitem', { name: '导入', exact: true }).click();
        await s.must(dialog.getByText('导入线索'), 'the import dialog');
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
      // A saved mapping for English headers is chosen at first; this sheet has Chinese ones.
      await dialog.getByText('线索导入（CSV）', { exact: true }).first().click();
      await page.getByRole('option', { name: /手动映射/ }).click();
      await s.settle();
      const matched = await dialog.getByText(/自动匹配 · /).count();
      if (matched !== sheet.columns) throw new Refusal(5, `${matched} of ${sheet.columns} columns matched by themselves`);
      await s.shoot([], { dialog: await s.box(dialog, 'the matched columns') });
      s.at('importChecked');
      await button(dialog, '下一步').click();
      await s.settle();
      await s.must(dialog.getByText(/第 4 行/), 'the error in line 4');
      const cell = dialog.locator('tbody tr').nth(3).locator('input').nth(2);
      const line = await s.box(dialog.locator('tbody tr').nth(3), 'line 4');
      await s.shoot([], { cell: await s.box(cell, 'the empty cell'), line });
      s.at('importFixed');
      await cell.fill(sheet.fix);
      await cell.press('Tab');
      await dialog.getByText('后台导入').first().click();
      await page.waitForTimeout(700);
      const go = dialog.getByRole('button', { name: /^导入 5 行/ });
      await s.shoot([], { cell: await s.box(cell, 'the corrected cell'), line, go: await s.box(go, '"导入 5 行"') });
      s.at('importDone');
      await go.click();
      await s.must(dialog.getByText('导入完成'), '"导入完成"');
      await toastGone(page);
      await s.shoot(['新建 5 条'], { dialog: await s.box(dialog, 'the result') });
      s.at('importList');
      await s.open('/crm_lead');
      const rows = page.locator('tbody').getByRole('row');
      const five = [];
      for (const company of sheet.companies) five.push(await s.box(rows.filter({ hasText: company }), `the lead from ${company}`));
      await s.shoot([], { rows: union(five), count: await s.textBox(s.exact('26 条记录'), '"26 条记录"') });
      s.at('importHistory');
      await openImport();
      await button(dialog, '历史').click();
      const undo = dialog.getByRole('button', { name: '撤销导入' }).first();
      await s.shoot([], { undo: await s.box(undo, '"撤销导入"') });
      s.at('importUndone');
      page.once('dialog', (question) => question.accept());
      await undo.click();
      await s.must(dialog.getByText('已撤销'), '"已撤销"');
      await toastGone(page);
      await s.shoot([], { row: await s.box(row(dialog, '已撤销'), 'the undone import') });
      s.at('importListAfter');
      await s.open('/crm_lead');
      await s.shoot([], { count: await s.textBox(s.exact('21 条记录'), '"21 条记录"') });
      await s.context.close();
    },

    async 'lead-form'() {
      const guest = await browser.newContext({ viewport: FORM, deviceScaleFactor: VIEW.scale, locale: text.browserLocale, reducedMotion: 'reduce' });
      const page = await guest.newPage();
      await page.goto(`${base}/forms/contact-us`, { waitUntil: 'domcontentloaded' });
      await button(page, '提交').waitFor({ timeout: WAIT_MS });
      await page.waitForTimeout(1500);
      const input = (label) => page.getByLabel(label).first();
      const send = button(page, '提交');
      const boxOf = async (l) => { const b = await l.boundingBox(); return [b.x, b.y, b.width, b.height]; };
      const shoot = async (name, boxes = {}) => {
        const file = `${dir}/${name}.png`;
        await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
        shots[name] = { file, boxes, size: [FORM.width, FORM.height] };
        log(`  ${text.id} ${name}: /forms/contact-us`);
      };
      await shoot('form0');
      await input('名字').fill(visitor.first);
      await input('姓氏').fill(visitor.last);
      await shoot('form1');
      await input('邮箱').fill(visitor.email);
      await input('公司').fill(visitor.company);
      await shoot('form2');
      await page.locator('[contenteditable=true]').first().click();
      await page.keyboard.type(visitor.need);
      await page.evaluate(() => document.activeElement?.blur());
      await page.waitForTimeout(400);
      await shoot('form3', { send: await boxOf(send), fields: union([await boxOf(input('名字')), await boxOf(input('公司'))]) });
      await send.click();
      await send.waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => { throw new Refusal(5, 'the public form is still there after "提交"'); });
      await guest.close();

      const manager = await as('manager');
      manager.at('leads');
      await manager.open('/crm_lead');
      await manager.shoot([], {
        row: await manager.box(row(manager.page, visitor.company), `the lead from ${visitor.company}`),
        source: await manager.box(manager.exact('网站', row(manager.page, visitor.company)), 'where the lead came from'),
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
      const [x, y] = await seller.box(seller.page.getByText(/新线索已分配给您/).first(), 'the notification');
      await seller.shoot([], { item: [x - 36, y - 30, 395, 84] });
      await seller.context.close();

      const admin = await as('admin', studio);
      admin.at('flow');
      await admin.open('/flow/lead_assignment');
      const node = (label) => admin.box(admin.page.locator('[role="button"]').filter({ has: admin.page.getByText(label, { exact: true }) }), `the step "${label}"`);
      await admin.shoot([], { start: await node('开始（线索已创建）'), due: await node('设置 3 天 SLA'), tell: await node('提醒：已分配新线索') });
      await admin.context.close();
    },

    async discount() {
      const rep = await as('north');
      rep.at('quote');
      await rep.open('/crm_quote');
      await rep.page.getByText(quote.number).first().click();
      await rep.settle();
      await (await rep.must(rep.tab('详情'), 'the tab "详情"')).click();
      await rep.settle();
      await rep.shoot([quote.name], { edit: await rep.box(button(rep.page, '编辑'), '"编辑"') });
      rep.at('quoteOpen');
      await button(rep.page, '编辑').first().click();
      await rep.settle();
      // The first line of the quote; its approval rule reads the deepest line as well as the quote's own discount.
      const discount = rep.page.getByLabel(/折扣/).first();
      await rep.must(discount, 'the discount of the first line');
      await rep.shoot([], { discount: await rep.box(discount, 'the discount') });
      rep.at('quoteEdit');
      await discount.fill(quote.discount);
      await rep.page.waitForTimeout(500);
      await rep.shoot([], { discount: await rep.box(discount, 'the discount'), save: await rep.box(button(rep.page, '保存'), '"保存"') });
      rep.at('quoteSaved');
      await button(rep.page, '保存').first().click();
      await toastGone(rep.page);
      await rep.settle();
      await rep.shoot([], { submit: await rep.box(button(rep.page, '提交审核'), '"提交审核"') });
      rep.at('quoteLocked');
      await button(rep.page, '提交审核').first().click();
      await rep.must(rep.page.getByText(/审批中/), '"审批中"');
      await toastGone(rep.page);
      await rep.settle();
      if (await button(rep.page, '编辑').count()) throw new Refusal(5, 'the quote still has "编辑" while it waits for approval');
      const state = rep.page.getByText(/审批中/).first();
      await rep.shoot([], {
        state: await rep.box(state, '"审批中"'),
        actions: union([await rep.box(button(rep.page, '撤回'), '"撤回"'), await rep.box(button(rep.page, '催办'), '"催办"')]),
      });

      const manager = await as('manager');
      manager.at('inbox');
      await manager.open('/component/approvals/inbox');
      const waiting = row(manager.page, '报价单折扣审批').first();
      await manager.shoot([], {
        row: await manager.box(waiting, 'the request'),
        open: await manager.textBox(waiting.getByText('报价单折扣审批'), 'the name of the request'),
      });
      manager.at('request');
      await waiting.getByText('报价单折扣审批').first().click();
      await manager.settle();
      const next = manager.page.getByRole('checkbox', { name: /打开下一/ });
      if (await next.count() && await next.first().isChecked()) await next.first().click();
      await manager.shoot([], {
        approve: await manager.box(button(manager.page, '通过'), '"通过"'),
        discount: await manager.box(manager.exact('最高行折扣 (%)'), '"最高行折扣 (%)"'),
        total: await manager.box(manager.exact('总金额'), '"总金额"'),
      });
      manager.at('requestConfirm');
      await button(manager.page, '通过').first().click();
      await manager.page.waitForTimeout(800);
      const sure = manager.page.locator('[role=dialog],[role=alertdialog]').getByRole('button', { name: /通过|确认/ }).last();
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
      const add = page.getByRole('button', { name: '添加字段' }).first();
      await admin.shoot([], { add: await admin.box(add, '"添加字段"') });
      admin.at('fieldNew');
      await add.click();
      const name = page.getByPlaceholder('新字段');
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
      await admin.shoot([], { create: await admin.box(button(page, '创建'), '"创建"') });
      admin.at('fieldAdded');
      await button(page, '创建').click();
      await page.waitForTimeout(1500);
      await admin.shoot([], { save: await admin.box(button(page, '保存'), '"保存"') });
      admin.at('fieldLive');
      await button(page, '保存').first().click();
      const toast = await admin.must(page.getByText(/已保存并生效/), '"已保存并生效"');
      await page.waitForTimeout(700);
      await admin.shoot([], { toast: await admin.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message') });
      await admin.context.close();

      const rep = await as('north');
      rep.at('deal');
      await rep.open('/crm_opportunity');
      await rep.page.getByText(field.deal).first().click();
      await rep.settle();
      await (await rep.must(rep.tab('详情'), 'the tab "详情"')).click();
      await rep.settle();
      await rep.shoot([field.deal], { edit: await rep.box(button(rep.page, '编辑'), '"编辑"') });
      rep.at('dealEdit');
      await button(rep.page, '编辑').first().click();
      await rep.settle();
      const input = rep.page.locator('[data-detail-field-row]').filter({ hasText: field.name }).locator('input').first();
      await rep.must(input, `the field "${field.name}"`);
      await input.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await rep.page.waitForTimeout(500);
      const line = () => rep.box(rep.page.locator('[data-detail-field-row]').filter({ hasText: field.name }), `the line "${field.name}"`);
      const group = async () => ({ row: await line(), field: await rep.box(input, `the field "${field.name}"`), save: await rep.box(button(rep.page, '保存'), '"保存"') });
      await rep.shoot([field.name], await group());
      rep.at('dealFilled');
      await input.fill(field.value);
      await rep.shoot([field.name], await group());
      rep.at('dealSaved');
      await button(rep.page, '保存').first().click();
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
