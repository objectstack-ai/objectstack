// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive a Chinese HotCRM through the short films: who sees what, a public form that becomes a lead, a
// discount that needs approval, and a field added in Studio.
//
// The walks share one database, so their order matters: the lists are filmed before anything is added.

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
  const { app, studio, people, visitor, quote, field } = storyboard;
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
