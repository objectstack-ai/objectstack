// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The walk of the ObjectOS overview film, in Chinese and in English: one small expense app (expense-app/), from its
// definition to a changed rule, and four screens of HotCRM for the departments the last scene names. What the story
// says in each language, and the labels it looks for, are under `languages` in overview.json.
//
// The walk is one story on one database, so its order matters: the lists are filmed before anything is
// submitted, and the rule is changed after the first expense has gone through.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { code, dim, openCards, plain } from './cards.mjs';
import { Refusal } from './refusal.mjs';
import { openScreens, union, WAIT_MS } from './screens.mjs';

const GATEWAY = 'https://ai-gateway.vercel.sh/v1/chat/completions';
const BAD = [239, 68, 68];
const INBOX = '/component/approvals/inbox';

const button = (page, name) => page.getByRole('button', { name, exact: true });
const row = (page, label) => page.getByRole('row').filter({ hasText: label });

/** The REST API as one signed-in person. */
async function client(browser, base, { email, password }) {
  const context = await browser.newContext();
  const call = async (method, path, data) => {
    const res = await context.request.fetch(`${base}/api/v1/${path}`, { method, data, headers: { origin: base } });
    if (!res.ok()) throw new Refusal(5, `${method} /api/v1/${path} as ${email} answered ${res.status()}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  await call('POST', 'auth/sign-in/email', { email, password });
  return Object.assign(call, { close: () => context.close() });
}

/** The people of the story and the expenses they filed before it starts, each through its own account. */
async function stage({ browser, base, people, names, expenses, comments }) {
  const as = { admin: await client(browser, base, people.admin) };
  await as.admin('POST', 'auth/update-user', { name: names.admin });
  for (const [who, { position, ...person }] of Object.entries(people)) {
    if (who === 'admin') continue;
    const made = await as.admin('POST', 'auth/admin/create-user', { ...person, name: names[who], mustChangePassword: false });
    if (position) await as.admin('POST', 'data/sys_user_position', { user_id: made.data.user.id, position });
    as[who] = await client(browser, base, person);
  }
  const decide = async (who, id, verdict) => {
    const until = Date.now() + WAIT_MS;
    let request;
    while (!request && Date.now() < until) {
      const { data } = await as[who]('GET', 'approvals/requests?status=pending&limit=50');
      request = data.find((r) => r.record_id === id);
      if (!request) await new Promise((r) => setTimeout(r, 300));
    }
    if (!request) throw new Refusal(5, `no approval reached ${names[who]} for the expense ${id}`);
    await as[who]('POST', `approvals/requests/${request.id}/${verdict}`, { comment: comments[verdict] });
  };
  const month = new Date().toISOString().slice(0, 8);
  for (const { by, day, ends, ...data } of expenses) {
    const { id } = await as[by]('POST', 'data/bx_expense', { ...data, spent_on: month + String(day).padStart(2, '0') });
    if (ends === 'draft') continue;
    await as[by]('PATCH', `data/bx_expense/${id}`, { status: 'submitted' });
    if (ends === 'waiting') continue;
    await decide('manager', id, 'approve');
    if (data.amount >= 2000) await decide('finance', id, ends === 'rejected' ? 'reject' : 'approve');
  }
  return as;
}

/**
 * Ask a real model, with the app's MCP tools and the key of the person who asks, and give back the change it tried,
 * the refusal it got and what it said. The film is about the refusal of the server, so a model that reads the
 * rule and declines without trying is asked again.
 */
async function askAgent({ base, key, model, chat, log }) {
  let id = 0;
  const rpc = async (method, params) => {
    const res = await fetch(`${base}/api/v1/mcp`, {
      method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-api-key': key },
    });
    return (await res.json()).result;
  };
  const { tools } = await rpc('tools/list', {});
  const offered = tools.map(({ name, description, inputSchema }) => ({ type: 'function', function: { name, description, parameters: inputSchema } }));
  for (let attempt = 1; attempt <= 6; attempt++) {
    const messages = [{ role: 'system', content: chat.system }, { role: 'user', content: chat.ask }];
    let write;
    let say;
    for (let turn = 0; turn < 12 && !say; turn++) {
      const res = await fetch(GATEWAY, {
        method: 'POST', body: JSON.stringify({ model, messages, tools: offered }),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.AI_GATEWAY_API_KEY}` },
      });
      const { choices } = await res.json();
      if (!choices) throw new Refusal(5, `the model gateway answered ${res.status}`);
      const { message } = choices[0];
      messages.push(message);
      if (!message.tool_calls?.length) say = message.content.trim();
      for (const { id: tool_call_id, function: { name, arguments: given } } of message.tool_calls ?? []) {
        const args = JSON.parse(given || '{}');
        const result = await rpc('tools/call', { name, arguments: args });
        const content = result.content[0].text;
        if (name === 'update_record') {
          if (!result.isError) throw new Refusal(5, `the agent's change was NOT refused: ${content.slice(0, 300)}`);
          write = { name, data: args.data, code: JSON.parse(content).error.code };
        }
        messages.push({ role: 'tool', tool_call_id, content });
      }
    }
    log(`  the model, attempt ${attempt}: ${write ? `${write.name} was refused with ${write.code}` : 'it tried no change'}; ${say}`);
    if (write && say) return { ...write, say };
  }
  throw new Refusal(5, 'the model never tried the change the film shows');
}

/** The lines of the definition that the film speaks of, found in the file the app was booted from. */
export async function drawDefinition({ cards, repo, excerpt, definition }) {
  const source = readFileSync(join(repo, excerpt.file), 'utf8').split('\n');
  const lines = excerpt.lines.map(({ starts, id }) => {
    if (!starts) return { html: dim('…') };
    const found = source.find((l) => l.trimStart().startsWith(starts));
    if (!found) throw new Refusal(5, `${excerpt.file} has no line that starts with \`${starts}\``);
    const [, before, comment = ''] = /^(.*?)(\/\/.*)?$/.exec(found);
    return { html: code(before) + dim(comment), id };
  });
  for (const [i, lit] of definition.states.entries()) {
    await cards.draw(`code${i}`, {
      width: excerpt.width, font: 20, title: definition.title, note: excerpt.note,
      lines: lines.map((l) => ({ ...l, mark: lit.includes(l.id) ? 'lit' : '' })),
    });
  }
}

export async function captureOverview({ browser, base, repo, storyboard, text, dir, log, fonts }) {
  const { people, rule, model, definition } = storyboard;
  const { labels, names, expenses, comments, excerpt, chat, trip, lunch, table, branch } = text;
  const app = '/_console/apps/com.example.expense';
  const shots = {};
  const cards = await openCards({ browser, ...fonts, dir, shots, log });
  const api = await stage({ browser, base, people, names, expenses, comments });
  const as = (who, at = app) => openScreens({ browser, base, app: at, persona: { email: people[who].email, password: people[who].password }, text, dir, log, shots });

  await drawDefinition({ cards, repo, excerpt, definition });

  // ── what it runs as ────────────────────────────────────────────────────────

  const manager = await as('manager');
  const listed = async (s, name, { count, sum }) => {
    s.at(name);
    await s.open('/bx_expense');
    const records = labels.records.replace('{n}', count);
    const seen = s.exact(records);
    await s.shoot([], {
      count: await s.textBox(seen, `"${records}"`),
      sum: await s.box(s.main.getByText(sum).last(), `the sum ${sum}`),
      table: union([await s.box(s.page.locator('tbody').getByRole('row'), 'the first row'), await s.box(seen, 'the count')]),
    });
  };
  await listed(manager, 'list', table.manager);
  for (const [name, path, expect] of [['board', '/bx_expense/view/board', trip.title], ['calendar', '/bx_expense/view/calendar', trip.title], ['dashboard', '/dashboard/bx_overview', labels.total]]) {
    manager.at(name);
    await manager.open(path);
    await manager.shoot([], { seen: await manager.box(manager.exact(expect), `"${expect}"`) });
  }
  const nina = await as('nina');
  await listed(nina, 'ownList', table.nina);

  // ── an agent that is told to skip the approval ─────────────────────────────

  const luo = await as('luo');
  const openRecord = async (s, title) => {
    await s.open('/bx_expense');
    await (await s.must(s.exact(title), `"${title}"`)).click();
    await s.settle();
  };
  const { data: { key } } = await api.luo('POST', 'keys', { name: 'overview film' });
  const said = await askAgent({ base, key, model, chat, log });
  const dialogue = [
    { html: dim(chat.asker) },
    { html: plain(chat.ask), id: 'ask', mark: 'lit' },
    { html: '' },
    { html: dim(chat.assistant) },
    { html: `${plain(said.name)} ${code(JSON.stringify(said.data))}` },
    { html: `${chat.refused}${plain(said.code)}`, id: 'refused', mark: 'bad' },
    { html: plain(said.say), id: 'say' },
  ];
  for (const [i, shown] of [2, 5, 6, 7].entries()) {
    await cards.draw(`chat${i}`, { width: chat.width, font: 25, title: chat.assistant, note: chat.note, ...(i > 1 && { glow: BAD }), lines: dialogue.map((l, n) => ({ ...l, off: n >= shown })) });
  }
  luo.at('locked');
  await openRecord(luo, chat.expense);
  await luo.shoot([labels.inApproval], { status: await luo.box(luo.exact(labels.inApproval).last(), `"${labels.inApproval}"`) });

  // ── one expense, from its draft to the finance desk ────────────────────────

  const amount = (s, value) => s.exact(value).last();
  nina.at('trip');
  await openRecord(nina, trip.title);
  const submit = button(nina.page, labels.submit);
  await nina.shoot([trip.title], { amount: await nina.box(amount(nina, trip.amount), 'the amount'), submit: await nina.box(submit, `"${labels.submit}"`) });
  nina.at('tripSent');
  await submit.click();
  const sent = nina.page.locator('[data-sonner-toast]').filter({ hasText: labels.submitted });
  await nina.must(sent, 'the notice that it was submitted');
  await nina.must(nina.page.getByText(labels.waitingOn), 'the approval on the record');
  await nina.page.waitForTimeout(900);
  await nina.shoot([], { sent: await nina.box(sent, 'the notice'), approval: await nina.box(nina.page.getByText(labels.waitingOn), 'the approver') });

  const finance = await as('finance');
  const activity = (s) => s.page.getByTestId('approval-decision-activity');
  const openRequest = async (s, title) => {
    const waiting = row(s.page, title);
    const until = Date.now() + WAIT_MS;
    do { await s.open(INBOX); } while (!await waiting.count() && Date.now() < until);
    await s.must(waiting, `the request for "${title}"`);
    return waiting;
  };
  const queued = async (s, name, title) => {
    const waiting = await openRequest(s, title);
    s.at(`${name}Inbox`);
    await s.shoot([title], { row: await s.box(waiting, `the request for "${title}"`) });
    return waiting;
  };
  const review = async (s, name, title) => {
    const waiting = await queued(s, name, title);
    await s.exact(labels.approval, waiting).first().click();
    await s.settle();
    const next = s.page.getByRole('checkbox', { name: labels.openNext });
    if (await next.count() && await next.isChecked()) await next.click();
    s.at(`${name}Request`);
    await s.shoot([title], {
      approve: await s.box(button(s.page, labels.approve), `"${labels.approve}"`),
      amount: await s.box(s.page.getByText(/^[¥$][\d,.]+$/), 'the amount'),
      activity: await s.box(activity(s), 'the approval activity'),
    });
  };
  const approve = async (s, name, who) => {
    await button(s.page, labels.approve).first().click();
    const sure = s.page.locator('[role=dialog],[role=alertdialog]').getByRole('button', { name: new RegExp(`${labels.approve}|${labels.confirm}`) }).last();
    await (await s.must(sure, 'the button that confirms')).click();
    await s.must(activity(s).filter({ hasText: who }).filter({ hasText: labels.approve }), `the approval by ${who}`);
    await s.page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
    await s.settle();
    s.at(name);
    await s.shoot([], { activity: await s.box(activity(s), 'the approval activity') });
  };
  await review(manager, 'manager', trip.title);
  await approve(manager, 'managerDone', names.manager);
  await review(finance, 'finance', trip.title);
  await approve(finance, 'financeDone', names.finance);
  nina.at('trail');
  await openRecord(nina, trip.title);
  const trail = nina.exact(labels.activity).locator('xpath=ancestor::div[contains(@class, "rounded") and contains(@class, "border")][1]');
  await nina.must(trail.filter({ hasText: names.manager }).filter({ hasText: names.finance }), 'both decisions on the record');
  await nina.shoot([], { trail: await nina.box(trail, 'the approval on the record') });
  await nina.context.close();

  // ── a changed rule ─────────────────────────────────────────────────────────

  const studio = await as('admin', '/_console/studio/com.example.expense/metadata');
  studio.at('rule');
  await studio.open('/flow/bx_expense_approval');
  await (await studio.must(button(studio.page, labels.customize), `"${labels.customize}"`)).click();
  await studio.page.waitForTimeout(1200);
  const edge = studio.exact(branch, studio.page.locator('body')).first();
  const step = (name) => studio.box(studio.page.locator('[role="button"]').filter({ has: studio.page.getByText(name, { exact: true }) }), `the step "${name}"`);
  await (await studio.must(edge, `the branch "${branch}"`)).click();
  const condition = studio.page.getByPlaceholder(/CEL/).first();
  const regions = async () => ({
    condition: await studio.box(condition, 'the condition'), edge: await studio.box(edge, `the branch "${branch}"`),
    manager: await step(labels.managerStep), finance: await step(labels.financeStep),
    ...(await button(studio.page, labels.save).count() && { save: await studio.box(button(studio.page, labels.save), `"${labels.save}"`) }),
  });
  if (await (await studio.must(condition, 'the condition')).inputValue() !== rule.from) throw new Refusal(5, `the condition is not \`${rule.from}\``);
  await studio.page.waitForTimeout(600);
  await studio.shoot([], await regions());
  studio.at('ruleEdited');
  await condition.fill(rule.to);
  await studio.page.waitForTimeout(700);
  await studio.shoot([], await regions());
  studio.at('ruleSaved');
  await button(studio.page, labels.save).first().click();
  const saved = studio.page.locator('[data-sonner-toast]').filter({ hasText: labels.saved });
  await studio.must(saved, 'the notice that the rule is live');
  await studio.page.waitForTimeout(900);
  // Studio also gives two hints on who approves when a position is empty; a reader closes them, and so does the walk.
  const hints = studio.page.locator('[data-sonner-toast]').filter({ hasText: labels.hints });
  if (await hints.count()) await hints.locator('[data-close-button]').click();
  await hints.waitFor({ state: 'detached', timeout: WAIT_MS });
  await studio.page.waitForTimeout(500);
  await studio.shoot([], { ...await regions(), saved: await studio.box(saved, 'the notice') });
  await studio.context.close();

  // ── the next expense meets the new rule ────────────────────────────────────

  const { id } = await api.luo('POST', 'data/bx_expense', { ...lunch, spent_on: new Date().toISOString().slice(0, 10) });
  await api.luo('PATCH', `data/bx_expense/${id}`, { status: 'submitted' });
  await review(manager, 'managerLunch', lunch.title);
  await approve(manager, 'managerLunchDone', names.manager);
  await queued(finance, 'financeLunch', lunch.title);

  for (const s of [manager, finance, luo]) await s.context.close();
  for (const call of Object.values(api)) await call.close();
  await cards.close();
  return shots;
}

/** The screens of HotCRM behind "sales, contracts, projects, service". */
export async function captureDepartments({ browser, base, storyboard, text, dir, log }) {
  const { people, screens } = storyboard.departments;
  const { names, expect } = text.departments;
  for (const person of people) {
    const name = names[person.email];
    if (!name) continue; // HotCRM's own name stays
    const call = await client(browser, base, person);
    await call('POST', 'auth/update-user', { name });
    await call.close();
  }
  const shots = {};
  const { password, email } = people[0];
  const s = await openScreens({ browser, base, app: '/_console/apps', persona: { email, password }, text, dir, log, shots });
  for (const [name, path] of Object.entries(screens)) {
    s.at(name);
    await s.open(path);
    await s.shoot(expect[name]);
  }
  await s.context.close();
  return shots;
}
