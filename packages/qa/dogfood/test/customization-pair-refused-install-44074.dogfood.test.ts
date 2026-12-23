// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44074] A refused install of an app's customization package (the paired
// `<base>.custom`) changes nothing, on a booted server and at the door an
// administrator uses (`POST /marketplace/install-local`).
//
// The install used to save item by item and stop at the first refusal, so the
// items before it stayed live: an administrator read "refused" while the app
// already showed half of the file. Pinned here:
//  - the save door is asked about every item before the first is written, with
//    the file's own earlier items counted as there, so a file whose items need
//    each other installs and one answer names every refused item;
//  - a write that still fails is followed by an undo of what this install
//    wrote: every item reads as it did, and one somebody changed in between is
//    left alone and named;
//  - over a file that holds an item of each type, every item the save door
//    takes is taken by the check, so no file that installed is refused now.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { judgeMetaItemSave } from '@objectstack/metadata-protocol';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { DEFAULT_METADATA_TYPE_REGISTRY } from '@objectstack/spec/kernel';
import { bootShowcase } from './showcase-boot.js';
import { declaredOverride, ensurePair, inPair, pairOf } from './customization-pair.js';

const SHOWCASE = 'com.example.showcase';
const PAIR = pairOf(SHOWCASE);
const DASHBOARD = 'showcase_revenue_pulse';
const SYSTEM = { isSystem: true } as const;
/** Each case installs over HTTP on one booted server, some twice. */
const CASE = 120_000;

type Item = Record<string, any>;
interface Answer { status: number; body: any }

/** The body `os package install <file>` sends for the pair: its manifest keys and its items, flat. */
const file = (items: Record<string, Item[]>): Item => ({
  id: PAIR,
  name: 'ObjectStack Showcase (custom)',
  version: '0.1.0',
  namespace: 'showcase_custom',
  dependencies: { [SHOWCASE]: '^0' },
  ...items,
});

const dashboard = (label: string): Item => declaredOverride({ name: DASHBOARD, label, columns: 12, widgets: [] }, SHOWCASE, '0.1.0');
const VIEW = 'showcase_task.in_progress';
const view = (label: string): Item => declaredOverride({
  name: VIEW, object: 'showcase_task', viewKind: 'list', label, config: { type: 'grid', label, columns: [{ field: 'title' }] },
}, SHOWCASE, '0.1.0');
const POSITION = 'showcase_custom_lead';
const position = (label: string): Item => ({ name: POSITION, label });
const refusedReport: Item = { name: 'showcase_custom_bad', label: 'Bad', type: 'tabular', dataset: 'no_such_dataset', values: ['nope'] };
const refusedSet: Item = { name: 'showcase_custom_bad_set', label: 'Bad set', objects: { no_such_object: { allowRead: true } } };
const flow = (name: string, nodes: Item[]): Item => ({
  name, label: name, type: 'autolaunched', status: 'active', runAs: 'user',
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes, { id: 'end', type: 'end', label: 'End' }],
  edges: [{ id: 'a', source: 'start', target: nodes[0]!.id }, { id: 'b', source: nodes[0]!.id, target: 'end' }],
});
const refusedFlow = flow('showcase_custom_bad_flow', [
  { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'no_such_object', fields: { name: 'x' } } },
]);
const recordPage = (name: string, isDefault: boolean, object = 'showcase_category'): Item => ({
  name, label: name, type: 'record', object, isDefault, regions: [{ name: 'main', components: [{ type: 'record:details' }] }],
});
const publicForm = (name: string, publicLink?: string): Item => ({
  name, object: 'showcase_account', label: name, type: 'simple', sections: [{ label: 'S', fields: [{ field: 'name' }] }],
  ...(publicLink ? { sharing: { enabled: true, allowAnonymous: true, publicLink } } : {}),
});

/** A file whose items need each other: every one but the first few refers to an item before it. */
const dependentFile = (): Record<string, Item[]> => ({
  objects: [{
    name: 'showcase_custom_visit', label: 'Visit', sharingModel: 'public_read_write',
    fields: { name: { type: 'text', label: 'Name' }, account: { type: 'lookup', label: 'Account', reference: 'showcase_account' } },
  }],
  objectExtensions: [
    { extend: 'showcase_account', fields: {
      tier_x__c: { type: 'text', label: 'Tier' }, score_x__c: { type: 'number', label: 'Score' },
      visit_x__c: { type: 'lookup', label: 'Visit', reference: 'showcase_custom_visit' },
    } },
    // An extension of the file's OWN object: judged by its write alone.
    { extend: 'showcase_custom_visit', fields: { more_x__c: { type: 'text', label: 'More' } } },
  ],
  permissions: [{
    name: 'showcase_custom_visitors', label: 'Visitors',
    objects: { showcase_custom_visit: { allowRead: true } },
    fields: { 'showcase_account.tier_x__c': { readable: true, editable: false } },
    rowLevelSecurity: [
      { name: 'gold_accounts', object: 'showcase_account', operation: 'select', using: "tier_x__c == 'gold'" },
      { name: 'more_visits', object: 'showcase_custom_visit', operation: 'select', using: "more_x__c == 'yes'" },
    ],
  }],
  positions: [{ name: 'showcase_custom_visitor', label: 'Visitor', permissionSets: ['showcase_custom_visitors'] }],
  hooks: [{
    name: 'showcase_custom_visit_name', label: 'Name', object: 'showcase_custom_visit', events: ['beforeInsert'],
    body: { language: 'js', source: 'ctx.input.name = String(ctx.input.name);' },
  }],
  viewItems: [
    { name: 'showcase_account.custom_tier', object: 'showcase_account', viewKind: 'list', label: 'By tier', config: {
      type: 'grid', label: 'By tier', columns: [{ field: 'name' }, { field: 'tier_x__c' }],
      filter: [{ field: 'tier_x__c', operator: 'equals', value: 'gold' }], sort: [{ field: 'score_x__c', order: 'desc' }],
    } },
    { name: 'showcase_custom_visit.all', object: 'showcase_custom_visit', viewKind: 'list', label: 'All', config: {
      type: 'grid', label: 'All', columns: [{ field: 'name' }, { field: 'more_x__c' }],
    } },
  ],
  forms: [{ name: 'showcase_account.custom_tier_form', object: 'showcase_account', label: 'Tier', type: 'simple',
    sections: [{ label: 'S', fields: [{ field: 'name' }, { field: 'tier_x__c' }] }] }],
  pages: [recordPage('showcase_custom_visit_page', true, 'showcase_custom_visit')],
  datasets: [
    { name: 'showcase_custom_acc', label: 'Accounts', object: 'showcase_account',
      dimensions: [{ name: 'tier', label: 'Tier', field: 'tier_x__c', type: 'string' }],
      measures: [{ name: 'score', label: 'Score', aggregate: 'sum', field: 'score_x__c' }] },
    { name: 'showcase_custom_vis', label: 'Visits', object: 'showcase_custom_visit',
      dimensions: [{ name: 'name', label: 'Name', field: 'name', type: 'string' }],
      measures: [{ name: 'cnt', label: 'N', aggregate: 'count' }] },
  ],
  dashboards: [{ name: 'showcase_custom_board', label: 'Board', columns: 12, widgets: [
    { id: 'w1', title: 'By tier', type: 'bar', dataset: 'showcase_custom_acc', dimensions: ['tier'], values: ['score'], layout: { x: 0, y: 0, w: 6, h: 4 } },
  ] }],
  reports: [{ name: 'showcase_custom_rep', label: 'By tier', type: 'summary', dataset: 'showcase_custom_acc', rows: ['tier'], values: ['score'] }],
  apps: [{ name: 'showcase_custom_visits', label: 'Visits', navigation: [
    { id: 'nav_v', type: 'object', label: 'Visits', objectName: 'showcase_custom_visit' },
    { id: 'nav_b', type: 'dashboard', label: 'Board', dashboardName: 'showcase_custom_board' },
  ] }],
  flows: [
    flow('showcase_custom_sub', [{ id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'showcase_custom_visit', fields: { name: 'x' } } }]),
    flow('showcase_custom_outer', [{ id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'showcase_custom_sub' } }]),
  ],
  emailTemplates: ['en-US', 'de'].map((locale) => ({
    name: 'showcase_custom_mail', label: 'Mail', locale, subject: `Hello ${locale}`, bodyHtml: '<p>x</p>', active: true,
  })),
  skills: [{ name: 'showcase_custom_sk', label: 'Sk', description: 'd', instructions: 'Do it.', tools: [] }],
  docs: [{ name: 'showcase_custom_help', label: 'Help', content: '# Help' }],
  books: [{ name: 'showcase_custom_book', label: 'Book', slug: 'custom-book', order: 9,
    groups: [{ key: 'a', label: 'A', order: 1, pages: ['showcase_custom_help'] }] }],
  mappings: [{ name: 'showcase_custom_map', label: 'Map', sourceFormat: 'csv', targetObject: 'showcase_custom_visit',
    fieldMapping: [{ source: 'Name', target: 'name' }], mode: 'insert' }],
});

/**
 * A file that asks what the check could read wrongly: each item refers to an
 * item before it that changes what the environment holds. `again` writes it
 * over itself, with the object's held extension left out of the file.
 */
const mixedFile = (round: 'new' | 'again'): Array<[type: string, item: Item]> => {
  const v = round === 'new' ? 'V1' : 'V2';
  const list = (name: string, object: string, field: string, value?: string): Item => ({
    name, object, viewKind: 'list', label: `${name} ${v}`,
    config: { type: 'grid', label: v, columns: [{ field }], ...(value ? { filter: [{ field, operator: 'equals', value }] } : {}) },
  });
  return [
    ['datasource', { name: 'showcase_custom_store', label: `Store ${v}`, driver: 'memory', config: {} }],
    ['object', { name: 'showcase_custom_stored', label: `Stored ${v}`, datasource: 'showcase_custom_store', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
    ['picklist_extension', { extend: 'showcase_lead_source', options: [{ label: `Podcast ${v}`, value: 'podcast__c' }] }],
    ['object', { name: 'showcase_custom_stop', label: `Stop ${v}`, sharingModel: 'private', fields: {
      name: { type: 'text', label: 'Name' }, account: { type: 'lookup', label: 'Account', reference: 'showcase_account' },
      early: { type: 'date', label: 'Early' }, ...(round === 'again' ? { late: { type: 'date', label: 'Late' } } : {}),
    } }],
    ['object', { name: 'showcase_custom_leg', label: `Leg ${v}`, sharingModel: 'controlled_by_parent', fields: {
      name: { type: 'text', label: 'Name' }, stop: { type: 'master_detail', label: 'Stop', reference: 'showcase_custom_stop', required: true },
    } }],
    ['object_extension', { extend: 'showcase_contact', fields: {
      mood__c: { type: 'select', label: `Mood ${v}`, options: [{ label: 'Good', value: 'good' }, { label: 'Bad', value: v.toLowerCase() }] },
      stop__c: { type: 'lookup', label: 'Stop', reference: 'showcase_custom_stop' },
    }, fieldPatches: { lead_source: { label: `Source ${v}` } } }],
    // Held after the first round and left out of the second: still served then.
    ...(round === 'new' ? [['object_extension', { extend: 'showcase_custom_stop', fields: { held__c: { type: 'text', label: 'Held' } } }] as [string, Item]] : []),
    ['permission', { name: 'showcase_custom_stops', label: `Stops ${v}`,
      objects: { showcase_custom_stop: { allowRead: true }, showcase_custom_leg: { allowRead: true } },
      fields: { 'showcase_contact.mood__c': { readable: true, editable: false }, 'showcase_custom_stop.held__c': { readable: true, editable: true } },
      rowLevelSecurity: [
        { name: 'moods', object: 'showcase_contact', operation: 'select', using: "mood__c == 'good'" },
        { name: 'stops', object: 'showcase_custom_stop', operation: 'select', using: "held__c == 'yes' && name != 'x'" },
      ] }],
    ['position', { name: 'showcase_custom_driver', label: `Driver ${v}`, permissionSets: ['showcase_custom_stops'] }],
    ['view', list('showcase_contact.custom_podcast', 'showcase_contact', 'lead_source', 'podcast__c')],
    ['view', list('showcase_contact.custom_mood', 'showcase_contact', 'mood__c', v.toLowerCase())],
    ['view', list('showcase_custom_stop.held', 'showcase_custom_stop', 'held__c')],
    ['view', list('showcase_custom_stop.system', 'showcase_custom_stop', 'created_at')],
    ['view', list('showcase_custom_stop.changed', 'showcase_custom_stop', round === 'new' ? 'early' : 'late')],
    ['form', { ...publicForm('showcase_account.custom_r1', round === 'new' ? '/forms/custom-r' : undefined), label: v }],
    ['form', { ...publicForm('showcase_account.custom_r2', round === 'new' ? undefined : '/forms/custom-r'), label: v }],
    ['page', recordPage('showcase_custom_stop_a', round === 'new', 'showcase_custom_stop')],
    ['page', recordPage('showcase_custom_stop_b', round !== 'new', 'showcase_custom_stop')],
    ['action', { name: 'showcase_custom_open', label: `Open ${v}`, type: 'url', target: 'https://example.com', locations: ['record_page'], objectName: 'showcase_custom_stop' }],
    ['dataset', { name: 'showcase_custom_stops_ds', label: v, object: 'showcase_custom_stop',
      dimensions: [
        { name: 'held', label: 'Held', field: 'held__c', type: 'string' },
        { name: 'made', label: 'Made', field: 'created_at', type: 'date' },
      ], measures: [{ name: 'cnt', label: 'N', aggregate: 'count' }] }],
    ['dashboard', { name: 'showcase_custom_stops_board', label: v, columns: 12, widgets: [
      { id: 'w1', title: 'Held', type: 'bar', dataset: 'showcase_custom_stops_ds', dimensions: ['held'], values: ['cnt'], layout: { x: 0, y: 0, w: 6, h: 4 } },
    ] }],
    ['report', { name: 'showcase_custom_stops_rep', label: v, type: 'summary', dataset: 'showcase_custom_stops_ds', rows: ['held'], values: ['cnt'] }],
    ['app', { name: 'showcase_custom_stops_app', label: v, navigation: [
      { id: 'nav_s', type: 'object', label: 'Stops', objectName: 'showcase_custom_stop' },
      { id: 'nav_p', type: 'page', label: 'Page', pageName: 'showcase_custom_stop_a' },
      { id: 'nav_r', type: 'report', label: 'Report', reportName: 'showcase_custom_stops_rep' },
    ] }],
    ['flow', { name: 'showcase_custom_on_mood', label: v, type: 'record_change', status: 'active', runAs: 'system', nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { objectName: 'showcase_contact', triggerType: 'record-after-update',
        condition: { dialect: 'cel', source: "record.mood__c == 'good'" } } },
      { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'showcase_custom_stop', fields: { name: 'x', held__c: 'y' } } },
      { id: 'end', type: 'end', label: 'End' },
    ], edges: [{ id: 'a', source: 'start', target: 'mk' }, { id: 'b', source: 'mk', target: 'end' }] }],
    ['tool', { name: 'showcase_custom_open_tool', label: v, description: 'Opens a stop', parameters: { type: 'object', properties: {} },
      effect: 'read', binding: { type: 'flow', name: 'showcase_custom_on_mood' } }],
    ['skill', { name: 'showcase_custom_stops_sk', label: v, description: 'd', instructions: 'Do it.', tools: ['showcase_custom_open_tool'] }],
    ['ai_context', { name: 'showcase_custom_stop_brief', label: v, object: 'showcase_custom_stop', fields: ['name', 'held__c'] }],
    ['knowledge_source', { name: 'showcase_custom_stop_notes', label: v, adapter: 'memory',
      source: { kind: 'object', object: 'showcase_custom_stop', content: ['name', 'held__c'], metadataFields: [] } }],
  ];
};

describe('[#44074] a refused install of an app\'s customization package changes nothing', () => {
  let dir: string;
  let stack: Awaited<ReturnType<typeof bootShowcase>>;
  let token: string;
  let protocol: any;
  let ql: any;

  const call = async (method: string, path: string, body?: unknown): Promise<Answer> => {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  const install = (items: Record<string, Item[]>): Promise<Answer> => call('POST', '/marketplace/install-local', { manifest: file(items) });
  const served = async (type: string, name: string) => {
    const res = await call('GET', `/meta/${type}/${encodeURIComponent(name)}`);
    return { status: res.status, item: res.body?.data?.item ?? res.body?.item ?? res.body?.data };
  };
  const label = async (type: string, name: string) => (await served(type, name)).item?.label;
  const rows = async (table: string) => (await ql.find(table, { where: {}, context: SYSTEM })) as Item[];
  /** Every stored item of the pair, as its row holds it. */
  const stored = async (): Promise<Record<string, unknown>> => Object.fromEntries((await rows('sys_metadata'))
    .filter((row) => row.package_id === PAIR)
    .map((row) => [`${row.state} ${row.type}/${row.name} ${row.bundle_member ?? ''}`, row.metadata]));
  /** The rows of the three tables an item's write adds to. */
  const counts = async () => Promise.all(['sys_metadata', 'sys_metadata_history', 'sys_metadata_commit'].map(async (table) => (await rows(table)).length));
  const problems = (res: Answer) => (res.body?.error?.details?.refused as Item[] | undefined)?.map((r) => `${r.type}/${r.name}`);

  /** Run `act`, with `meanwhile` run right before the save of the item `name`. */
  const whileSaving = async (name: string, meanwhile: (save: (request: any) => Promise<unknown>) => Promise<void>, act: () => Promise<Answer>) => {
    const own = Object.getOwnPropertyDescriptor(protocol, 'saveMetaItem');
    const save = protocol.saveMetaItem.bind(protocol);
    protocol.saveMetaItem = async (request: any) => {
      if (request.name === name) await meanwhile(save);
      return save(request);
    };
    try { return await act(); } finally {
      if (own) Object.defineProperty(protocol, 'saveMetaItem', own); else delete protocol.saveMetaItem;
    }
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pair-refused-44074-'));
    stack = await bootShowcase({
      security: new SecurityPlugin(),
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })],
    });
    token = await stack.signIn();
    protocol = await stack.kernel.getServiceAsync('protocol');
    ql = await stack.kernel.getServiceAsync('objectql');
  }, 300_000);

  afterAll(async () => {
    await stack?.stop();
    rmSync(dir, { recursive: true, force: true });
  }, 60_000);

  describe('the environment holds no customization package yet', () => {
    it('a refused file leaves no package behind, and nothing of it is served', async () => {
      const before = { counts: await counts(), label: await label('dashboard', DASHBOARD) };
      const res = await install({ dashboards: [dashboard('From the file')], reports: [refusedReport] });
      expect(res.status).toBe(422);
      expect(problems(res)).toEqual(['report/showcase_custom_bad']);
      expect(res.body.error.details.written).toEqual([]);
      expect(await label('dashboard', DASHBOARD)).toBe(before.label);
      expect((await call('GET', `/packages/${PAIR}`)).status).toBe(404);
      expect(await counts()).toEqual(before.counts);
    }, CASE);

    it('a file refused at its write leaves no package behind either', async () => {
      const before = await label('dashboard', DASHBOARD);
      const res = await install({
        dashboards: [dashboard('From the file')],
        pages: [recordPage('showcase_custom_p1', true), recordPage('showcase_custom_p2', true)],
      });
      expect([res.status, res.body.error.code]).toEqual([422, 'DEFAULT_RECORD_PAGE_CONFLICT']);
      expect(await label('dashboard', DASHBOARD)).toBe(before);
      expect((await served('page', 'showcase_custom_p1')).status).toBe(404);
      expect((await call('GET', `/packages/${PAIR}`)).status).toBe(404);
      expect(await stored()).toEqual({});
    }, CASE);

    it('an item of a new package somebody changed meanwhile keeps the package, with that item alone', async () => {
      const res = await whileSaving('showcase_custom_p2', async (save) => {
        await save({ type: 'position', name: POSITION, item: position('Edited meanwhile'), mode: 'publish', packageId: PAIR });
      }, () => install({
        positions: [position('From the file')],
        pages: [recordPage('showcase_custom_p1', true), recordPage('showcase_custom_p2', true)],
      }));
      expect(res.status).toBe(422);
      expect(await label('position', POSITION)).toBe('Edited meanwhile');
      expect(Object.keys(await stored())).toEqual([`active position/${POSITION} `]);
      expect(res.body.error.details.undone.notUndone).toMatchObject([{ type: 'position', name: POSITION, reason: 'changed_since' }]);
      expect(res.body.error.message).toContain('it stays, because it holds what was left');
    }, CASE);
  });

  describe('the environment holds the package, with an administrator\'s own adjustments', () => {
    beforeAll(async () => {
      await ensurePair(stack, token, SHOWCASE);
      for (const [type, item] of [
        ['dashboard', dashboard('Edited here')], ['view', view('Edited here')], ['position', position('Edited here')],
      ] as const) {
        const saved = await call('PUT', inPair(`/meta/${type}/${item.name}?mode=publish`, SHOWCASE), item);
        expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      }
    }, CASE);

    it('the case of the card: a refused item after a good one, and the adjustment made here is still live', async () => {
      const before = { counts: await counts(), stored: await stored() };
      const res = await install({
        dashboards: [dashboard('From the file')],
        objectExtensions: [{ extend: 'showcase_task', fields: { added_x__c: { type: 'text', label: 'Added' } } }],
        reports: [refusedReport],
      });
      expect([res.status, res.body.error.code]).toEqual([422, 'INVALID_METADATA']);
      expect(await label('dashboard', DASHBOARD)).toBe('Edited here');
      expect(Object.keys((await served('object', 'showcase_task')).item.fields)).not.toContain('added_x__c');
      expect(await stored()).toEqual(before.stored);
      expect(await counts()).toEqual(before.counts);
      expect(res.body.error.details).toMatchObject({
        failed: { type: 'report', name: 'showcase_custom_bad', path: 'reports[0]' },
        written: [],
      });
      expect(res.body.error.message).toContain('Nothing was changed');
    }, CASE);

    it('one answer names every refused item, a flow among them, and nothing is written', async () => {
      const before = { counts: await counts(), stored: await stored() };
      const res = await install({
        dashboards: [dashboard('From the file')], permissions: [refusedSet], reports: [refusedReport], flows: [refusedFlow],
      });
      expect(res.status).toBe(422);
      expect(problems(res)).toEqual(['permission/showcase_custom_bad_set', 'report/showcase_custom_bad', 'flow/showcase_custom_bad_flow']);
      for (const refused of res.body.error.details.refused) {
        expect(refused).toMatchObject({ code: 'INVALID_METADATA', message: expect.any(String), path: expect.any(String) });
        expect(refused.issues.length).toBeGreaterThan(0);
      }
      expect(res.body.error.message).toContain('3 of its 4 items');
      expect(await label('dashboard', DASHBOARD)).toBe('Edited here');
      expect(await stored()).toEqual(before.stored);
      expect(await counts()).toEqual(before.counts);
    }, CASE);

    it('two default record pages for one object fail at the write, and everything reads as it did', async () => {
      const task = async () => Object.keys((await served('object', 'showcase_task')).item.fields);
      const before = { stored: await stored(), view: await served('view', VIEW), position: await served('position', POSITION), task: await task() };
      const res = await install({
        objectExtensions: [{ extend: 'showcase_task', fields: { added_x__c: { type: 'text', label: 'Added' } } }],
        positions: [position('From the file')],
        viewItems: [view('From the file')],
        pages: [recordPage('showcase_custom_p1', true), recordPage('showcase_custom_p2', true)],
        dashboards: [dashboard('From the file')],
      });
      expect([res.status, res.body.error.code]).toEqual([422, 'DEFAULT_RECORD_PAGE_CONFLICT']);
      expect(res.body.error.details.failed).toMatchObject({ type: 'page', name: 'showcase_custom_p2' });
      expect(await stored()).toEqual(before.stored);
      expect(await served('view', VIEW)).toEqual(before.view);
      expect(await served('position', POSITION)).toEqual(before.position);
      expect((await served('page', 'showcase_custom_p1')).status).toBe(404);
      expect(await task()).toEqual(before.task);
      expect(res.body.error.message).toContain('put back');
      expect(res.body.error.details.undone.notUndone).toEqual([]);
    }, CASE);

    it('an item somebody changed after the install wrote it is left alone and named', async () => {
      const before = await stored();
      const res = await whileSaving('showcase_custom_p2', async (save) => {
        await save({ type: 'position', name: POSITION, item: position('Edited meanwhile'), mode: 'publish', packageId: PAIR });
      }, () => install({
        positions: [position('From the file')],
        viewItems: [view('From the file')],
        pages: [recordPage('showcase_custom_p1', true), recordPage('showcase_custom_p2', true)],
      }));
      expect(res.status).toBe(422);
      expect(await label('position', POSITION)).toBe('Edited meanwhile');
      expect(await label('view', VIEW)).toBe('Edited here');
      expect(Object.keys(await stored())).toEqual(Object.keys(before));
      expect(res.body.error.details.undone.notUndone).toEqual([
        { type: 'position', name: POSITION, reason: 'changed_since', message: expect.any(String) },
      ]);
      expect(res.body.error.message).toContain(`position '${POSITION}'`);
    }, CASE);

    it('a file whose items need each other installs, an extension of its own object included', async () => {
      const res = await install(dependentFile());
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(Object.keys((await served('object', 'showcase_custom_visit')).item.fields)).toContain('more_x__c');
    }, CASE);

    it('a store fault at the last item of a file of every type: each item is put back', async () => {
      const second = JSON.parse(JSON.stringify(dependentFile()).replaceAll('"label":"', '"label":"Second ')) as Record<string, Item[]>;
      const before = await stored();
      const res = await whileSaving('showcase_custom_book', async () => {
        throw Object.assign(new Error('the store is not reachable'), { status: 503, code: 'SERVICE_UNAVAILABLE' });
      }, () => install(second));
      expect([res.status, res.body.error.code]).toEqual([503, 'SERVICE_UNAVAILABLE']);
      expect(res.body.error.details.written.length).toBeGreaterThan(20);
      expect(res.body.error.details.undone.notUndone).toEqual([]);
      expect(await stored()).toEqual(before);
      expect(await label('object', 'showcase_custom_visit')).toBe('Visit');
      expect(await label('dashboard', 'showcase_custom_board')).toBe('Board');
    }, CASE);

    it('a file may move the default flag of a record page, or a public form address, to another of its items', async () => {
      const pages = (first: boolean) => [recordPage('showcase_custom_q1', first), recordPage('showcase_custom_q2', !first)];
      const forms = (first: boolean) => [
        publicForm('showcase_account.custom_q1', first ? '/forms/custom-q' : undefined),
        publicForm('showcase_account.custom_q2', first ? undefined : '/forms/custom-q'),
      ];
      expect((await install({ pages: pages(true), forms: forms(true) })).status).toBe(200);
      const moved = await install({ pages: pages(false), forms: forms(false) });
      expect(moved.status, JSON.stringify(moved.body)).toBe(200);
      expect((await served('page', 'showcase_custom_q2')).item.isDefault).toBe(true);
    }, CASE);

    it('every item the save door takes is taken by the check, new and over what is held', async () => {
      const order = (type: string) => DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type)?.loadOrder ?? 100;
      for (const round of ['new', 'again'] as const) {
        const items = mixedFile(round).map(([type, item]) => ({ type, name: String(item.name ?? item.extend), item }))
          .sort((a, b) => order(a.type) - order(b.type));
        const requestOf = (entry: (typeof items)[number]) =>
          ({ type: entry.type, name: entry.name, item: structuredClone(entry.item), mode: 'publish' as const, packageId: PAIR });
        const before = await stored();
        const checked = [];
        for (const [at, entry] of items.entries()) checked.push(await judgeMetaItemSave(protocol, requestOf(entry), items.slice(0, at)));
        expect(await stored(), 'the check writes nothing').toEqual(before);
        const refusedByTheCheckAlone: string[] = [];
        const saved: string[] = [];
        for (const [at, entry] of items.entries()) {
          const said = await protocol.saveMetaItem(requestOf(entry)).then(() => undefined, (error: any) => `${error.code}: ${error.message}`);
          if (said !== undefined) continue;
          saved.push(entry.type);
          const verdict = checked[at]!;
          if (!verdict.accepted) refusedByTheCheckAlone.push(`${entry.type} '${entry.name}': ${(verdict.error as Error).message}`);
        }
        expect(refusedByTheCheckAlone).toEqual([]);
        // Not vacuous: the save door took an item of each of these types.
        expect([...new Set(saved)]).toEqual(expect.arrayContaining([
          'picklist_extension', 'object', 'object_extension', 'permission', 'position', 'view', 'form', 'page', 'action', 'dataset', 'dashboard',
          'report', 'app', 'flow', 'tool', 'skill', 'ai_context', 'knowledge_source',
        ]));
      }
    }, CASE);
  });
});
