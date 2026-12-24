// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The later lessons of the course "从零搭一套采购管理", on the app that lessons 1 to 4 left behind: who may see
// and change what, going back to an earlier version, the API, and handing the app to Claude Code.
//
// Each lesson goes on from the data the one before left, so they run in order.

import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { code, dim, openCards, plain } from './cards.mjs';
import { Refusal } from './refusal.mjs';
import { openScreens, union, WAIT_MS } from './screens.mjs';

/** Run one command line and give back what it printed. */
const runShell = (command, cwd, { name, email }) => new Promise((ok, fail) => {
  const child = spawn('bash', ['-c', command], { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_CONFIG_GLOBAL: '/dev/null' } });
  let out = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
  child.on('close', (status) => (status === 0 ? ok(out) : fail(new Refusal(5, `\`${command}\` failed: ${out.slice(-400)}`))));
});

export async function captureLater({ browser, base, storyboard, text, dir, log, fonts, only, claude }) {
  // `ui` is what the console says, `labels` what this app calls its things, `names` their API names.
  const { packageId, namespace, people, ui, labels, names } = storyboard;
  const REQUEST = `${namespace}_${names.request}`;
  const FLOW = names.flow;
  const shots = {};
  const screensFor = async (who) => {
    const { email, password } = people[who];
    const s = await openScreens({ browser, base, app: '/_console', persona: { email, password }, text, dir, log, shots });
    const { page } = s;
    s.button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
    s.dialog = page.locator('[role=dialog],[role=alertdialog]').last();
    s.toast = async (label) => {
      const t = await s.must(page.getByText(label), `"${label}"`);
      // Advice comes in a second notice, over the page: close it and keep the one that says it is saved.
      for (const other of await page.locator('[data-sonner-toast]').filter({ hasNotText: label }).all()) await other.locator('[data-close-button]').click({ force: true }).catch(() => {});
      await page.waitForTimeout(700);
      return s.box(t.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(t), 'the message');
    };
    s.toastGone = async () => {
      await page.mouse.move(1, 899);
      for (const close of await page.locator('[data-sonner-toast] [data-close-button]').all()) await close.click({ force: true }).catch(() => {});
      await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
      await page.waitForTimeout(400);
    };
    s.call = async (method, path, data) => {
      const res = await s.context.request.fetch(`${base}/api/v1/${path}`, { method, data, headers: { origin: base } });
      if (!res.ok()) throw new Refusal(4, `${path} answered ${res.status()}: ${(await res.text()).slice(0, 300)}`);
      return res.json();
    };
    s.records = async (object) => (await s.call('GET', `data/${object}?limit=200`)).records;
    s.row = (label) => page.getByRole('row').filter({ hasText: label }).first();
    return s;
  };
  const studio = (path) => `/studio/${packageId}/${path}`;
  const app = (path) => `/apps/${packageId}/${path}`;
  const board = app(`${REQUEST}/view/${REQUEST}.${names.board}`);

  const admin = await screensFor('admin');
  const { page } = admin;

  /** The people of the later lessons, and the deal price that lesson 5 is about, unless they are there already. */
  const prepare = async () => {
    const [org] = (await admin.call('GET', 'auth/organization/list')) ?? [];
    if (org) await admin.call('POST', 'auth/organization/update', { organizationId: org.id, data: { name: storyboard.organization } });
    const users = await admin.records('sys_user');
    for (const [who, { name, email, password }] of Object.entries(people)) {
      if (who === 'admin' || users.some((u) => u.email === email)) continue;
      await admin.call('POST', 'auth/admin/create-user', { name, email, password, mustChangePassword: false });
    }
    const { item } = await admin.call('GET', `meta/object/${REQUEST}`).then((r) => ({ item: r.data?.item ?? r.item ?? r }));
    if (!JSON.stringify(item).includes(names.price)) {
      await admin.open(studio(`metadata/object/${REQUEST}?tab=layout`));
      await admin.button(ui.addField).click();
      await page.getByPlaceholder(ui.newField).fill(labels.price);
      await page.getByRole('combobox').last().click();
      await page.keyboard.type(ui.currency);
      await page.waitForTimeout(500);
      await page.getByRole('option').filter({ hasText: ui.currency }).first().click();
      await admin.button(ui.create).click();
      await page.waitForTimeout(1200);
      await admin.button(ui.save).click();
      await admin.toast(new RegExp(`${ui.saved}.*${labels.request}`));
      await admin.toastGone();
    }
    // Off camera: finance keeps a set of its own, and the approval runs as the system, because a person who may
    // not change the status would otherwise stop the flow at its first step.
    const [asker, finance] = ['asker', 'finance'].map((who) => people[who].email);
    const all = await admin.records('sys_user');
    const idOf = (mail) => all.find((u) => u.email === mail).id;
    const own = (type, name) => `meta/${type}/${name}?package=${packageId}`;
    const grants = await admin.records('sys_user_permission_set');
    if (!grants.some((g) => g.permission_set === names.financeSet)) {
      const every = { allowRead: true, allowEdit: true, viewAllRecords: true, modifyAllRecords: true };
      await admin.call('PUT', own('permission', names.financeSet), { name: names.financeSet, label: labels.financeSet, objects: { [REQUEST]: every } });
      await admin.call('POST', 'data/sys_user_permission_set', { user_id: idOf(finance), permission_set: names.financeSet });
    }
    for (const g of grants.filter((x) => x.permission_set === names.memberSet)) await admin.call('DELETE', `data/sys_user_permission_set/${g.id}`);
    if (grants.some((g) => g.permission_set === names.memberSet)) await admin.call('DELETE', own('permission', names.memberSet));
    const { item: { _diagnostics, ...flow } } = await admin.call('GET', `meta/flow/${FLOW}`).then((r) => ({ item: r.item ?? r }));
    void _diagnostics;
    if (flow.runAs !== 'system') await admin.call('PUT', own('flow', FLOW), { ...flow, runAs: 'system' });
    const request = (await admin.records(REQUEST)).find((r) => r.name === storyboard.request.name);
    if (!request) throw new Refusal(5, `there is no request "${storyboard.request.name}"`);
    await admin.call('PATCH', `data/${REQUEST}/${request.id}`, { [names.price]: storyboard.request.price, owner_id: idOf(asker) });
    return { request };
  };

  const lessons = {
    async 'build-permissions'() {
      const { request } = await prepare();
      const tick = (object, what) => page.locator(`[aria-label="${namespace}_${object} ${what}"]`).first();
      admin.at('priceField');
      await admin.open(studio(`metadata/object/${REQUEST}?tab=layout`));
      const field = page.getByText(labels.price, { exact: true }).first();
      const [fx, fy, , fh] = await admin.box(field, `the field "${labels.price}"`);
      await admin.shoot([], { field: [fx - 14, fy - 12, 460, fh + 24] });
      const newSet = async (label) => {
        await admin.open(studio('metadata/permission/new'));
        await page.locator('#mdf-label').fill(label);
        await page.waitForTimeout(600);
      };
      const save = page.getByRole('button', { name: new RegExp(ui.save) }).first();
      const makeSet = async (label) => {
        await save.click();
        await admin.must(admin.row(labels.request), `the matrix of ${label}`);
        await admin.settle();
        await admin.toastGone();
      };
      // The buyer's set is made the same way, off camera.
      await newSet(labels.buyerSet);
      await makeSet(labels.buyerSet);
      for (const [label, object] of [[labels.lines, names.lines], [labels.request, names.request], [labels.supplier, names.supplier]]) {
        await admin.row(label).getByText(ui.all, { exact: true }).click();
        for (const all of [ui.viewAll, ui.modifyAll]) await tick(object, all).click();
      }
      await save.click();
      await admin.toast(new RegExp(`${ui.saved}.*${labels.buyerSet}`));

      admin.at('setNamed');
      await newSet(labels.askerSet);
      await admin.shoot([], { name: await admin.box(page.locator('#mdf-label'), 'the name'), save: await admin.box(save, `"${ui.save}"`) });
      admin.at('setEmpty');
      await makeSet(labels.askerSet);
      const rowBox = async (label) => { const [x, y, , h] = await admin.box(admin.row(label), label); return [x, y, 830, h]; };
      await admin.shoot([], { request: await rowBox(labels.request) });
      admin.at('setTicked');
      for (const what of [ui.create, ui.read, ui.edit]) for (const object of [names.request, names.lines]) await tick(object, what).click();
      await tick(names.supplier, ui.read).click();
      await tick(names.supplier, ui.viewAll).click();
      await page.waitForTimeout(400);
      const head = await admin.box(page.getByRole('columnheader', { name: ui.createColumn, exact: true }), `"${ui.createColumn}"`);
      const last = await admin.box(page.getByRole('columnheader', { name: ui.removeColumn, exact: true }), `"${ui.removeColumn}"`);
      const cell = async (object, what) => admin.box(tick(object, what), `${object} ${what}`);
      await admin.shoot([], {
        columns: union([head, last]), request: await rowBox(labels.request), supplier: await rowBox(labels.supplier),
        create: await cell(names.request, ui.create), remove: await cell(names.request, ui.remove), supplierEdit: await cell(names.supplier, ui.edit),
      });
      admin.at('fields');
      await page.getByText(labels.request, { exact: true }).last().click();
      const price = page.getByRole('row').filter({ hasText: names.price }).last();
      await admin.must(price, `the field "${labels.price}"`);
      await page.waitForTimeout(700);
      const line = async () => { const [x, y, w, h] = await admin.box(price, `the line "${labels.price}"`); return [x - 6, y, Math.min(w, 960), h]; };
      await admin.shoot([], { line: await line(), read: await admin.box(price.getByRole('checkbox').first(), `the box "${ui.readBox}"`) });
      admin.at('fieldHidden');
      await price.getByRole('checkbox').first().click();
      await page.waitForTimeout(400);
      const state = page.getByRole('row').filter({ hasText: names.state }).last();
      const stateLine = async () => { const [x, y, w, h] = await admin.box(state, `the line "${labels.state}"`); return [x - 6, y, Math.min(w, 960), h]; };
      await admin.shoot([], { line: await line(), state: await stateLine(), write: await admin.box(state.getByRole('checkbox').nth(1), `the box "${ui.editBox}"`) });
      admin.at('stateLocked');
      await state.getByRole('checkbox').nth(1).click();
      await page.waitForTimeout(400);
      await admin.shoot([], { state: await stateLine(), save: await admin.box(save, `"${ui.save}"`) });
      admin.at('setSaved');
      await save.click();
      await admin.shoot([], { toast: await admin.toast(new RegExp(`${ui.saved}.*${labels.askerSet}`)) });
      await admin.toastGone();

      const grant = async (who, set, film) => {
        const user = (await admin.records('sys_user')).find((u) => u.email === people[who].email);
        await admin.open(`/apps/com.objectstack.setup/sys_user/record/${user.id}`);
        await (await admin.must(page.getByRole('tab', { name: new RegExp(ui.sets) }), `the tab "${ui.sets}"`)).click();
        await admin.settle();
        const add = page.locator('#console-main-content').getByRole('button', { name: ui.new, exact: true }).last();
        if (film) { admin.at('person'); await admin.shoot([people[who].name], { add: await admin.box(add, `"${ui.new}"`) }); }
        await add.click();
        await admin.must(admin.dialog, 'the form of a grant');
        await page.waitForTimeout(800);
        await admin.dialog.locator('button').filter({ hasText: new RegExp(ui.choose) }).last().click();
        const choice = page.getByRole('option').filter({ hasText: set }).first();
        await admin.must(choice, `the set "${set}"`);
        await page.waitForTimeout(500);
        if (film) { admin.at('grantPick'); await admin.shoot([], { choice: await admin.box(choice, set) }); }
        await choice.click();
        await page.waitForTimeout(500);
        const create = admin.dialog.getByRole('button', { name: new RegExp(`^${ui.create}`) }).last();
        if (film) { admin.at('grantReady'); await admin.shoot([], { create: await admin.box(create, `"${ui.create}"`) }); }
        await create.click();
        await admin.settle();
        await admin.toastGone();
        if (film) {
          admin.at('granted');
          const held = page.locator('#console-main-content').getByText(set, { exact: true }).first();
          const [x, y] = await admin.box(held, `"${set}" among the sets of ${people[who].name}`);
          await admin.shoot([], { held: [x - 12, y - 14, 420, 66] });
        }
      };
      await grant('buyer', labels.buyerSet);
      await grant('asker', labels.askerSet, true);

      for (const [who, name, sees] of [['buyer', 'recordBuyer', true], ['asker', 'recordAsker', false]]) {
        const s = await screensFor(who);
        s.at(name);
        await s.open(app(`${REQUEST}/record/${request.id}`));
        const label = s.exact(labels.price);
        if ((await label.count() > 0) !== sees) throw new Refusal(5, `${people[who].name} ${sees ? 'does not see' : 'sees'} "${labels.price}"`);
        const last = await s.box(s.exact(sees ? labels.price : labels.lastSeen), 'the last field');
        const first = await s.box(s.exact(labels.amount), `"${labels.amount}"`);
        const me = await s.box(s.page.locator('[data-sidebar=footer]').getByText(people[who].name, { exact: true }), 'who is signed in');
        await s.shoot([storyboard.request.name], {
          fields: [first[0] - 8, first[1] - 14, 404, last[1] - first[1] + 44], me: [8, me[1] - 14, 239, 44],
          ...(sees && { price: [last[0] - 8, last[1] - 13, 404, last[3] + 26] }),
        });
        await s.context.close();
      }
    },
    async 'build-history'() {
      const limit = async () => {
        const edges = await admin.call('GET', `meta/flow/${FLOW}`).then((r) => (r.item ?? r).edges);
        return Number(/>\s*(\d+)/.exec(edges.find((e) => e.label === labels.over).condition.source)[1]);
      };
      const rule = async (name, reach) => {
        admin.at(name);
        await admin.open(studio(`metadata/flow/${FLOW}`));
        const edge = page.getByText(labels.over, { exact: true }).first();
        await admin.must(edge, `the branch "${labels.over}"`);
        if (reach === 'whole') return admin.shoot([], { edge: await admin.box(edge, 'the branch') });
        await edge.click();
        await page.waitForTimeout(500);
        await (await admin.must(page.getByText(ui.condition, { exact: true }), 'the condition')).click();
        await page.waitForTimeout(700);
        return undefined;
      };
      const amount = page.locator('input[type=number]').last();
      const around = async () => { const [x, y, w, h] = await admin.box(amount, 'the amount'); return [x - 260, y - 8, w + 268, h + 16]; };
      const save = admin.button(ui.save);
      if (await limit() !== 10000) throw new Refusal(5, 'the approval does not start at 10,000');
      await rule('flowWhole', 'whole');
      await rule('limitBefore');
      await admin.shoot([], { amount: await admin.box(amount, 'the amount'), line: await around() });
      admin.at('limitWrong');
      await amount.fill('100000');
      await page.waitForTimeout(500);
      await admin.shoot([], { amount: await admin.box(amount, 'the amount'), line: await around(), save: await admin.box(save, `"${ui.save}"`) });
      admin.at('limitSaved');
      await save.click();
      await admin.shoot([], { toast: await admin.toast(new RegExp(ui.saved)) });
      await admin.toastGone();
      if (await limit() !== 100000) throw new Refusal(5, 'the slip was not saved');

      const versions = page.getByText(/^v\d+$/);
      const entry = async (i) => {
        const [x, y, , h] = await admin.box(versions.nth(i).locator('xpath=ancestor::div[contains(@class,"border")][1]'), `version ${i}`);
        return [x, y, 936, h];
      };
      const history = async (name) => {
        admin.at(name);
        await admin.open(studio(`metadata/flow/${FLOW}?tab=history`));
        await admin.must(versions, 'a version');
        await page.waitForTimeout(500);
      };
      await history('versions');
      const back = page.getByRole('button', { name: new RegExp(ui.rollBack) });
      // A save leaves two lines, the draft and its publishing: the version before the slip is the third.
      const [count, buttons] = [await versions.count(), await back.count()];
      if (count < 3 || buttons < 1) throw new Refusal(5, `the history shows ${count} versions and ${buttons} ways back`);
      const target = back.nth(2 - (count - buttons));
      await admin.shoot([], { first: await entry(0), top: union([await entry(0), await entry(1)]), before: await entry(2), back: await admin.box(target, 'the way back') });
      admin.at('rollbackAsk');
      await target.click();
      await admin.must(admin.dialog, 'the question before a rollback');
      await page.waitForTimeout(500);
      const yes = admin.dialog.getByRole('button').filter({ hasText: new RegExp(ui.agree) }).last();
      await admin.shoot([], { dialog: await admin.box(admin.dialog, 'the question'), yes: await admin.box(yes, 'the way to agree') });
      admin.at('rolledBack');
      await yes.click();
      // The page adds the rollback itself as the newest version.
      await admin.must(page.getByText(ui.rolledBack, { exact: true }), 'the rollback among the versions');
      await page.waitForTimeout(800);
      await admin.shoot([], { first: await entry(0) });
      if (await limit() !== 10000) throw new Refusal(5, 'the approval did not go back to 10,000');
      await rule('limitBack');
      await admin.shoot([], { amount: await admin.box(amount, 'the amount'), line: await around() });
    },
    async 'build-api'() {
      const cards = await openCards({ browser, sans: fonts.sans, mono: fonts.mono, dir, shots, log });
      // The system that connects has a person of its own, with the applicant's rights.
      const { portal } = people;
      if (!(await admin.records('sys_user')).some((u) => u.email === portal.email)) {
        await admin.call('POST', 'auth/admin/create-user', { name: portal.name, email: portal.email, password: portal.password, mustChangePassword: false });
      }
      const door = (await admin.records('sys_user')).find((u) => u.email === portal.email);
      if (!(await admin.records('sys_user_permission_set')).some((g) => g.user_id === door.id && g.permission_set === names.askerSet)) {
        await admin.call('POST', 'data/sys_user_permission_set', { user_id: door.id, permission_set: names.askerSet });
      }

      admin.at('apiPage');
      await admin.context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await admin.open(studio(`metadata/object/${REQUEST}?tab=api`));
      const line = async (verb, i = 0) => { const [x, y, w, h] = await admin.box(page.getByText(verb, { exact: true }).nth(i), verb); return [x - 14, y - 9, 1296, h + 18, w].slice(0, 4); };
      const ends = await Promise.all([line('GET'), line('POST'), line('GET', 1), line('PATCH'), line('DELETE')]);
      const copy = page.getByRole('button', { name: /cURL/ }).nth(1);
      const body = await admin.box(page.getByText(ui.exampleBody, { exact: true }).locator('xpath=ancestor::div[contains(@class,"border")][1]'), 'the example');
      await admin.shoot([], { ends: union(ends), create: ends[1], copy: await admin.box(copy, '"cURL"'), body });
      admin.at('apiCopied');
      await copy.click();
      await page.waitForTimeout(400);
      await admin.shoot([], { create: ends[1], copy: await admin.box(page.getByRole('button', { name: new RegExp(ui.copied) }).first(), `"${ui.copied}"`) });
      const copied = await page.evaluate(() => navigator.clipboard.readText());

      /** A key of `who`; the page shows it once, as dots, and it is only ever read from the answer. */
      const keyOf = async (who, name, film) => {
        const s = await screensFor(who);
        await s.open('/apps/com.objectstack.account/sys_api_key');
        if (film) {
          // The list shows how each key begins: leave that column out of the picture.
          await s.button(ui.viewSettings).click();
          await (await s.must(s.page.getByRole('button', { name: new RegExp(ui.hidePrefix) }), `the way to hide "${ui.prefix}"`)).click();
          await s.page.keyboard.press('Escape');
          await s.page.waitForTimeout(500);
        }
        await s.button(ui.createKey).click();
        await s.must(s.dialog, 'the form of a key');
        await s.dialog.locator('input').first().fill(name);
        await s.page.waitForTimeout(500);
        const ok = s.dialog.getByRole('button', { name: ui.confirm, exact: true });
        if (film) { s.at('keyForm'); await s.shoot([], { dialog: await s.box(s.dialog, 'the form'), ok: await s.box(ok, `"${ui.confirm}"`) }); }
        const [answer] = await Promise.all([s.page.waitForResponse((r) => r.request().method() === 'POST' && /key/.test(r.url())), ok.click()]);
        const secret = /"(osk_[^"]{20,})"/.exec(await answer.text())?.[1];
        if (!secret) throw new Refusal(5, `the server gave no key for ${name}`);
        await s.must(s.dialog.getByText(ui.keySaved), 'that the key is shown once');
        await s.page.waitForTimeout(500);
        if (await s.page.evaluate((k) => document.body.innerText.includes(k) || [...document.querySelectorAll('input')].some((i) => i.type !== 'password' && i.value.includes(k)), secret)) throw new Refusal(5, 'the page shows the key');
        if (film) { s.at('keyOnce'); await s.shoot([], { dialog: await s.box(s.dialog, 'the notice') }); }
        await s.dialog.getByText(ui.keySaved).click();
        await s.page.waitForTimeout(300);
        await s.page.keyboard.press('Escape');
        const keys = await s.records('sys_api_key');
        const made = keys.filter((k) => k.name === name).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
        return { s, secret, id: made.id };
      };
      const door1 = await keyOf('portal', portal.name, true);
      await door1.s.open(`/apps/com.objectstack.account/sys_api_key/record/${door1.id}`);
      const revoke = door1.s.page.getByRole('button', { name: new RegExp(ui.revoke) }).first();
      door1.s.at('keyRecord');
      await door1.s.shoot([portal.name], { revoke: await door1.s.box(revoke, `"${ui.revoke}"`) });

      // The command the page gave, with a key from the environment and a request of our own.
      const { order } = storyboard;
      const given = copied.replace('<token>', '$OBJECTOS_KEY').replace(/-d '[^']*'/, `-d '${JSON.stringify(order.data)}'`).replaceAll("'", '"').replace(/-d "(.*)"$/s, (_, d) => `-d '${d}'`);
      if (given === copied || !given.includes('$OBJECTOS_KEY')) throw new Refusal(5, `the page copies another command now: ${copied}`);
      const sh = (command, keys, more = {}) => new Promise((done, fail) => {
        const child = spawn('bash', ['-c', command], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...keys, ...more, no_proxy: 'localhost' } });
        let out = '';
        for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { out += d; });
        child.on('close', () => (Object.values(keys).some((k) => out.includes(k)) ? fail(new Refusal(5, 'a key was printed')) : done(out.trimEnd())));
      });
      const quiet = given.replace('curl ', 'curl -s ');
      const show = `| jq '.record | {name, ${names.amount}, ${names.date}, created_at}'`;
      const posted = await sh(`${quiet} ${show}`, { OBJECTOS_KEY: door1.secret });
      if (!posted.includes(order.data.name)) throw new Refusal(5, `the request was not taken: ${posted}`);
      const prompt = (command) => command.split('\n').map((l, i) => ({ html: `${i ? '  ' : dim('$ ')}<span class="cmd">${plain(l.trimStart())}</span>`, cmd: true }));
      const printed = [...prompt(`${quiet} \\\n  ${show}`), ...posted.split('\n').map((l) => ({ html: code(l) }))];
      const from = printed.findIndex((l) => !l.cmd);
      const post = (name, reached) => cards.draw(name, { width: 1220, font: 22, title: portal.name, note: ui.terminal, lines: printed.map((l, i) => ({ ...l, off: i >= reached, mark: /OBJECTOS_KEY/.test(l.html) ? 'lit' : i >= from && /"name"/.test(l.html) ? 'good' : '', id: i === printed.length - 1 ? 'end' : undefined })) });
      await post('post0', from);
      await post('post1', printed.length);

      const made = (await admin.records(REQUEST)).find((r) => r.name === order.data.name);
      if (made.owner_id !== door.id) throw new Refusal(5, 'the request does not belong to the portal');
      for (let i = 0; i < 20 && (await admin.records(REQUEST)).find((r) => r.id === made.id)[names.state] !== names.pending; i++) await page.waitForTimeout(400);
      const who = await screensFor('buyer');
      who.at('listNew');
      await who.open(board);
      // The board of lesson 2: the new request already stands in the column of those in approval.
      const card = await who.must(who.exact(order.data.name), 'the new request on the board');
      await card.scrollIntoViewIfNeeded();
      await who.page.waitForTimeout(400);
      const [nx, ny] = await who.box(card, 'the new request on the board');
      await who.shoot([order.data.name], { card: [nx - 20, ny - 18, 286, 130] });
      admin.at('recordNew');
      await admin.open(app(`${REQUEST}/record/${made.id}`));
      await admin.shoot([order.data.name], { state: await admin.box(page.locator('#console-main-content').getByText(labels.pending, { exact: true }).last(), `"${labels.pending}"`) });

      // The approval is over, and the buyer has put in what was paid. Then both keys ask for the same request.
      const waiting = (await admin.records('sys_approval_request')).find((r) => r.record_id === made.id && r.status === 'pending');
      await admin.call('POST', `approvals/requests/${waiting.id}/approve`, { comment: labels.approve });
      await page.waitForTimeout(1500);
      await who.call('PATCH', `data/${REQUEST}/${made.id}`, { [names.price]: order.price });
      const door2 = await keyOf('buyer', labels.buyerSet);
      const address = `${base}/api/v1/data/${REQUEST}/${made.id}?select=name,${names.amount},${names.state},${names.price}`;
      const get = (key) => `curl -s "$REQUEST" -H "Authorization: Bearer $${key}" \\\n  | jq .record`;
      const answers = {};
      for (const [name, key, k, title] of [['getBuyer', 'BUYER_KEY', door2.secret, labels.buyerKey], ['getPortal', 'PORTAL_KEY', door1.secret, labels.portalKey]]) {
        const out = await sh(get(key), { [key]: k }, { REQUEST: address });
        answers[name] = out;
        const lines = [...prompt(get(key)), ...out.split('\n').map((l) => ({ html: code(l), mark: l.includes(names.price) ? 'good' : '', id: l.includes(names.price) ? 'price' : undefined }))];
        await cards.draw(name, { width: 1000, font: 24, title, note: ui.terminal, lines });
      }
      if (!answers.getBuyer.includes(names.price) || answers.getPortal.includes(names.price) || !answers.getPortal.includes(order.data.name)) throw new Refusal(5, `the keys see the wrong fields: ${JSON.stringify(answers)}`);

      // Neither key outlives the walk.
      for (const { s, id, secret } of [door1, door2]) {
        await s.open(`/apps/com.objectstack.account/sys_api_key/record/${id}`);
        await s.page.getByRole('button', { name: new RegExp(ui.revoke) }).first().click();
        await s.must(s.dialog, 'the question before a key is revoked');
        await s.page.waitForTimeout(500);
        if (s === door1.s) { s.at('keyRevoke'); await s.shoot([], { dialog: await s.box(s.dialog, 'the question') }); }
        await s.dialog.getByRole('button', { name: new RegExp(ui.revoke) }).last().click();
        await s.page.waitForTimeout(1200);
        const after = await fetch(`${base}/api/v1/data/${REQUEST}?limit=1`, { headers: { authorization: `Bearer ${secret}` } });
        if (after.ok) throw new Refusal(5, 'a revoked key still reads');
        await s.context.close();
      }
      await who.context.close();
      await cards.close();
    },
    async 'build-as-code'() {
      const cards = await openCards({ browser, sans: fonts.sans, mono: fonts.mono, dir, shots, log });
      const editor = page.locator('.monaco-editor').first();
      const source = async (name, path, title) => {
        admin.at(name);
        await admin.open(studio(`${path}?tab=source`));
        await admin.must(editor, `the source of ${title}`);
        await page.waitForTimeout(1200);
        const [x, y, w, h] = await admin.box(editor, 'the source');
        await admin.shoot([], { code: [x, y, w * 0.62, Math.min(h, 420)] });
      };
      await source('sourceObject', `metadata/object/${REQUEST}`, labels.request);
      await source('sourceFlow', `metadata/flow/${FLOW}`, labels.flow);
      await source('sourceSet', `metadata/permission/${names.askerSet}`, labels.askerSet);

      // The export, as a person downloads it, goes into a repository of its own.
      admin.at('overview');
      await admin.open(studio('overview'));
      const get = admin.button(ui.export);
      await admin.shoot([], { get: await admin.box(get, `"${ui.export}"`) });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: WAIT_MS }), get.click()]);
      const project = join(claude.project, names.project);
      rmSync(project, { recursive: true, force: true });
      mkdirSync(project, { recursive: true });
      const file = download.suggestedFilename();
      await download.saveAs(join(project, file));
      const shell = async (command) => ({ command, output: (await runShell(command, project, people.admin)).trimEnd() });
      const steps = [await shell('git init -q -b main'), await shell(`git add ${file}`), await shell(`git commit -m "${labels.commit}"`), await shell('git log --oneline')];
      const printed = steps.flatMap(({ command, output }) => [{ html: `${dim('$')} <span class="cmd">${plain(command)}</span>`, cmd: true }, ...(output ? output.split('\n').map((l) => ({ html: plain(l) })) : [])]);
      const starts = printed.flatMap((l, i) => (l.cmd ? [i] : []));
      const git = (name, reached, lit) => cards.draw(name, { width: 980, font: 24, title: names.project, note: ui.terminal, lines: printed.map((l, i) => ({ ...l, off: i >= reached, id: i === printed.length - 1 && 'done', mark: lit && i === printed.length - 1 ? 'good' : '' })) });
      for (const [i, start] of starts.entries()) await git(`git${i}`, starts[i + 1] ?? printed.length, i === starts.length - 1 && start >= 0);

      // Claude Code signs in through the browser, and a person agrees to what it may do.
      const mcp = `${base}/api/v1/mcp`;
      await claude.run(['mcp', 'remove', 'objectos'], project).catch(() => {});
      await claude.run(['mcp', 'add', '--transport', 'http', 'objectos', mcp], project);
      const login = claude.login('objectos', project);
      const url = await login.url;
      const asking = await screensFor('admin');
      asking.at('consent');
      await asking.page.goto(url);
      const drafts = await asking.must(asking.page.getByText(new RegExp(ui.asDrafts)), 'what Claude Code may do');
      await asking.page.waitForTimeout(1200);
      const allow = asking.page.getByRole('button', { name: new RegExp(ui.authorize) }).last();
      const [dx, dy, dw, dh] = await asking.box(drafts, 'the line about drafts');
      await asking.shoot([], { allow: await asking.box(allow, `"${ui.authorize}"`), drafts: [dx - 30, dy - 8, dw + 44, dh + 16] });
      await allow.click();
      await asking.page.waitForURL(/callback/, { timeout: WAIT_MS });
      await login.done;
      await asking.context.close();

      const { ask } = storyboard;
      const events = await claude.ask(ask, project);
      const calls = [];
      let answer = '';
      for (const e of events) {
        for (const b of (e.type === 'assistant' || e.type === 'user') && Array.isArray(e.message.content) ? e.message.content : []) {
          if (b.type === 'tool_use' && b.name.startsWith('mcp__objectos__')) calls.push({ id: b.id, tool: b.name.slice(15), input: b.input });
          if (b.type === 'tool_result') { const c = calls.find((x) => x.id === b.tool_use_id); if (c) c.result = Array.isArray(b.content) ? b.content.map((t) => t.text ?? '').join('') : String(b.content); }
        }
        if (e.type === 'result') answer = e.result;
      }
      const saved = calls.filter((c) => c.tool === 'save_metadata_draft').at(-1);
      const reply = saved && JSON.parse(saved.result);
      if (!reply?.verdict?.publishable) throw new Refusal(5, `Claude Code left no draft that can be published: ${saved?.result?.slice(0, 400) ?? answer}`);
      writeFileSync(join(dir, 'claude-code.json'), JSON.stringify({ ask, calls, answer }, null, 2));
      const brief = ({ type, name }) => [type && `type: "${type}"`, name && `name: "${name}"`].filter(Boolean).join(', ');
      const asked = [...ask.matchAll(text.id === 'zh' ? /.{1,34}/gu : /\S.{0,51}(?=\s|$)/g)].map(([l], i) => ({ html: `<span class="cmd">${i ? '  ' : '&gt; '}${plain(l)}</span>`, id: i ? undefined : 'ask', mark: 'lit' }));
      const steps2 = calls.filter((c) => ['get_metadata_item', 'save_metadata_draft'].includes(c.tool)).map((c) => ({ html: `<span class="yes">●</span> objectos - ${c.tool} (MCP)<br><span class="dim">    ${plain(brief(c.input))}</span>`, id: c === saved ? 'save' : undefined }));
      const { publishable, refusals } = reply.verdict;
      const verdict = [
        { html: dim('  ⎿ saved.state: ') + code(JSON.stringify(reply.saved.state)) },
        { html: dim('    verdict.publishable: ') + `<span class="yes">${publishable}</span>`, mark: 'good', id: 'verdict' },
        { html: dim('    verdict.refusals: ') + code(JSON.stringify(refusals)), mark: 'good' },
      ];
      const all = [...asked, { html: '' }, ...steps2, ...verdict];
      const term = (name, reached, lit = true) => cards.draw(name, { width: 1080, font: 23, title: 'claude', note: 'Claude Code', lines: all.map((l, i) => ({ ...l, off: i >= reached, mark: !lit && l.mark === 'good' ? '' : l.mark })) });
      await term('claude0', asked.length);
      await term('claude1', asked.length + 1 + steps2.length);
      await term('claude2', all.length);

      admin.at('pending');
      await admin.open(studio('overview?tab=pending'));
      const item = page.getByText(labels.request, { exact: true }).last();
      await admin.must(item, 'the change that waits');
      await item.click();
      await admin.must(page.getByText(labels.budget), 'the new field in the change');
      await page.waitForTimeout(600);
      const added = page.getByText(/^\+/).filter({ hasText: labels.budget }).first();
      const note = await admin.box(page.getByText(new RegExp(ui.draftNote)), 'the note about drafts');
      const [ax, ay, , ah] = await admin.box(added, `"${labels.budget}"`);
      const publish = admin.button(ui.publishAll);
      await admin.shoot([], { note, added: [ax - 8, ay - 28, 420, ah + 36], publish: await admin.box(publish, `"${ui.publishAll}"`) });
      admin.at('published');
      await publish.click();
      await admin.must(page.getByText(new RegExp(ui.nothingPending)), 'that everything is published');
      await page.waitForTimeout(500);
      await admin.shoot([], {});
      await admin.toastGone();

      const buyer = await screensFor('buyer');
      buyer.at('formNew');
      const request = (await buyer.records(REQUEST)).find((r) => r.name === storyboard.request.name);
      await buyer.open(app(`${REQUEST}/record/${request.id}`));
      await buyer.button(ui.edit).click();
      await buyer.must(buyer.dialog.getByText(labels.budget), `"${labels.budget}" in the form`);
      await buyer.page.waitForTimeout(800);
      const pick = buyer.dialog.getByText(labels.budget, { exact: true }).first().locator('xpath=following::*[@role="combobox"][1]');
      await pick.click();
      await buyer.page.waitForTimeout(500);
      const option = buyer.page.getByRole('option', { name: labels.budgetChoice });
      const label = await buyer.box(buyer.dialog.getByText(labels.budget), `"${labels.budget}"`);
      const opts = await Promise.all((await buyer.page.getByRole('option').all()).map((o) => buyer.box(o, 'an option')));
      await buyer.shoot([], { choice: await buyer.box(option, `"${labels.budgetChoice}"`), field: union([label, ...opts]) });
      buyer.at('boardEnd');
      await buyer.page.keyboard.press('Escape');
      await buyer.open(board);
      await buyer.must(buyer.exact(labels.pending), 'the board');
      await buyer.shoot([storyboard.request.name]);
      await buyer.context.close();

      admin.at('sourceAfter');
      await admin.open(studio(`metadata/object/${REQUEST}?tab=source`));
      await admin.must(editor, `the source of ${labels.request}`);
      await editor.click();
      for (let i = 0; i < 12 && !(await editor.getByText(labels.budget).count()); i++) { await page.keyboard.press('PageDown'); await page.waitForTimeout(250); }
      const line = editor.locator('.view-line').filter({ hasText: labels.budget }).first();
      const [lx, ly, , lh] = await admin.box(line, `"${labels.budget}" in the source`);
      await admin.shoot([], { line: [lx - 4, ly - lh * 2, 420, lh * 4] });
      await cards.close();
    },
  };

  for (const id of only ?? Object.keys(lessons)) {
    if (!lessons[id]) throw new Refusal(5, `the course has no walk for the lesson "${id}"`);
    log(`  lesson ${id}`);
    await lessons[id]();
  }
  await admin.context.close();
  return shots;
}
