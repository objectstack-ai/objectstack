// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Walk one small app between its files and its servers: push it, change it by hand in Studio, pull it back,
// let both sides change at once, and see what the commands do about it.
//
// The files, the commands' output, the merge, the conflict and the refusal are this run's own. A command
// that ends in another way than the film says stops the run.

import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mintKey } from './capture-platform.mjs';
import { rename } from './capture-shorts.mjs';
import { code, dim, openCards, plain } from './cards.mjs';
import { Refusal } from './refusal.mjs';
import { openScreens, union, WAIT_MS } from './screens.mjs';

const BAD = [239, 68, 68];
const GOOD = [26, 156, 110];

export async function captureDx({ browser, project, cli, boot, storyboard, text, fonts, dir, log }) {
  const { packageId, persona, seed, people, words } = storyboard;
  const shots = {};
  const cards = await openCards({ browser, ...fonts, dir, shots, log });
  const inPackage = join('packages', packageId);
  const ticketFile = join(inPackage, 'objects', 'repair_ticket.object.ts');
  const read = (file) => readFileSync(join(project, file), 'utf8');
  const edit = (file, from, to) => {
    const before = read(file);
    if (!before.includes(from)) throw new Refusal(5, `${file} does not contain ${from}`);
    writeFileSync(join(project, file), before.replace(from, () => to));
  };
  const exec = (cmd, argv, env = {}) => new Promise((ok) => {
    const child = spawn(cmd, argv, { cwd: project, env: { ...process.env, ...env, NO_COLOR: '1', FORCE_COLOR: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('close', (status) => ok({ status, out }));
  });
  const git = async (...argv) => {
    const { status, out } = await exec('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@example.com', ...argv]);
    if (status !== 0) throw new Refusal(4, `git ${argv[0]} failed: ${out}`);
    return out;
  };

  /** A server on a new database, with the key the commands use and the signed-in browser. */
  const connect = async (port) => {
    const base = await boot(port);
    await rename(browser, base, { admin: persona });
    const { name: _, ...account } = persona;
    const { key } = await mintKey(browser, base, account);
    const os = async (argv, ends) => {
      const { status, out } = await exec(cli, argv, { OS_RUNTIME_TOKEN: key, OS_RUNTIME_URL: base });
      if (status !== ends) throw new Refusal(5, `os ${argv.join(' ')} ended with ${status}, not ${ends}:\n${out}`);
      log(`  os ${argv.join(' ')} → ${status}`);
      return out.split('\n').filter((l) => l.trim() && !/^◆|^─/.test(l)).map((l) => l.replace(/^ {2}/, ''));
    };
    const api = async (method, path, data) => {
      const res = await fetch(`${base}/api/v1/data/${path}`, { method, headers: { 'content-type': 'application/json', 'x-api-key': key }, body: data && JSON.stringify(data) });
      if (!res.ok) throw new Refusal(4, `${method} ${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
      return res.json();
    };
    const fill = async () => {
      const equipment = {};
      for (const row of seed.equipment) { const made = await api('POST', 'repair_equipment', row); equipment[row.name] = (made.record ?? made).id; }
      for (const row of seed.parts) await api('POST', 'repair_part', row);
      for (const row of seed.tickets) await api('POST', 'repair_ticket', { ...row, equipment: equipment[row.equipment] });
    };
    const screens = await openScreens({ browser, base, app: '/_console', persona: account, text, dir, log, shots });
    return { base, os, api, fill, ...screens };
  };

  // ── cards ──────────────────────────────────────────────────────────────────

  /** One line of a command's output, coloured the way a terminal does. */
  const said = (line) => ({
    html: plain(line).replace(/✓/, '<span class="yes">✓</span>').replace(/^(\s*)(→|ℹ)/, '$1<span class="dim">$2</span>').replace(/^(\s*)(✗|⚠)/, '$1<span class="fn">$2</span>'),
  });
  const typed = (command) => ({ html: `${dim('$')} <span class="cmd">${plain(command)}</span>` });
  /** A terminal, once per state: `upTo` says how many of the lines each state has reached. */
  const terminal = async (name, { command, lines, upTo, width = 1180, font = 24, glow, ids = {}, marks = {} }) => {
    const all = [typed(command), ...lines.map((l) => ({
      ...said(l),
      id: Object.keys(ids).find((id) => ids[id].test(l)),
      mark: Object.keys(marks).find((m) => marks[m].test(l)) ?? '',
    }))];
    for (const [i, n] of upTo.entries()) {
      await cards.draw(`${name}${i}`, { width, font, title: words.terminal, note: words.thisRun, lines: all.map((l, k) => ({ ...l, off: k > n })), glow: i === upTo.length - 1 ? glow : undefined });
    }
  };
  /** Some lines of a file; `marks` and `ids` name lines by what they say. */
  const file = (name, path, { from = 0, to, marks = {}, ids = {}, width = 1060, font = 20, glow, note = 'TypeScript' }) => cards.draw(name, {
    width, font, title: path.replace(`${inPackage}/`, ''), note, glow,
    lines: read(path).trimEnd().split('\n').slice(from, to).map((l) => ({
      html: /^\s*\/\//.test(l) ? dim(l) : code(l),
      id: Object.keys(ids).find((id) => ids[id].test(l)),
      mark: Object.keys(marks).find((m) => marks[m].test(l)) ?? '',
    })),
  });

  // ── the files ──────────────────────────────────────────────────────────────

  const tree = [{ html: `<span class="cmd">${packageId}/</span>` }];
  const listed = readdirSync(join(project, inPackage), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const kind of storyboard.tree) {
    if (!listed.includes(kind)) throw new Refusal(5, `the package has no ${kind}/`);
    tree.push({ html: `  <span class="key">${kind}/</span>`, id: kind });
    for (const f of readdirSync(join(project, inPackage, kind)).filter((f) => f !== 'index.ts').sort()) tree.push({ html: `    ${plain(f)}` });
  }
  await cards.draw('tree', { width: 640, font: 22, title: words.files, note: 'TypeScript', lines: tree });
  await file('code', ticketFile, { ids: { comment: /半小时/, fields: /fields:/ } });
  await git('init', '-q');
  writeFileSync(join(project, '.gitignore'), 'node_modules\ndist\n');
  const commit = async () => { await git('add', '-A'); await git('commit', '-qm', 'sync'); };
  await commit();

  // ── the first push ─────────────────────────────────────────────────────────

  const push = ['push', packageId];
  const pull = ['pull', packageId];
  const a = await connect(3000);
  const { page, at, must, box, shoot, settle } = a;
  const pushed = await a.os(push, 0);
  await terminal('push', { command: `os ${push.join(' ')}`, lines: pushed, upTo: [0, 1, 3, 6, 9, pushed.length - 1, pushed.length], ids: { plan: /this will/, done: /✓/ }, marks: { good: /✓/ } });
  await a.fill();

  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true });
  const app = `/apps/${packageId}`;
  const studio = `/studio/${packageId}/metadata`;
  const list = async (name, s = a, extra = {}) => {
    s.at(name);
    await s.open(`${app}/repair_ticket`);
    const row = (label) => s.page.getByRole('row').filter({ hasText: label });
    const boxes = { rows: union(await Promise.all(seed.tickets.map((t) => s.box(row(t.name), `the ticket "${t.name}"`)))) };
    for (const [key, label] of Object.entries(extra)) boxes[key] = await s.box(s.page.getByRole('columnheader').filter({ hasText: label }), `the column "${label}"`);
    await s.shoot([], boxes);
  };
  const dashboard = async (name, tiles, s = a) => {
    s.at(name);
    await s.open(`${app}/dashboard/repair_overview`);
    await s.page.waitForTimeout(1500); // the charts draw themselves
    const boxes = {};
    for (const [key, label] of Object.entries(tiles)) boxes[key] = await s.box(s.card(label), `the "${label}" card`);
    await s.shoot([], boxes);
  };
  const { tiles } = words;
  await list('list');
  await dashboard('dash', { all: tiles.all, open: tiles.open, status: tiles.status, equipment: tiles.equipment });

  // ── by hand in Studio ──────────────────────────────────────────────────────

  const save = page.locator('button').filter({ hasText: /^\s*保存\s*$/ }).first();
  const saved = async () => {
    await save.click();
    await must(page.locator('[data-sonner-toast]').filter({ hasText: /已保存/ }), 'the message that it is saved');
    await page.mouse.move(1, 899);
    for (const close of await page.locator('[data-sonner-toast] [data-close-button]').all()) await close.click({ force: true }).catch(() => {});
    await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
  };
  const header = (label) => page.getByRole('columnheader').filter({ hasText: new RegExp(`^\\s*${label}`) }).first();

  at('object');
  await a.open(`${studio}/object/repair_ticket`);
  await shoot([], { add: await box(button('添加字段'), '"添加字段"') });
  at('fieldForm');
  await button('添加字段').first().click();
  await page.getByPlaceholder('新字段').fill(words.field);
  await page.waitForTimeout(500);
  const [name, create] = [await box(page.getByPlaceholder('新字段'), 'the name of the field'), await box(button('创建'), '"创建"')];
  await shoot([], { form: union([[name[0], name[1] - 60, name[2], name[3]], create]), name, create });
  at('fieldMade');
  await button('创建').first().click();
  await page.waitForTimeout(1200);
  await shoot([], { save: await box(save, '"保存"') });
  await saved();
  at('fieldDone');
  await a.open(`${studio}/object/repair_ticket`);
  await shoot([], { column: await box(header(words.field), `the column "${words.field}"`) });

  at('view');
  await a.open(`${studio}/view/repair_ticket.default`);
  const addColumn = button('添加字段').last();
  await shoot([], { add: await box(addColumn, '"添加字段"') });
  at('viewPick');
  await addColumn.click();
  const choice = page.locator('[data-radix-popper-content-wrapper]').last().getByText(words.field, { exact: true });
  await shoot([], { choice: await box(choice, `the field "${words.field}"`) });
  at('viewAdded');
  await choice.click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(600);
  await shoot([], { column: await box(header(words.field), `the column "${words.field}"`), first: await box(page.getByText('问题', { exact: true }).last(), 'the column 问题') });
  at('viewNamed');
  await page.getByText('问题', { exact: true }).last().click();
  await page.getByLabel('表头').first().fill(words.column);
  await page.waitForTimeout(600);
  await shoot([], { column: await box(header(words.column), `the column "${words.column}"`), input: await box(page.getByLabel('表头'), '"表头"'), save: await box(save, '"保存"') });
  await saved();

  at('design');
  await a.open(`${studio}/dashboard/repair_overview`);
  await page.waitForTimeout(1200);
  const addTile = button('添加组件').last();
  await shoot([], { add: await box(addTile, '"添加组件"') });
  at('designPick');
  await addTile.click();
  const kpi = page.getByText('指标 (KPI)').last();
  await shoot([], { kpi: await box(kpi, '"指标 (KPI)"') });
  await kpi.click();
  await page.waitForTimeout(1000);
  await page.getByText(/选择数据来源/).first().click();
  await page.getByRole('option', { name: words.dataset }).first().click();
  await page.waitForTimeout(800);
  await button('添加字段').last().click();
  await page.getByText(/^工时/).last().click();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.getByLabel('标题').first().fill(words.metric);
  await page.waitForTimeout(1500);
  at('designMade');
  const metric = page.locator('[data-testid*="widget"], .react-grid-item, .rounded-lg, .rounded-xl').filter({ hasText: words.metric }).last();
  await metric.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await shoot([], { metric: await box(metric, `the "${words.metric}" card`), save: await box(save, '"保存"') });
  await save.click();
  await page.waitForTimeout(2500);

  // ── the people who use it ──────────────────────────────────────────────────

  const tickets = (await a.api('GET', 'repair_ticket?limit=50')).records;
  const engineer = Object.keys((await a.api('GET', 'repair_ticket?limit=1')).records[0]).find((k) => k === words.fieldName);
  for (const [i, t] of tickets.entries()) await a.api('PATCH', `repair_ticket/${t.id}`, { [engineer ?? words.fieldName]: people[i % people.length] });
  await list('live', a, { first: words.column, field: words.field });
  await dashboard('liveDash', { metric: words.metric });

  // ── back into the files ────────────────────────────────────────────────────

  const pulled = await a.os(pull, 0);
  await terminal('pull', { command: `os ${pull.join(' ')}`, lines: pulled, upTo: [0, 1, pulled.length - 1, pulled.length], marks: { good: /✓/ } });
  const diff = (await git('diff', '-U2', '--', join(inPackage, 'objects'), join(inPackage, 'views'))).split('\n')
    .filter((l) => l && !/^(diff|index|---) /.test(l))
    .map((l) => (/^\+\+\+ /.test(l) ? { html: `<span class="cmd">${plain(l.replace(`+++ b/${inPackage}/`, ''))}</span>` }
      : /^@@/.test(l) ? { html: dim(l.replace(/(@@.*@@).*/, '$1')) }
        : { html: `${plain(l[0])} ${/^.\s*\/\//.test(l) ? plain(l.slice(1)) : code(l.slice(1))}`, mark: { '+': 'good', '-': 'bad' }[l[0]] ?? '', id: /半小时/.test(l) ? 'comment' : undefined }));
  if (!diff.some((l) => l.id === 'comment' && !l.mark)) throw new Refusal(5, 'the comment is not in the diff as an unchanged line');
  await cards.draw('diff', { width: 1060, font: 20, title: 'git diff', note: words.thisRun, lines: diff });
  await commit();

  // ── both sides at once ─────────────────────────────────────────────────────

  await file('mergeFile0', ticketFile, { from: 8 });
  edit(ticketFile, "scale: 1 }),\n", `scale: 1 }),\n    cost: Field.currency({ label: '${words.cost}' }),\n`);
  await file('mergeFile1', ticketFile, { from: 8, marks: { lit: /cost:/ }, ids: { cost: /cost:/ } });
  at('mergeStudio');
  await a.open(`${studio}/object/repair_ticket`);
  await header('设备').click();
  await page.waitForTimeout(800);
  await must(page.getByLabel('显示名'), '"显示名"');
  await page.getByLabel('显示名').first().fill(words.equipment);
  await page.waitForTimeout(500);
  await shoot([], { input: await box(page.getByLabel('显示名'), '"显示名"'), save: await box(save, '"保存"') });
  await saved();
  const merged = await a.os(pull, 0);
  await terminal('merge', { command: `os ${pull.join(' ')}`, lines: [merged[0], merged[1], '  …', merged.at(-1)], upTo: [0, 4], marks: { good: /✓/ }, width: 1080 });
  if (!read(ticketFile).includes(`label: '${words.equipment}'`) || !/cost:/.test(read(ticketFile))) throw new Refusal(5, 'the pull did not keep both changes');
  await file('mergeFile2', ticketFile, { from: 8, marks: { good: /cost:|equipment:/ }, ids: { cost: /cost:/, equipment: /equipment:/ } });
  await a.os(push, 0);
  await commit();

  // ── the same place on both sides ───────────────────────────────────────────

  edit(ticketFile, "hours: Field.number({ label: '工时'", `hours: Field.number({ label: '${words.hoursHere}'`);
  await a.open(`${studio}/object/repair_ticket`);
  await header('工时').click();
  await page.waitForTimeout(800);
  await page.getByLabel('显示名').first().fill(words.hoursThere);
  await page.waitForTimeout(500);
  await saved();
  const both = await a.os(pull, 1);
  await terminal('conflict', { command: `os ${pull.join(' ')}`, lines: both, upTo: [0, both.length], width: 1300, font: 20 });
  const kept = `    hours: Field.number({ label: '${words.hoursHere}', scale: 1 }),\n`;
  const marked = read(ticketFile);
  const region = /<<<<<<< these files\n[\s\S]*?>>>>>>> the server\n/.exec(marked)?.[0];
  if (!region?.includes(words.hoursHere) || !region.includes(words.hoursThere)) throw new Refusal(5, 'the file does not hold both versions between marks');
  await file('marks', ticketFile, { from: 11, marks: { bad: /^(<<<<<<<|=======|>>>>>>>)/, lit: /hours:/ }, ids: { here: new RegExp(words.hoursHere), there: new RegExp(words.hoursThere), open: /^<<<<<<</, close: /^>>>>>>>/ } });
  await a.os(push, 1);
  edit(ticketFile, region, kept);
  await file('resolved', ticketFile, { from: 11, marks: { good: /hours:/ }, ids: { hours: /hours:/ } });
  const settled = await a.os(push, 0);
  await terminal('resolvedPush', { command: `os ${push.join(' ')}`, lines: settled, upTo: [0, settled.length], marks: { good: /✓/ }, width: 1080 });
  await commit();

  // ── a change that would lose data ──────────────────────────────────────────

  const whole = read(ticketFile);
  await file('drop0', ticketFile, { from: 18, marks: { bad: /hours:/ }, ids: { hours: /hours:/ } });
  edit(ticketFile, kept, '');
  const refused = await a.os(push, 1);
  if (!refused.some((l) => l.includes("Field 'hours' removed"))) throw new Refusal(5, `the push was refused for another reason: ${refused.join('\n')}`);
  await terminal('refused', { command: `os ${push.join(' ')}`, lines: refused, upTo: [0, refused.length], width: 1240, font: 21, marks: { bad: /✗|removed/ }, ids: { stop: /✗/, why: /removed/, how: /allow-data-loss/ }, glow: BAD });
  writeFileSync(join(project, ticketFile), whole);
  await a.context.close();

  // ── another server ─────────────────────────────────────────────────────────

  const b = await connect(3001);
  const there = [...push, '--url', b.base];
  const moved = await b.os(there, 0);
  await terminal('second', { command: `os ${there.join(' ')}`, lines: moved, upTo: [0, 2, 7, moved.length], marks: { good: /✓/ }, ids: { done: /✓/ }, glow: GOOD });
  await b.fill();
  await dashboard('secondDash', { metric: words.metric, all: tiles.all }, b);
  await b.context.close();
  await cards.close();
  return shots;
}
