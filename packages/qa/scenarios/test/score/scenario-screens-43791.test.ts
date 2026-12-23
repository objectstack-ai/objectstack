// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #43791: the screens a person uses, read from the build. Each check both ways,
 * and the present `order_to_cash` build, which the card says must fail them and
 * name the JSON parameter and the English labels.
 */

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ACTION_LOCATIONS } from '@objectstack/spec/ui';
import { describe, expect, it } from 'vitest';

import { loadScenarios, readCapabilityAreas } from '../../src/loader.js';
import { namespacedScenario } from '../../src/runner/namespace.js';
import {
  CHINESE_NOT_ASKED,
  failedChecks,
  gradeChineseTexts,
  gradeMenuTargets,
  gradePersonActions,
  isChineseText,
  RAW_JSON_PARAM_TYPES,
  scoreCardArtifact,
  scoreScreens,
  screenFailures,
} from '../../src/score/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCENARIOS_DIR = resolve(HERE, '../../../../../docs/qa/scenarios');
const orderToCash = () => JSON.parse(readFileSync(resolve(SCENARIOS_DIR, 'builds/order_to_cash.json'), 'utf8')) as Record<string, unknown>;

const failures = (checks: Parameters<typeof failedChecks>[0]) => failedChecks(checks).map((c) => c.detail);

describe('the present order_to_cash build', () => {
  const score = scoreScreens(orderToCash(), { chinese: true });

  it('fails the action check, naming the action, where it is offered and its JSON parameter', () => {
    expect(failures(score.actions)).toEqual([
      'action `demoorder_create_sales_order` ("New Order With Lines") is offered to a person at `list` and asks for raw JSON in its parameter `lines` (type `json`)',
    ]);
  });

  it('opens something that exists from every menu entry', () => {
    expect(score.menu).toHaveLength(10);
    expect(score.menu.every((c) => c.pass)).toBe(true);
  });

  it('fails the language check, naming each English label by its address', () => {
    const failed = failures(score.chinese);
    expect(failed).toContain('`objects.demoorder_sales_order.label` reads "Sales Order"');
    expect(failed).toContain('`objects.demoorder_sales_order.fields.order_date.label` reads "Order Date"');
    expect(failed).toContain('`objects.demoorder_account.fields.payment_terms.options.net_30` reads "Net 30"');
    expect(failed.length).toBeGreaterThan(200);
    expect(score.chinese.find((c) => c.check.endsWith('demoorder_product.fields.sku.label'))?.pass).toBe(true);
  });

  it('says both in two findings, a long list cut and counted', () => {
    const [actions, chinese, ...rest] = screenFailures(score);
    expect(rest).toEqual([]);
    expect(actions).toMatch(/raw JSON \(1\): .*`demoorder_create_sales_order`.*`lines`/);
    expect(chinese).toMatch(/^texts that are not Chinese \(\d+\): `objects\.demoorder_account\.label` reads "Account"; .*; and \d+ more$/);
  });

  it('is not judged on its language by a run that did not ask for Chinese', () => {
    expect(scoreScreens(orderToCash(), { chinese: false }).chinese).toEqual([{ check: 'screen-chinese', pass: false, notMeasured: CHINESE_NOT_ASKED }]);
  });

  it('keeps its Build figure: no screen check is among the Build checks', () => {
    const { cards } = loadScenarios(SCENARIOS_DIR, { areas: readCapabilityAreas(resolve(SCENARIOS_DIR, '../platform-checklist/areas')), library: 'open' });
    const s = scoreCardArtifact(namespacedScenario(cards.find((c) => c.card.id === 'order_to_cash')!), orderToCash());
    expect(s.passed).toBe(s.total);
    expect(JSON.stringify(s)).not.toContain('screen-');
  });
});

describe('gradePersonActions', () => {
  const build = (action: Record<string, unknown>, more: Record<string, unknown> = {}) => ({
    objects: [{ name: 'a_order', fields: { payload: { type: 'json' }, note: { type: 'text' } }, actions: [{ name: 'make', label: 'Make', ...action }] }],
    ...more,
  });
  const lines = { name: 'lines', type: 'json' };

  it.each([...ACTION_LOCATIONS])('a JSON parameter at `%s`, a location a person meets, fails', (location) => {
    expect(failures(gradePersonActions(build({ locations: [location], params: [lines] })))).toEqual([expect.stringContaining(`at \`${location}\` and asks for raw JSON in its parameter \`lines\``)]);
  });

  it.each([...RAW_JSON_PARAM_TYPES])('a `%s` parameter is typed as raw JSON, required or not', (type) => {
    expect(failures(gradePersonActions(build({ locations: ['list'], params: [{ name: 'p', type }] })))).toHaveLength(1);
  });

  it('a parameter a person can fill in passes', () => {
    expect(gradePersonActions(build({ locations: ['list'], params: [{ name: 'note', type: 'text' }] }))).toEqual([{ check: 'screen-action:make', pass: true }]);
  });

  it('a parameter backed by a field takes the field’s type', () => {
    expect(failures(gradePersonActions(build({ locations: ['record'], params: [{ field: 'payload' }] })))).toEqual([expect.stringContaining('`payload` (type `json`)')]);
    expect(failures(gradePersonActions(build({ locations: ['record'], params: [{ field: 'note' }] })))).toEqual([]);
  });

  it('an action only an agent can reach keeps its JSON parameter', () => {
    expect(gradePersonActions(build({ locations: [], params: [lines] }))).toEqual([]);
    expect(gradePersonActions(build({ params: [lines] }))).toEqual([]);
  });

  it('an action with no location is offered all the same when a menu, a page or a view names it', () => {
    const json = { locations: [], params: [lines] };
    const page = { pages: [{ name: 'home', regions: [{ components: [{ type: 'record:quick_actions', properties: { actionNames: ['make'] } }] }] }] };
    const menu = { apps: [{ name: 'app', navigation: [{ id: 'n', type: 'action', actionDef: { actionName: 'make' } }] }] };
    expect(failures(gradePersonActions(build(json, page)))).toEqual([expect.stringContaining('on the page `home`')]);
    expect(failures(gradePersonActions(build(json, menu)))).toEqual([expect.stringContaining('on the app `app`')]);
  });

  it('an action written in place on a page is judged too', () => {
    const page = { pages: [{ name: 'home', regions: [{ components: [{ properties: { actions: [{ name: 'inline_make', params: [lines] }] } }] }] }] };
    expect(failures(gradePersonActions({ objects: [], ...page }))).toEqual([expect.stringContaining('`inline_make`')]);
  });
});

describe('gradeMenuTargets', () => {
  const build = (...navigation: unknown[]) => ({
    objects: [{ name: 'a_order', fields: {}, actions: [{ name: 'make' }] }],
    views: [{ name: 'a_order', list: { type: 'grid', name: 'all', data: { provider: 'object', object: 'a_order' }, columns: ['name'] } }],
    dashboards: [{ name: 'sales' }],
    pages: [{ name: 'home' }],
    reports: [{ name: 'aging' }],
    docs: [{ name: 'a_guide' }],
    books: [{ name: 'a_book' }],
    apps: [{ name: 'app', navigation }],
  });
  const kinds = [
    ['object', 'objectName', 'a_order'],
    ['dashboard', 'dashboardName', 'sales'],
    ['page', 'pageName', 'home'],
    ['report', 'reportName', 'aging'],
    ['doc', 'doc', 'a_guide'],
  ] as const;

  it.each(kinds)('a %s entry passes on a target the build declares, and fails by name on one it does not', (type, key, target) => {
    expect(gradeMenuTargets(build({ id: 'e', type, [key]: target }))).toEqual([{ check: 'screen-menu:app.e', pass: true }]);
    expect(failures(gradeMenuTargets(build({ id: 'e', type, [key]: 'gone' })))).toEqual([`menu entry \`e\` of app \`app\` opens ${type} \`gone\`, which the build does not declare`]);
  });

  it('reads an entry inside a group, a named view and an action', () => {
    const group = (item: unknown) => ({ id: 'g', type: 'group', label: 'G', children: [item] });
    expect(failures(gradeMenuTargets(build(group({ id: 'e', type: 'page', pageName: 'gone' }))))).toHaveLength(1);
    expect(failures(gradeMenuTargets(build({ id: 'e', type: 'object', objectName: 'a_order', viewName: 'gone' })))).toEqual([expect.stringContaining('list view `gone` of `a_order`')]);
    expect(failures(gradeMenuTargets(build({ id: 'e', type: 'action', actionDef: { actionName: 'gone' } })))).toEqual([expect.stringContaining('action `gone`')]);
    expect(gradeMenuTargets(build({ id: 'e', type: 'action', actionDef: { actionName: 'make' } }))[0]?.pass).toBe(true);
  });

  it('does not measure the platform’s own object, and raises no check on a link', () => {
    expect(gradeMenuTargets(build({ id: 'e', type: 'object', objectName: 'sys_user' }))).toEqual([{ check: 'screen-menu:app.e', pass: false, notMeasured: expect.stringContaining('`sys_user`') }]);
    expect(gradeMenuTargets(build({ id: 'e', type: 'url', url: 'https://example.com' }))).toEqual([]);
  });
});

describe('isChineseText', () => {
  it.each(['订单日期', '客户编号 (SKU)', 'SKU', 'ID', 'USD', '%', '金额 (USD)', 'Stripe 付款', '重量 kg', '{{record.name}}', '订单 {name} 已创建', '填写 `order_date`', 'https://example.com/a', '1–30 天', ''])('%j is Chinese', (text) => {
    expect(isChineseText(text)).toBe(true);
  });
  it.each(['Order Date', 'No', 'Net 30', 'PO Number', '新建 Sales Order', '新建Sales Order', 'Total (USD)', 'Order {name} created'])('%j is not', (text) => {
    expect(isChineseText(text)).toBe(false);
  });
});

describe('gradeChineseTexts', () => {
  const build = (more: Record<string, unknown> = {}) => ({
    objects: [{ name: 'a_order', label: 'Order', fields: { status: { type: 'select', label: '状态', help: 'Where it stands', options: [{ value: 'open', label: '进行中' }, { value: 'done', label: 'Done' }] } } }],
    ...more,
  });

  it('judges labels, options and help texts, each by its address', () => {
    expect(failures(gradeChineseTexts(build()))).toEqual([
      '`objects.a_order.label` reads "Order"',
      '`objects.a_order.fields.status.help` reads "Where it stands"',
      '`objects.a_order.fields.status.options.done` reads "Done"',
    ]);
  });

  it('reads what a Chinese user reads: a Chinese translation counts, and one in another language does not', () => {
    const data = { objects: { a_order: { label: '订单', fields: { status: { help: '订单的进度', options: { done: '已完成' } } } } } };
    expect(failures(gradeChineseTexts(build({ translations: [{ 'zh-CN': data }] })))).toEqual([]);
    expect(failures(gradeChineseTexts(build({ translations: [{ name: 'zh', locale: 'zh-CN', ...data }] })))).toEqual([]);
    expect(failures(gradeChineseTexts(build({ translations: [{ 'ja-JP': data }] })))).toHaveLength(3);
  });

  it('an item with no label shows its machine name, which is not Chinese', () => {
    expect(failures(gradeChineseTexts({ objects: [{ name: 'order', fields: { due: { type: 'date' } } }] }))).toEqual(['`objects.order.label` reads "order"', expect.stringContaining('`objects.order.fields.due.label`')]);
  });

  it('does not judge what the prompt states in English word for word: a dataset’s descriptions', () => {
    const datasets = [{ name: 'book', label: '订单', description: 'Orders booked.', object: 'a_order', measures: [{ name: 'n', label: '订单数', aggregate: 'count', description: 'How many.' }], dimensions: [] }];
    expect(failures(gradeChineseTexts({ objects: [], datasets }))).toEqual([]);
    expect(failures(gradeChineseTexts({ objects: [], datasets: [{ ...datasets[0], label: 'Order book' }] }))).toEqual(['`datasets.book.label` reads "Order book"']);
  });
});
