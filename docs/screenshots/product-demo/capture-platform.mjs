// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Drive the running showcase app through the platform film: one definition, the screens that come out of
// it, an approval, and an agent's call over MCP that is first carried out and then refused.
//
// The records, the approval and both MCP answers are this run's own. If the read-only key were not refused,
// or a record count moved, the run stops: the film would be telling something that did not happen.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { rename } from './capture-shorts.mjs';
import { code, dim, openCards, plain } from './cards.mjs';
import { Refusal } from './refusal.mjs';
import { openScreens, union, WAIT_MS } from './screens.mjs';

const OBJECT = 'showcase_team';
const APP = '/apps/com.example.showcase';
const STUDIO = '/studio/com.example.showcase/metadata';
const BAD = [239, 68, 68];

/** An API key for one person, made the way anyone makes one: signed in, over the REST API. */
export async function mintKey(browser, base, persona) {
  const context = await browser.newContext();
  try {
    const signIn = await context.request.post(`${base}/api/v1/auth/sign-in/email`, { data: persona, headers: { origin: base } });
    if (!signIn.ok()) throw new Refusal(4, `sign-in as ${persona.email} answered ${signIn.status()}: ${await signIn.text()}`);
    const mint = await context.request.post(`${base}/api/v1/keys`, { data: { name: 'product-demo' }, headers: { origin: base } });
    const key = mint.ok() ? (await mint.json()).data : undefined;
    if (!key?.key?.startsWith('osk_') || !key.prefix) throw new Refusal(4, `POST /api/v1/keys as ${persona.email} gave no key (${mint.status()})`);
    return key;
  } finally {
    await context.close();
  }
}

/** The lines of this run's boot output that the terminal card shows, in order, grouped as they print. */
function bootLines(log, patterns) {
  const lines = log.split('\n').map((l) => l.trim());
  let from = 0;
  return patterns.map((p) => {
    const at = lines.findIndex((l, i) => i >= from && new RegExp(p).test(l));
    if (at < 0) throw new Refusal(5, `no line of the server's output matches /${p}/; the terminal card shows only printed lines`);
    from = at + 1;
    return lines[at];
  });
}

export async function capturePlatform({ browser, base, repo, bootLog, command, storyboard, text, fonts, dir, log }) {
  const { labels, names, records = {}, newTeam = storyboard.newTeam } = text;
  const run = { browser, base, app: storyboard.app, text, dir, log };
  const adminKey = await mintKey(browser, base, storyboard.personas.admin);
  const api = async (method, path, data) => {
    const res = await fetch(`${base}/api/v1/${path}`, { method, headers: { 'content-type': 'application/json', 'x-api-key': adminKey.key }, body: data && JSON.stringify(data) });
    if (!res.ok) throw new Refusal(5, `${method} /api/v1/${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  // The sample data is English; a film in another language renames the people and records it shows, as a user could.
  if (names) await rename(browser, base, Object.fromEntries(Object.entries(names).map(([who, name]) => [who, { ...storyboard.personas[who], name }])));
  for (const [object, titles] of Object.entries(records)) {
    const field = object === 'showcase_task' ? 'title' : 'name';
    const rows = (await api('GET', `data/${object}?limit=200`)).records;
    for (const [from, to] of Object.entries(titles)) {
      const row = rows.find((r) => r[field] === from);
      if (!row) throw new Refusal(5, `the showcase has no ${object} "${from}" to rename`);
      await api('PATCH', `data/${object}/${row.id}`, { [field]: to });
    }
  }
  const admin = await openScreens({ ...run, persona: storyboard.personas.admin });
  const { page, main, shots, at, must, box, textBox, exact, card, settle, shoot, open } = admin;
  const cards = await openCards({ browser, ...fonts, dir, shots, log });

  // ── the definition and the boot ────────────────────────────────────────────

  const source = readFileSync(join(repo, storyboard.sources, storyboard.definition.file), 'utf8').split('\n');
  const first = source.indexOf(storyboard.definition.from);
  const end = source.indexOf('});', first);
  if (first < 0 || end < 0) throw new Refusal(5, `${storyboard.definition.file} no longer has \`${storyboard.definition.from}\``);
  const body = source.slice(first, end + 1).filter((l) => !/^\s*\/\//.test(l));
  const fields = body.map((l, i) => (/: Field\./.test(l) ? i : -1)).filter((i) => i >= 0);
  if (fields.length !== 3) throw new Refusal(5, `the film says "three fields", but ${storyboard.definition.file} has ${fields.length}`);
  for (let lit = 0; lit <= fields.length; lit++) {
    await cards.draw(`code${lit}`, {
      width: 1530, title: storyboard.definition.file, note: labels.codeNote,
      lines: body.map((l, i) => ({ html: code(l), id: fields.includes(i) && `field${fields.indexOf(i)}`, mark: fields.indexOf(i) >= 0 && fields.indexOf(i) < lit ? 'lit' : '' })),
    });
  }
  const printed = bootLines(bootLog, storyboard.boot);
  for (let shown = 0; shown <= printed.length; shown++) {
    await cards.draw(`term${shown}`, {
      width: 1120, font: 25, title: labels.terminal, note: labels.thisRun,
      lines: [
        { html: `${dim('$')} <span class="cmd">${plain(command)}</span>` },
        ...printed.map((l, i) => ({ html: plain(l).replace('✓', '<span class="yes">✓</span>'), id: `line${i}`, off: i >= shown })),
      ],
    });
  }

  // ── the app ────────────────────────────────────────────────────────────────

  const rowOf = (label, p = page) => p.getByRole('row').filter({ hasText: label });
  const rows = async (names, p = page) => union(await Promise.all(names.map((n) => box(rowOf(n, p), `the row "${n}"`))));

  at('teams');
  await open(`${APP}/${OBJECT}`);
  // The showcase ships positions nobody holds, and says so above every screen until the notice is put away.
  await (await must(page.getByTestId('unheld-positions-put-away'), 'the notice about unheld positions')).click();
  await settle();
  await shoot([labels.teams, ...labels.seededTeams], { rows: await rows(labels.seededTeams) });

  const view = async (name, path, expect) => {
    at(name);
    await open(`${APP}/${path}`);
    await shoot([expect, labels.task]);
  };
  await view('grid', 'showcase_task', labels.tasks);
  await view('board', 'page/showcase_task_board', labels.board);
  await view('calendar', 'page/showcase_task_calendar', labels.calendar);
  await view('gantt', 'page/showcase_task_schedule', labels.gantt);

  at('dashboard');
  await open(`${APP}/dashboard/showcase_ops_dashboard`);
  await page.waitForTimeout(1500); // the charts draw themselves
  const tiles = {};
  for (const [key, label] of Object.entries(labels.tiles)) tiles[key] = await box(card(label), `the "${label}" card`);
  await shoot([labels.dashboard], tiles);

  // ── Studio ─────────────────────────────────────────────────────────────────

  const studioTab = (label) => page.getByRole('button', { name: label, exact: true });
  at('layout');
  await open(`${STUDIO}/object/showcase_task`);
  await (await must(studioTab(labels.layoutTab), `the "${labels.layoutTab}" tab`)).click();
  await settle();
  const drawn = (label) => page.locator('[role="button"]').filter({ has: page.getByText(label, { exact: true }) });
  await shoot([labels.taskObject], {
    fields: union(await Promise.all(labels.layoutFields.map((l) => box(drawn(l), `the field "${l}"`)))),
    source: await box(studioTab(labels.sourceTab), `the "${labels.sourceTab}" tab`),
  });

  at('source');
  await (await must(studioTab(labels.sourceTab), `the "${labels.sourceTab}" tab`)).click();
  await must(page.getByText('"showcase_task"').first(), 'the source of the object');
  await settle();
  const editor = await box(page.locator('.monaco-editor'), 'the source');
  await shoot([], { code: [editor[0], editor[1], editor[2] * 0.62, Math.min(editor[3], 420)] });

  at('flow');
  await open(`${STUDIO}/flow/showcase_budget_approval`);
  const node = (label) => page.locator('[role="button"]').filter({ has: page.getByText(label, { exact: true }) });
  const nodes = {};
  for (const [key, label] of Object.entries(labels.nodes)) nodes[key] = await box(node(label), `the step "${label}"`);
  await shoot([labels.flow], { ...nodes, graph: union(Object.values(nodes)) });

  // ── an approval ────────────────────────────────────────────────────────────

  const project = (await api('GET', 'data/showcase_project')).records.find((r) => r.name === labels.project);
  if (!project) throw new Refusal(5, `the showcase has no project "${labels.project}"`);
  await api('PATCH', `data/showcase_project/${project.id}`, { budget: storyboard.budget });

  at('inbox');
  const waiting = rowOf(labels.flow).filter({ hasText: labels.project });
  const until = Date.now() + WAIT_MS;
  do { await open('/apps/com.objectstack.workbench/component/approvals/inbox'); } while (!await waiting.count() && Date.now() < until);
  await shoot([labels.inbox, labels.flow], {
    row: await box(waiting, `the request for "${labels.project}"`),
    request: await textBox(exact(labels.flow, waiting), `"${labels.flow}" on that row`),
  });

  at('request');
  await (await must(exact(labels.flow, waiting), `"${labels.flow}"`)).click();
  await settle();
  const next = page.getByRole('checkbox', { name: labels.openNext });
  if (await (await must(next, `the "${labels.openNext}" box`)).isChecked()) await next.click();
  const approve = page.getByRole('button', { name: labels.approve, exact: true });
  const activity = page.getByTestId('approval-decision-activity');
  await shoot([labels.project, labels.pending], { approve: await box(approve, `the "${labels.approve}" button`), activity: await box(activity, 'the approval activity') });

  at('approved');
  await (await must(approve, `the "${labels.approve}" button`)).click();
  await (await must(page.getByRole('button', { name: labels.confirm, exact: true }), `the "${labels.confirm}" button`)).click();
  await must(activity.filter({ hasText: labels.approved }), `"${labels.approved}" in the approval activity`);
  await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
  await settle();
  await shoot([], { activity: await box(activity, 'the approval activity') });

  // ── an agent, over MCP ─────────────────────────────────────────────────────

  const payload = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'create_record', arguments: { objectName: OBJECT, data: newTeam } } };
  const bodyText = JSON.stringify(payload, null, 2);
  const call = async (key) => {
    const res = await fetch(`${base}/api/v1/mcp`, {
      method: 'POST', body: bodyText,
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-api-key': key.key },
    });
    const raw = await res.text();
    let result;
    try { ({ result } = JSON.parse(raw)); } catch { /* reported below */ }
    if (typeof result?.content?.[0]?.text !== 'string') throw new Refusal(5, `the MCP endpoint answered ${res.status}: ${raw.slice(0, 300)}`);
    return result;
  };
  const teams = async () => (await api('GET', `data/${OBJECT}`)).records;
  const request = (name, key, who, reached) => {
    const head = [{ html: dim('POST /api/v1/mcp') }, { html: `${dim('x-api-key:')} ${plain(key.prefix)}…`, id: 'key', mark: 'lit' }, { html: '' }];
    const lines = bodyText.split('\n').map((l) => ({ html: code(l), id: /"create_record"/.test(l) && 'call' }));
    return cards.draw(name, { width: 780, font: 21, title: labels.client, note: who, lines: [...head, ...lines].map((l, i, all) => ({ ...l, off: i >= Math.round(all.length * reached) })) });
  };
  for (const [i, reached] of [0.12, 0.35, 0.6, 0.8, 1].entries()) await request(`call${i}`, adminKey, labels.adminKey, reached);

  const before = await teams();
  const created = await call(adminKey);
  const after = await teams();
  const record = after.find((r) => r.name === newTeam.name);
  if (created.isError || !record || after.length !== before.length + 1) throw new Refusal(5, `the agent's call did not create one team: ${created.content[0].text.slice(0, 300)}`);

  at('teamsAfter');
  await open(`${APP}/${OBJECT}`);
  await shoot([labels.teams, newTeam.name], { row: await rows([newTeam.name]) });

  at('record');
  await open(`${APP}/${OBJECT}/record/${record.id}`);
  await (await must(exact(labels.systemSection), `the "${labels.systemSection}" section`)).click();
  await page.waitForTimeout(700);
  const createdBy = exact(labels.createdBy).first().locator('xpath=ancestor::*[.//*[normalize-space(text())="' + labels.adminName + '"]][1]');
  await shoot([newTeam.name], { createdBy: await box(createdBy, `"${labels.createdBy}" with "${labels.adminName}"`) });
  await admin.context.close();

  // ── the same call with a read-only key ─────────────────────────────────────

  const auditorKey = await mintKey(browser, base, storyboard.personas.auditor);
  const refused = await call(auditorKey);
  if (!refused.isError) throw new Refusal(5, `the read-only key was NOT refused: ${refused.content[0].text.slice(0, 300)}`);
  if ((await teams()).length !== after.length) throw new Refusal(5, 'the number of teams moved on a refused call');
  await request('callRo', auditorKey, labels.auditorKey, 1);
  await cards.draw('refused', {
    width: 800, font: 21, title: labels.answer, note: labels.decoded, glow: BAD,
    lines: [
      { html: '<span class="key">"isError"</span>: true', mark: 'bad', id: 'error' },
      ...refused.content[0].text.split('\n').map((l) => ({ html: code(l), mark: /"code"/.test(l) ? 'bad' : '' })),
    ],
  });

  const auditor = await openScreens({ ...run, persona: storyboard.personas.auditor, shots });
  auditor.at('auditorTeams');
  await auditor.open(`${APP}/${OBJECT}`);
  await auditor.shoot([labels.teams, newTeam.name], { rows: await rows([newTeam.name, ...labels.seededTeams], auditor.page) });
  if (await auditor.page.getByRole('button', { name: labels.newTeam }).count()) throw new Refusal(5, `the read-only person sees a "${labels.newTeam}" button`);
  await auditor.context.close();
  await cards.close();
  return shots;
}
