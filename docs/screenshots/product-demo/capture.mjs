// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive a running HotCRM through the story and photograph every screen the video shows.
//
// Every pixel of product UI in the video comes from a screenshot taken here. Each screen names the
// texts that must be on it and the regions the camera, cursor and lifts aim at; a text or region that
// is not there is a refusal naming the screen and the label, never a guessed coordinate.

import { join } from 'node:path';
import { Refusal } from './refusal.mjs';

export const VIEW = { width: 1600, height: 900, scale: 3 };

const WAIT_MS = 30_000;

/** Bounding box as [x, y, width, height] in CSS pixels. */
const toBox = (b) => [b.x, b.y, b.width, b.height].map((v) => Math.round(v * 10) / 10);

const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b[0]));
  const y = Math.min(...boxes.map((b) => b[1]));
  return [x, y, Math.max(...boxes.map((b) => b[0] + b[2])) - x, Math.max(...boxes.map((b) => b[1] + b[3])) - y];
};

export async function captureStory({ browser, base, app, persona, text, dir, log }) {
  const { labels } = text;
  const context = await browser.newContext({
    viewport: { width: VIEW.width, height: VIEW.height },
    deviceScaleFactor: VIEW.scale,
    locale: text.browserLocale,
    reducedMotion: 'reduce',
  });
  const signIn = await context.request.post(`${base}/api/v1/auth/sign-in/email`, { data: persona, headers: { origin: base } });
  if (!signIn.ok()) throw new Refusal(4, `sign-in as ${persona.email} answered ${signIn.status()}: ${await signIn.text()}`);

  const page = await context.newPage();
  const main = page.locator('#console-main-content');
  const shots = {};
  let screen = 'start';

  const missing = (what) => new Refusal(5, `[${text.id}] screen "${screen}": ${what} is not on ${page.url().replace(base, '')}`);

  const must = async (locator, what) => {
    const first = locator.first();
    await first.waitFor({ state: 'visible', timeout: WAIT_MS }).catch(() => { throw missing(what); });
    return first;
  };
  const box = async (locator, what) => {
    const b = await (await must(locator, what)).boundingBox();
    if (!b || b.width < 2 || b.height < 2) throw missing(what);
    if (b.x + b.width <= 0 || b.y + b.height <= 0 || b.x >= VIEW.width || b.y >= VIEW.height) throw missing(`${what} (inside the frame)`);
    return toBox(b);
  };
  /** The box of the text itself, not of the block that holds it. */
  const textBox = async (locator, what) => toBox(await (await must(locator, what)).evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }));
  const exact = (label, scope = main) => scope.getByText(label, { exact: true });
  /** The bordered card a text sits in. */
  const card = (label) => exact(label).first()
    .locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " rounded-lg ") and contains(concat(" ", @class, " "), " border ")][1]');

  const settle = async () => {
    await page.waitForLoadState('networkidle', { timeout: WAIT_MS }).catch(() => {});
    await page.waitForFunction(() => !document.querySelector('#console-main-content .animate-pulse'), null, { timeout: WAIT_MS })
      .catch(() => { throw new Refusal(5, `[${text.id}] screen "${screen}": still loading after ${WAIT_MS / 1000} s`); });
    await page.waitForTimeout(1200);
  };
  const shoot = async (expect, boxes = {}) => {
    for (const label of expect) await must(exact(label, page.locator('body')), `the text "${label}"`);
    await page.mouse.move(VIEW.width - 1, VIEW.height - 1);
    const file = join(dir, `${screen}.png`);
    await page.screenshot({ path: file, animations: 'disabled', caret: 'hide' });
    shots[screen] = { file, boxes };
    log(`  ${text.id} ${screen}: ${page.url().replace(base, '')}`);
  };
  const open = async (path) => {
    await page.goto(`${base}${app}${path}`, { waitUntil: 'domcontentloaded' });
    await settle();
  };
  const tab = (label) => page.getByRole('tab').filter({ hasText: new RegExp(`^\\s*${label}\\s*\\d*\\s*$`) });

  screen = 'overview';
  await open('/dashboard/executive_dashboard');
  await shoot([labels.revenue, labels.accounts, labels.leads, labels.trend, labels.industry], {
    revenue: await box(card(labels.revenue), `the "${labels.revenue}" card`),
    accounts: await box(card(labels.accounts), `the "${labels.accounts}" card`),
    leads: await box(card(labels.leads), `the "${labels.leads}" card`),
    trend: await box(card(labels.trend), `the "${labels.trend}" chart`),
    industry: await box(card(labels.industry), `the "${labels.industry}" chart`),
  });

  screen = 'pipeline';
  await open('/crm_opportunity/view/pipeline_kanban');
  const dealCard = main.getByRole('listitem').filter({ hasText: labels.deal });
  const stage = main.getByRole('group').filter({ has: page.getByRole('heading', { name: labels.stage, exact: true }) });
  await must(stage.filter({ hasText: labels.deal }), `"${labels.deal}" in the "${labels.stage}" column`);
  await must(dealCard.filter({ hasText: labels.dealAmount }), `the amount ${labels.dealAmount} on "${labels.deal}"`);
  const columns = main.getByRole('group').filter({ has: page.getByRole('heading', { level: 3 }) });
  const headers = await Promise.all((await columns.all()).map(async (g) => toBox(await g.locator('> div').first().boundingBox())));
  const inFrame = headers.filter((b) => b[0] >= 0 && b[0] + b[2] <= VIEW.width);
  if (!inFrame.length) throw missing('a whole pipeline column');
  const account = exact(labels.account, dealCard);
  await shoot([labels.stage, labels.deal], {
    columns: union(inFrame),
    deal: await box(dealCard, `the "${labels.deal}" card`),
    account: await textBox(account, `the account link "${labels.account}"`),
  });

  screen = 'account';
  await (await must(account, `the account link "${labels.account}"`)).click();
  await page.waitForURL(/\/crm_account\/record\//, { timeout: WAIT_MS }).catch(() => { throw missing('the account record'); });
  await settle();
  const story = exact(labels.storyHeading).locator('xpath=ancestor::div[contains(concat(" ", @class, " "), " prose ")][1]');
  await shoot([labels.account, labels.profileHeading, labels.storyHeading, labels.risksHeading], {
    profile: await box(exact(labels.profileHeading).locator('xpath=ancestor::section[1]'), `the "${labels.profileHeading}" section`),
    story: await box(story, `the "${labels.storyHeading}" text`),
    contracts: await box(tab(labels.contracts), `the "${labels.contracts}" tab`),
  });
  for (const label of [labels.orders, labels.quotes]) await must(tab(label), `the "${label}" tab`);

  screen = 'contracts';
  await (await must(tab(labels.contracts), `the "${labels.contracts}" tab`)).click();
  await settle();
  const panel = page.getByRole('tabpanel').filter({ visible: true });
  await shoot([], {
    panel: await box(panel, `the "${labels.contracts}" list`),
    first: await box(tab(labels.contracts), `the "${labels.contracts}" tab`),
    invoices: await box(tab(labels.invoices), `the "${labels.invoices}" tab`),
  });

  screen = 'invoices';
  await (await must(tab(labels.invoices), `the "${labels.invoices}" tab`)).click();
  await settle();
  await shoot([], {
    panel: await box(panel, `the "${labels.invoices}" list`),
    invoices: await box(tab(labels.invoices), `the "${labels.invoices}" tab`),
  });

  screen = 'inbox';
  await open('/component/approvals/inbox');
  const row = page.getByRole('row').filter({ hasText: labels.deal });
  const request = exact(labels.approvalFlow, row);
  await shoot([labels.deal, labels.approvalFlow], {
    row: await box(row, `the approval row for "${labels.deal}"`),
    request: await textBox(request, `"${labels.approvalFlow}" on that row`),
  });

  screen = 'request';
  await (await must(request, `"${labels.approvalFlow}"`)).click();
  await settle();
  const next = page.getByRole('checkbox', { name: labels.openNext });
  if (await (await must(next, `the "${labels.openNext}" box`)).isChecked()) await next.click();
  const approve = page.getByRole('button', { name: labels.approve, exact: true });
  const field = (label) => main.locator('dt').filter({ hasText: new RegExp(`^\\s*${label.replace(/[()%]/g, '\\$&')}\\s*$`) }).locator('xpath=..');
  await must(field(labels.amount).filter({ hasText: labels.dealAmount }), `${labels.amount} ${labels.dealAmount}`);
  await must(field(labels.stageField).filter({ hasText: labels.stage }), `${labels.stageField} ${labels.stage}`);
  await shoot([labels.deal, labels.pending], {
    amount: await box(field(labels.amount), `the "${labels.amount}" field`),
    stage: await box(field(labels.stageField), `the "${labels.stageField}" field`),
    approve: await box(approve, `the "${labels.approve}" button`),
  });

  screen = 'confirm';
  await (await must(approve, `the "${labels.approve}" button`)).click();
  const confirm = page.getByRole('button', { name: labels.confirm, exact: true });
  await must(confirm, `the "${labels.confirm}" button`);
  await page.waitForTimeout(700);
  await shoot([], {
    dialog: await box(page.getByRole('dialog').filter({ has: confirm }), 'the confirmation dialog'),
    confirm: await box(confirm, `the "${labels.confirm}" button`),
  });

  screen = 'approved';
  await confirm.first().click();
  const activity = page.getByTestId('approval-decision-activity');
  await must(activity.filter({ hasText: labels.approvedEntry }), `"${labels.approvedEntry}" in the approval activity`);
  await must(activity.filter({ hasText: labels.approver }), `the approver "${labels.approver}" in the approval activity`);
  await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
  await settle();
  await shoot([labels.approved], {
    progress: await box(page.getByTestId('approval-decision-progress'), 'the approval progress'),
    activity: await box(activity, 'the approval activity'),
  });

  screen = 'payments';
  await open('/crm_billing_milestone');
  const column = (label) => main.locator('th').filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) });
  const rows = await main.locator('tbody tr').all();
  if (!rows.length) throw missing('a payment plan row');
  const last = toBox(await rows[rows.length - 1].boundingBox());
  const cols = [];
  for (const label of [labels.planned, labels.received, labels.open]) cols.push(await box(column(label), `the "${label}" column`));
  const money = union(cols);
  await shoot([], {
    money: [money[0], money[1], money[2], last[1] + last[3] - money[1]],
    planned: [cols[0][0], cols[0][1], cols[0][2], last[1] + last[3] - cols[0][1]],
    received: [cols[1][0], cols[1][1], cols[1][2], last[1] + last[3] - cols[1][1]],
    open: [cols[2][0], cols[2][1], cols[2][2], last[1] + last[3] - cols[2][1]],
  });

  await context.close();
  return shots;
}
