// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Build the purchasing app of the course "从零搭一套采购管理" by hand in Studio, lesson by lesson, and photograph it.
//
// The lessons share one database and each goes on from the one before, so they always run in order.

import { Refusal } from './refusal.mjs';
import { openScreens, union, WAIT_MS } from './screens.mjs';

export async function captureCourse({ browser, base, storyboard, text, dir, log }) {
  const { packageId, namespace, persona, suppliers, request, requests, people, passwords, trial } = storyboard;
  const shots = {};
  const s = await openScreens({ browser, base, app: '/_console', persona: { email: persona.email, password: persona.password }, text, dir, log, shots });
  const { page } = s;
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
  const dialog = page.locator('[role=dialog]').last();
  const toastGone = async () => {
    // A notice stays while the pointer is on it, and some wait to be closed.
    await page.mouse.move(1, 899);
    for (const close of await page.locator('[data-sonner-toast] [data-close-button]').all()) await close.click({ force: true }).catch(() => {});
    await page.locator('[data-sonner-toast]').first().waitFor({ state: 'detached', timeout: WAIT_MS }).catch(() => {});
    await page.waitForTimeout(400);
  };
  const call = async (path, data) => {
    const res = await s.context.request.post(`${base}/api/v1/${path}`, { data, headers: { origin: base } });
    if (!res.ok()) throw new Refusal(4, `${path} answered ${res.status()}: ${(await res.text()).slice(0, 300)}`);
    return res.json();
  };
  const studio = (path) => `/studio/${packageId}/${path}`;
  const records = async (object) => (await (await s.context.request.get(`${base}/api/v1/data/${object}?top=100`)).json()).records;
  const signIn = async (email, password) => {
    // An open page of the person before would answer the lost session with its own redirect.
    await page.goto('about:blank');
    await s.context.clearCookies();
    await call('auth/sign-in/email', { email, password });
  };
  const asAdmin = () => signIn(persona.email, persona.password);
  const list = `/apps/${packageId}/${namespace}_caigou_shenqing`;

  /** "新建对象", its name typed in, up to the button that creates it. */
  const nameObject = async (label) => {
    await s.open(studio(`metadata/object?package=${packageId}`));
    await button('新建对象').click();
    await page.getByPlaceholder(/^显示名/).last().fill(label);
    await page.waitForTimeout(500);
  };
  const createObject = async (label) => {
    await button('创建', dialog).click();
    await s.must(page.getByRole('button', { name: '添加字段' }), `"添加字段" on ${label}`);
    await s.settle();
  };
  /** "添加字段", its name and type filled in, up to the button that creates it. */
  const nameField = async (label, type) => {
    await page.getByRole('button', { name: '添加字段' }).first().click();
    await page.getByPlaceholder('新字段').fill(label);
    if (type) {
      await page.getByRole('combobox').last().click();
      await page.keyboard.type(type);
      await page.waitForTimeout(500);
      await page.getByRole('option').filter({ hasText: type }).first().click();
    }
    await page.waitForTimeout(500);
  };
  const createField = async () => {
    await button('创建').click();
    await page.waitForTimeout(1200);
  };
  const popover = async () => {
    const [name, create] = [await s.box(page.getByPlaceholder('新字段'), 'the name of the field'), await s.box(button('创建'), '"创建"')];
    return { form: union([[name[0], name[1] - 60, name[2], name[3]], create]), create };
  };
  const linkTo = async (label) => {
    await page.getByPlaceholder('选择对象…').first().click();
    await page.keyboard.type(label);
    return s.must(page.getByRole('option').filter({ hasText: label }), `the object "${label}"`);
  };
  const save = async (label) => {
    await button('保存').click();
    const toast = await s.must(page.getByText(`已保存并生效：${label}`), `"已保存并生效：${label}"`);
    await page.waitForTimeout(700);
    return s.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message');
  };

  /** Pick `label` in the list a control opens. */
  const pick = async (control, label) => {
    await control.click();
    await page.waitForTimeout(300);
    await page.getByRole('option').filter({ hasText: label }).first().click();
    await page.waitForTimeout(400);
  };
  const drag = async (from, to, steps = 16) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 6, from[1] + 8, { steps: 4 });
    await page.mouse.move(...to, { steps });
    await page.waitForTimeout(500);
  };

  /** The menu of views, then "添加视图", its name and type filled in, up to the button that creates it. */
  const panel = page.locator('[data-radix-popper-content-wrapper]').last();
  const nameView = async (label, type) => {
    await page.locator('#console-main-content button[aria-haspopup]').filter({ hasText: /所有记录|看$|看\s*\d/ }).first().click();
    await panel.getByText('添加视图').click();
    await page.waitForTimeout(500);
    await panel.locator('input:not([type=checkbox])').first().fill(label);
    if (type) await pick(panel.getByRole('combobox').first(), type);
    await panel.getByText('共享', { exact: true }).click();
    await page.waitForTimeout(500);
  };
  const createView = async () => {
    await button('创建', panel).click();
    await page.waitForURL('**/view/**', { timeout: WAIT_MS });
    await s.settle();
    await page.mouse.move(1, 899);
    await page.waitForTimeout(600);
  };
  const cards = page.locator('#console-main-content');
  const cardOf = async (label) => {
    const [x, y] = await s.box(cards.getByText(label, { exact: true }).first(), `the card "${label}"`);
    return [x - 20, y - 14, 286, 150];
  };

  /** The form of a new request filled in, up to the list of suppliers to choose from. */
  const fillRequest = async ({ name, amount, date }) => {
    await dialog.locator('input[name=name]').fill(name);
    await dialog.locator('input[name=jine]').fill(amount);
    await dialog.locator('input[name=xuyao_riqi]').fill(date);
    await dialog.getByRole('combobox').first().click();
    await page.getByRole('option', { name: '草稿' }).click();
    await dialog.locator('button').filter({ hasText: /^\s*选择/ }).last().click();
    await page.waitForTimeout(500);
  };
  /** Sign in as someone and photograph the request they are about to send, then send it. */
  const sendRequest = async (who, asked, shot) => {
    s.at(shot);
    await signIn(who.email, passwords);
    await s.open(list);
    await button('新建采购申请').click();
    await fillRequest(asked);
    await page.getByRole('option').filter({ hasText: asked.supplier }).first().click();
    await page.waitForTimeout(500);
    const create = dialog.getByRole('button', { name: /^创建/ }).first();
    await s.shoot([], { create: await s.box(create, '"创建"'), who: await s.box(s.exact(who.name, page.locator('body')).last(), who.name) });
    const [saved] = await Promise.all([
      page.waitForResponse((r) => r.request().method() === 'POST' && r.url().includes(`${namespace}_caigou_shenqing`), { timeout: WAIT_MS }),
      create.click(),
    ]);
    if (!saved.ok()) throw new Refusal(4, `the request of ${who.name} answered ${saved.status()}`);
    await toastGone();
    await s.settle();
  };
  const switchBox = async () => {
    const [x, y, , h] = await s.box(page.getByRole('switch').first(), 'the switch');
    return [x - 8, y - 8, 104, h + 16];
  };
  /** The switch that turns a flow on, and the notice that it runs from now on. */
  const enable = async () => {
    await page.getByRole('switch').first().click();
    const toast = await s.must(page.getByText('已启用，立即生效'), '"已启用，立即生效"');
    await page.waitForTimeout(700);
    return s.box(toast.locator('xpath=ancestor-or-self::*[@data-sonner-toast][1]').or(toast), 'the message');
  };
  const inbox = async () => {
    await page.getByRole('button', { name: /通知/ }).first().click();
    await page.waitForTimeout(1200);
  };

  /** "新建流程", named and pointed at the requests, up to the button that creates it. */
  const nameFlow = async (label) => {
    await s.open(studio(`metadata/flow?package=${packageId}`));
    await button('新建流程').click();
    await dialog.locator('input').first().fill(label);
    await dialog.locator('input:not([type=radio])').last().click();
    await page.keyboard.type('采购申请');
    await page.waitForTimeout(600);
    await page.getByRole('option').filter({ hasText: '采购申请' }).first().click();
    await page.waitForTimeout(400);
  };
  const createFlow = async () => {
    await button('创建', dialog).click();
    await s.must(page.getByRole('button', { name: '在此处插入节点' }), 'the flow on its canvas');
    await toastGone();
  };
  const fit = async () => {
    await button('适应视图').click();
    await page.waitForTimeout(700);
  };
  const plus = page.getByRole('button', { name: '在此处插入节点' });
  /** The plus on the line that carries `label`, or on line `label` counted from the top. */
  const plusAt = async (label) => {
    if (typeof label === 'number') return label;
    const marks = await page.getByText(label, { exact: true }).all();
    const [x, y, w, h] = await s.box(marks[0], `the line "${label}"`);
    const far = await plus.evaluateAll((all, [px, py]) => all.map((el) => el.getBoundingClientRect()).map((r) => Math.hypot(r.x - px, r.y + r.height / 2 - py)), [x + w, y + h / 2]);
    return far.indexOf(Math.min(...far));
  };
  /** Open the menu on a line and point at `type`. */
  const nodeMenu = async (line, type) => {
    await plus.nth(await plusAt(line)).click({ force: true });
    await page.waitForTimeout(400);
    await page.keyboard.type(type);
    await page.waitForTimeout(400);
    return page.getByRole('option').filter({ hasText: type }).first();
  };
  const insert = async (line, type, label) => {
    await (await nodeMenu(line, type)).click();
    await page.waitForTimeout(900);
    if (!label) return;
    const [x, y] = await s.box(page.getByText('显示名', { exact: true }).last(), 'the name of the step');
    await page.mouse.click(x + 60, y + 28);
    await page.keyboard.press('Control+A');
    await page.keyboard.type(label);
    await page.waitForTimeout(400);
  };
  const setStatus = async (line, label, value) => {
    await insert(line, '更新记录', label);
    await page.getByText('更新触发记录').click();
    await page.waitForTimeout(400);
    await page.getByText('添加条目').last().click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: '键', exact: true }).or(page.getByRole('combobox', { name: '键', exact: true })).last().click();
    await page.waitForTimeout(300);
    await page.getByRole('option').filter({ hasText: '状态' }).first().click();
    await page.getByPlaceholder('值', { exact: true }).last().fill(value);
    await page.waitForTimeout(400);
  };
  /** The card of a step on the canvas. */
  const step = async (label) => {
    const [x, y] = await s.box(page.getByText(label, { exact: true }).first(), `the step "${label}"`);
    const zoom = Number((await page.getByText(/^\d+%$/).first().innerText()).replace('%', '')) / 100;
    return [x - 50 * zoom, y - 14 * zoom, 238 * zoom, 64 * zoom];
  };
  const side = [1244, 112, 354, 740];

  await call('auth/update-user', { name: persona.name });

  const lessons = {
    async 'build-tables'() {
      s.at('packages');
      await s.open('/apps/com.objectstack.setup/component/developer/packages?face=admin');
      await s.shoot([], { add: await s.box(button('新建软件包'), '"新建软件包"') });
      s.at('packageNamed');
      await button('新建软件包').click();
      await page.locator('#mdf-name').fill('采购管理');
      await page.waitForTimeout(500);
      await s.shoot([], { name: await s.box(page.locator('#mdf-name'), 'the name'), create: await s.box(button('创建软件包'), '"创建软件包"') });
      s.at('packageMade');
      await button('创建软件包').click();
      await page.waitForURL(`**/studio/${packageId}/**`, { timeout: WAIT_MS }).catch(() => { throw s.missing(`the package ${packageId}`); });
      await s.settle();
      await toastGone();
      const info = s.exact('打开应用', page.locator('body'));
      const [x, y, , h] = await s.box(info, '"打开应用"');
      await s.shoot([], { app: [x - 20, y - 12, 720, h + 24] });

      s.at('supplierNamed');
      await nameObject('供应商');
      await s.shoot([], { name: await s.box(page.getByPlaceholder(/^显示名/).last(), 'the name'), create: await s.box(button('创建', dialog), '"创建"') });
      s.at('supplierCity');
      await createObject('供应商');
      await nameField('城市');
      await s.shoot([], await popover());
      s.at('supplierRating');
      await createField();
      await nameField('评级', '评分');
      await s.shoot([], await popover());
      s.at('supplierSaved');
      await createField();
      await s.shoot([], { toast: await save('供应商') });

      s.at('requestNamed');
      await nameObject('采购申请');
      await s.shoot([], { create: await s.box(button('创建', dialog), '"创建"') });
      s.at('requestAmount');
      await createObject('采购申请');
      await nameField('金额', '货币');
      await s.shoot([], await popover());
      await createField();
      await nameField('需要日期', '日期');
      await createField();
      s.at('requestStatus');
      await nameField('状态', '下拉选择');
      await s.shoot([], await popover());
      s.at('requestOptions');
      await createField();
      for (const [i, label] of ['草稿', '审批中', '已批准'].entries()) {
        if (i) await button('添加选项').click();
        await page.getByPlaceholder('显示名').nth(i).fill(label);
        await page.waitForTimeout(200);
      }
      await button('添加选项').evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(400);
      const option = (i) => s.box(page.getByPlaceholder('显示名').nth(i), `option ${i + 1}`);
      const [first, last] = [await option(0), await option(2)];
      await s.shoot([], { options: [first[0] - 8, first[1] - 8, 312, last[1] + last[3] - first[1] + 40] });
      s.at('requestLookup');
      await nameField('供应商', '查找关系');
      await s.shoot([], await popover());
      s.at('requestTarget');
      await createField();
      const target = await linkTo('供应商');
      const field = await s.box(page.getByPlaceholder('选择对象…').first(), 'the linked object');
      const choice = await s.box(target, 'the object "供应商"');
      await s.shoot([], { choice, list: union([field, choice]) });
      s.at('requestSaved');
      await target.click();
      await page.waitForTimeout(400);
      await s.shoot([], { toast: await save('采购申请') });

      s.at('lineNamed');
      await nameObject('采购明细');
      await s.shoot([], { create: await s.box(button('创建', dialog), '"创建"') });
      await createObject('采购明细');
      s.at('lineQuantity');
      await nameField('数量', '数字');
      await s.shoot([], await popover());
      await createField();
      await nameField('单价', '货币');
      await createField();
      s.at('lineParent');
      await nameField('采购申请', '主从关系');
      await s.shoot([], await popover());
      await createField();
      await (await linkTo('采购申请')).click();
      await page.waitForTimeout(400);
      s.at('lineSaved');
      await s.shoot([], { toast: await save('采购明细') });

      // The list to choose from. Lesson 1 films what choosing looks like, not typing four suppliers.
      for (const [name, chengshi, ping_ji] of suppliers) await call(`data/${namespace}_gongying_shang`, { name, chengshi, ping_ji });
      s.at('requestForm');
      await s.open(`/apps/${packageId}/${namespace}_caigou_shenqing`);
      const nav = await s.box(page.getByRole('link', { name: '采购明细' }), 'the menu');
      await button('新建采购申请').click();
      await fillRequest(request);
      const supplier = await s.must(page.getByRole('option').filter({ hasText: request.supplier }), `the supplier "${request.supplier}"`);
      await page.waitForTimeout(500);
      const boxes = await Promise.all((await page.getByRole('option').all()).map((o) => s.box(o, 'a supplier')));
      await s.shoot([], { list: union(boxes), choice: await s.box(supplier, request.supplier), nav: [nav[0], nav[1] - 64, nav[2], nav[3] + 64] });
      s.at('requestFilled');
      await supplier.click();
      await page.waitForTimeout(500);
      const create = dialog.getByRole('button', { name: /^创建/ }).first();
      await s.shoot([], { create: await s.box(create, '"创建"') });
      s.at('requestMade');
      await create.click();
      await toastGone();
      await s.settle();
      const row = page.getByRole('row').filter({ hasText: request.name });
      const [rx, ry, , rh] = await s.box(row, `the request "${request.name}"`);
      await s.shoot([], { row: [rx, ry, 860, rh] });
    },
    async 'build-views'() {
      if ((await records(`${namespace}_caigou_shenqing`)).length > 1) throw new Refusal(5, 'lesson 2 starts from the one request of lesson 1');
      const supplier = Object.fromEntries((await records(`${namespace}_gongying_shang`)).map((r) => [r.name, r.id]));
      for (const [name, jine, xuyao_riqi, zhuangtai, from] of requests) await call(`data/${namespace}_caigou_shenqing`, { name, jine, xuyao_riqi, zhuangtai, gongying_shang: supplier[from] });
      s.at('list');
      await s.open(list);
      await s.shoot([request.name], { rows: [256, 124, 1344, 362] });
      s.at('listColumns');
      await button('视图设置').click();
      await page.waitForTimeout(600);
      await s.shoot([], { panel: await s.box(panel, 'the settings of the view') });
      await page.keyboard.press('Escape');
      s.at('listSort');
      await button('排序').click();
      await panel.getByText('降序', { exact: true }).click();
      await page.waitForTimeout(400);
      const amount = panel.getByText('金额', { exact: true });
      await s.shoot([], { amount: await s.box(amount, '"金额"'), panel: await s.box(panel, 'the order of the list') });
      s.at('listSorted');
      await amount.click();
      await page.keyboard.press('Escape');
      await s.settle();
      await page.mouse.move(1, 899);
      const [ax, ay] = await s.box(cards.getByText('金额', { exact: true }).last(), 'the column "金额"');
      await s.shoot([], { amounts: [ax - 120, ay - 12, 176, 360] });
      await nameView('按金额看');
      await createView();

      s.at('boardNew');
      await nameView('按状态看', '看板');
      await s.shoot([], { panel: await s.box(panel, 'the new view'), type: await s.box(panel.getByRole('combobox').first(), 'its type'), create: await s.box(button('创建', panel), '"创建"') });
      s.at('board');
      await createView();
      const moved = await cardOf(storyboard.moved);
      await s.shoot([], { card: moved, columns: [272, 168, 1000, 560] });
      s.at('boardDrag');
      const over = await s.box(cards.getByText('审批中', { exact: true }).first(), 'the column "审批中"');
      await drag([moved[0] + 120, moved[1] + 60], [over[0] + 110, moved[1] + 40]);
      await s.shoot([], { card: [over[0] - 8, moved[1] - 28, 286, 150] }, { dragging: true });
      s.at('boardDropped');
      await page.mouse.up();
      await page.waitForTimeout(1500);
      await page.mouse.move(1, 899);
      await s.shoot([], { card: await cardOf(storyboard.moved) });

      s.at('calendarNew');
      await nameView('按日期看', '日历');
      await s.shoot([], { panel: await s.box(panel, 'the new view'), create: await s.box(button('创建', panel), '"创建"') });
      s.at('calendar');
      await createView();
      const month = (await page.getByRole('button', { name: /^当前日期/ }).innerText().catch(() => '')).trim();
      for (let i = 0; i < 12 && !(await cards.getByText(storyboard.month, { exact: true }).count()); i++) {
        await button('下一时段').click();
        await page.waitForTimeout(700);
      }
      await s.must(cards.getByText(storyboard.month, { exact: true }), `${storyboard.month}, coming from ${month}`);
      await page.mouse.move(1, 899);
      await s.shoot([], { due: await s.box(cards.getByText(request.name, { exact: true }).first(), `"${request.name}"`) });

      s.at('layoutDrag');
      await s.open(studio(`metadata/object/${namespace}_caigou_shenqing?package=${packageId}`));
      await page.getByText('字段布局', { exact: true }).first().click();
      await page.waitForTimeout(1200);
      const field = async (label) => s.box(page.getByText(label, { exact: true }).last(), `the field "${label}"`);
      const [from, to] = [await field('供应商'), await field('金额')];
      await drag([from[0] + 150, from[1] + 8], [to[0] + 150, to[1] + 4]);
      await s.shoot([], { field: [364, to[1] - 14, 1182, 40] }, { dragging: true });
      s.at('layoutSaved');
      await page.mouse.up();
      await page.waitForTimeout(800);
      const toast = await save('采购申请');
      await s.shoot([], { toast });

      s.at('views');
      await s.open(`${list}/view/${namespace}_caigou_shenqing.${storyboard.views.board}`);
      await page.locator('#console-main-content button[aria-haspopup]').filter({ hasText: '按状态看' }).first().click();
      await page.waitForTimeout(600);
      const item = (label) => s.box(panel.getByText(label, { exact: true }).last(), `the view "${label}"`);
      const [ix, iy, , ih] = union([await item('按金额看'), await item('按日期看')]);
      await s.shoot([], { menu: [ix - 34, iy - 10, 276, ih + 20] });
      await page.keyboard.press('Escape');
    },
    async 'build-flow'() {
      // The people of the course. Their accounts and what they may do are lesson 5; here they only have to exist.
      const users = {};
      for (const { key, name, email } of people) users[key] = (await call('auth/admin/create-user', { name, email, password: passwords, mustChangePassword: false })).data.user.id;
      const admin = (await records('sys_user')).find((u) => u.email === persona.email).id;
      const [organization] = await records('sys_organization');
      for (const key of ['lin', 'zhou']) await call('auth/admin/set-user-manager', { userId: users[key], managerId: admin });
      const put = async (type, item) => {
        const res = await s.context.request.put(`${base}/api/v1/meta/${type}/${item.name}?package=${packageId}`, { data: item, headers: { origin: base } });
        if (!res.ok()) throw new Refusal(4, `${type} ${item.name} answered ${res.status()}: ${(await res.text()).slice(0, 300)}`);
      };
      const own = { allowRead: true, allowCreate: true, allowEdit: true };
      const see = { allowRead: true, viewAllRecords: true };
      const objects = (rights) => Object.fromEntries(Object.entries(rights).map(([name, right]) => [`${namespace}_${name}`, right]));
      await put('position', { name: 'caiwu', label: '财务' });
      await put('permission', { name: 'caigou_yuangong', label: '采购管理成员', objects: objects({ gongying_shang: see, caigou_shenqing: own, caigou_mingxi: own }) });
      await put('permission', { name: 'caigou_caiwu', label: '采购管理财务', objects: objects({ gongying_shang: see, caigou_shenqing: see, caigou_mingxi: see }) });
      const org = { organization_id: organization.id };
      for (const id of Object.values(users)) await call('data/sys_user_permission_set', { user_id: id, permission_set: 'caigou_yuangong', ...org });
      await call('data/sys_user_permission_set', { user_id: users.wu, permission_set: 'caigou_caiwu', ...org });
      await call('data/sys_user_position', { user_id: users.wu, position: 'caiwu', ...org });

      s.at('flowNamed');
      await nameFlow('新申请提醒');
      const radio = await s.box(dialog.getByText('新建记录时', { exact: true }), '"新建记录时"');
      await s.shoot([], { name: await s.box(dialog.locator('input').first(), 'the name'), when: [radio[0] - 26, radio[1] - 10, 499, 98], create: await s.box(button('创建', dialog), '"创建"') });
      s.at('flowMade');
      await createFlow();
      await s.shoot([], { plus: await s.box(plus.first(), 'the plus between the steps'), off: await switchBox() });
      s.at('noticeMenu');
      const notice = await nodeMenu(0, '通知');
      await s.shoot([], { notice: await s.box(notice, 'the step "通知"') });
      await notice.click();
      await page.waitForTimeout(900);
      s.at('noticeFilled');
      await page.getByText('添加收件人').click();
      await page.waitForTimeout(400);
      await pick(page.getByRole('button', { name: '收件人类型' }).or(page.getByRole('combobox', { name: '收件人类型' })).first(), '用户');
      await page.getByText('选择用户').click();
      await page.waitForTimeout(700);
      await page.getByText(persona.name, { exact: true }).last().click();
      await page.waitForTimeout(500);
      const write = async (i, value) => {
        const [x, y, , h] = await s.box(page.getByRole('button', { name: '插入引用' }).nth(i), 'the text of the notice');
        await page.mouse.click(x - 150, y + h / 2);
        await page.keyboard.type(value);
      };
      await write(0, '新的采购申请：{{ record.name }}');
      await write(1, '金额 {{ record.jine }}，请尽快处理。');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(600);
      const sendTo = await s.box(page.getByText('收件人', { exact: true }).first().or(page.getByText(/^收件人/).first()), '"收件人"');
      await s.shoot([], { who: [1250, sendTo[1] - 10, 342, 73], words: [1250, sendTo[1] + 134, 342, 153], save: await s.box(button('保存'), '"保存"') });
      s.at('flowSaved');
      await s.shoot([], { toast: await save('新申请提醒'), off: await switchBox() });
      s.at('flowOn');
      await toastGone();
      await s.shoot([], { toast: await enable() });

      await sendRequest(people.find((p) => p.key === 'zhou'), storyboard.asked, 'asked');
      s.at('noticed');
      await asAdmin();
      await s.open(list);
      await inbox();
      const told = await s.box(page.getByText(`新的采购申请：${storyboard.asked.name}`).first(), 'the notice');
      await s.shoot([], { notice: [258, told[1] - 34, 396, 84] });
      s.at('runs');
      await s.open(studio(`metadata/flow/xin_shenqing_tixing?package=${packageId}`));
      await page.getByText('运行', { exact: true }).first().click();
      await page.getByText('已完成', { exact: true }).first().click();
      await page.waitForTimeout(1200);
      const run = await s.box(page.getByText('已完成', { exact: true }).first(), 'the run');
      await s.shoot([], { run: [run[0] - 40, run[1] - 12, 724, 110] });
    },
    async 'build-approval'() {
      const branch = '金额超过一万？';
      await nameFlow('采购审批');
      await createFlow();
      await setStatus(0, '改为审批中', 'shenpi_zhong');
      await fit();
      s.at('approvalMenu');
      const approval = await nodeMenu(1, '审批');
      await s.shoot([], { approval: await s.box(approval, 'the step "审批"') });
      await page.keyboard.press('Escape');
      await insert(1, '审批', '上级审批');
      const rowAt = async (label, height) => {
        const heading = page.getByText(new RegExp(`^${label}`)).last();
        await heading.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await page.waitForTimeout(300);
        const [, y] = await s.box(heading, `"${label}"`);
        return [1250, y - 12, 342, height];
      };
      await fit();
      s.at('manager');
      await s.shoot([], { who: await rowAt('审批人\\s*\\*?$', 170), step: await step('上级审批') });
      await page.getByText('排除提交人', { exact: true }).click();
      await page.waitForTimeout(400);
      s.at('notOwn');
      await s.shoot([], { own: await rowAt('排除提交人', 70) });
      await fit();
      await setStatus('通过', '改为已批准', 'yi_pizhun');
      await fit();
      await setStatus('驳回', '退回草稿', 'caogao');
      await fit();
      await insert('通过', '条件分支', branch);
      await fit();

      const [bx, by, bw, bh] = await step(branch);
      const below = await plus.evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => [r.x + r.width / 2, r.y]));
      await insert(below.findIndex(([x, y]) => x > bx && x < bx + bw && y > by + bh - 6 && y < by + bh + 90), '审批', '财务审批');
      await pick(page.locator('button,[role=combobox]').filter({ hasText: /^上级$/ }).last(), '岗位');
      const [, vy] = await s.box(page.getByText('值', { exact: true }).last(), 'the position to choose');
      await page.mouse.click(1420, vy + 8);
      await page.waitForTimeout(700);
      await page.getByRole('option').filter({ hasText: '财务' }).first().click();
      await page.getByText('排除提交人', { exact: true }).click();
      await page.waitForTimeout(400);
      await fit();
      s.at('finance');
      await s.shoot([], { who: await rowAt('审批人\\s*\\*?$', 170), step: await step('财务审批') });

      const openBranch = async (line) => {
        await page.getByText(branch, { exact: true }).first().click();
        await page.waitForTimeout(500);
        await page.getByText('编辑连线').nth(line).click();
        await page.waitForTimeout(500);
      };
      await openBranch(0);
      await page.getByPlaceholder('例如 approve / reject').fill('超过一万');
      await page.getByText('+ 添加条件…').click();
      await page.waitForTimeout(300);
      await page.getByText('添加筛选').click();
      await page.waitForTimeout(400);
      await pick(page.getByText('名称', { exact: true }).last(), '金额');
      await page.getByText('等于', { exact: true }).last().click();
      await page.waitForTimeout(300);
      await page.getByRole('option', { name: /^大于$/ }).first().click();
      await page.getByPlaceholder('值', { exact: true }).last().fill('10000');
      await page.waitForTimeout(500);
      s.at('branch');
      await s.shoot([], { step: await step(branch), condition: await s.box(panel, 'the condition') });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(400);

      // The way for everything else: drawn from the small circle under the branch to the step that approves.
      const [fx, fy, fw, fh] = await step(branch);
      const zoom = fw / 238;
      const from = [fx + 154 * zoom, fy + fh + 2];
      const [tx, ty] = await s.box(page.getByText('改为已批准', { exact: true }).first(), 'the step "改为已批准"');
      await drag(from, [tx + 20, ty + 8]);
      await page.mouse.up();
      await page.waitForTimeout(700);
      await page.getByText('默认分支（else）').click();
      await page.waitForTimeout(400);
      await fit();

      // A refusal by finance goes back to the draft too, and the spare end goes.
      await page.getByText('驳回', { exact: true }).last().click();
      await page.waitForTimeout(600);
      await pick(page.locator('button,[role=combobox]').filter({ hasText: /^已驳回/ }).last(), '退回草稿');
      await fit();
      await page.getByText('已驳回', { exact: true }).last().click();
      await page.waitForTimeout(500);
      await page.keyboard.press('Delete');
      await page.waitForTimeout(700);
      await fit();
      s.at('whole');
      await s.shoot([], { approved: await step('改为已批准'), back: await step('退回草稿'), branch: await step(branch) });
      s.at('approvalSaved');
      await s.shoot([], { toast: await save('采购审批') });

      // Approvers may only read the requests, so the flow changes the status in its own name (page "源码").
      const flow = `${base}/api/v1/meta/flow/caigou_shenpi`;
      const saved = await (await s.context.request.get(flow)).json();
      const item = Object.fromEntries(Object.entries(saved.item ?? saved).filter(([key]) => !key.startsWith('_')));
      const res = await s.context.request.put(`${flow}?package=${packageId}`, { data: { ...item, runAs: 'system' }, headers: { origin: base } });
      if (!res.ok()) throw new Refusal(4, `the flow answered ${res.status()}: ${(await res.text()).slice(0, 300)}`);
      await s.open(studio(`metadata/flow/caigou_shenpi?package=${packageId}`));
      await enable();

      const lin = people.find((p) => p.key === 'lin');
      await sendRequest(lin, storyboard.trial, 'trialAsked');
      // The request on the page of approvals, with the two buttons that decide it.
      const approvals = async (shot, who, password, height) => {
        s.at(shot);
        await signIn(who.email, password);
        await s.open(list);
        await inbox();
        await page.locator('#console-main-content, main').getByText('新的审批请求', { exact: true }).first().click();
        await page.waitForTimeout(1500);
        const [approve, reject] = [await s.box(button('通过'), '"通过"'), await s.box(button('驳回'), '"驳回"')];
        const waiting = await s.box(page.getByText('审批进度', { exact: true }), '"审批进度"');
        await s.shoot([], { decide: union([approve, reject]), approve, waiting: [1256, waiting[1] - 12, 320, height] });
      };
      const approve = async () => {
        await button('通过').click();
        await dialog.getByRole('button', { name: '确认' }).click();
        await dialog.waitFor({ state: 'detached', timeout: WAIT_MS });
        await toastGone();
        await page.waitForTimeout(800);
      };
      await approvals('managerInbox', persona, persona.password, 112);
      await approve();
      await approvals('financeInbox', people.find((p) => p.key === 'wu'), passwords, 184);
      await approve();
      // The one who asked looks at the result in a window of their own.
      const theirs = await openScreens({ browser, base, app: '/_console', persona: { email: lin.email, password: passwords }, text, dir, log, shots });
      theirs.at('trialApproved');
      await theirs.open(list);
      const row = theirs.page.getByRole('row').filter({ hasText: storyboard.trial.name });
      const [rx, ry, , rh] = await theirs.box(row, `the request "${storyboard.trial.name}"`);
      if (!(await row.innerText()).includes('已批准')) throw new Refusal(4, 'the request is not approved after both steps');
      await theirs.shoot([], { row: [rx, ry, 1090, rh] });
      await theirs.context.close();
    },
  };

  for (const { id } of Object.entries(storyboard.films).map(([id]) => ({ id }))) {
    if (!lessons[id]) throw new Refusal(5, `the course has no walk for the lesson "${id}"`);
    log(`  lesson ${id}`);
    await lessons[id]();
  }
  await s.context.close();
  return shots;
}
