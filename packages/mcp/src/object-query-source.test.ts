// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35138] `query_records` and `aggregate_records` answer a `source` block
 * beside a successful result, as `ObjectQuerySourceSchema`
 * (`@objectstack/spec/ai`) types it: how the figures were computed, and
 * `line`, that source written as one sentence in the caller's language for
 * the answer to quote. Without it an aggregate answer came back as a bare
 * number.
 *
 * What is pinned:
 * - the block is composed from the read that ran (object, the caller's
 *   `where` exactly as sent, measures, grouping, the caller's own order and
 *   the cut beside it) and parses against the published schema;
 * - fields are named by the label the caller's served definition shows, and
 *   by the caller's own string otherwise, so the line names nothing the
 *   caller's view does not show;
 * - `records` is stated only where the read established it: a page read's
 *   counted total, an uncut aggregate's bare count summed over every group
 *   (the groups past the cap included), never after a cut;
 * - the language is the caller's, read by the shared picker; the lead word is
 *   the one the open ask cards' citation grader reads (`Source:` / `来源：`);
 * - the line stays within the schema's 280-character budget, the filter
 *   shortened first while the block carries it whole;
 * - a read the schema cannot state truthfully (one record per group over
 *   several keys), or a block the schema refuses, is served with no block;
 * - both doors answer the same block: the HTTP door's bridge (a stand-in for
 *   `packages/runtime` `domains/mcp.ts`) and the stdio door's
 *   (`createStdioDataBridge` over a stand-in engine);
 * - an error answers no block, and `get_record` answers none (its answer is
 *   the record itself, where a top-level `source` would sit among the
 *   record's own fields).
 */

import { describe, it, expect, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ObjectQuerySourceSchema } from '@objectstack/spec/ai';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { IDataEngine, IMetadataService } from '@objectstack/spec/contracts';
import { createStdioDataBridge } from './stdio-data-bridge.js';
import { registerObjectTools, type McpDataBridge } from './mcp-http-tools.js';
import { composeObjectQuerySource, servedLabelsOf, SOURCE_LINE_MAX } from './object-query-source.js';

const OBJECT = 'src_deal';
const DEF = {
  name: OBJECT,
  label: 'Deal',
  pluralLabel: 'Deals',
  fields: {
    name: { type: 'text', label: 'Deal name' },
    stage: { type: 'text', label: 'Stage' },
    amount: { type: 'number', label: 'Amount' },
    owner: { type: 'text', label: 'Owner' },
  },
};
const ROWS = [
  { id: 'd1', name: 'one', stage: 'won', amount: 10, owner: 'u1' },
  { id: 'd2', name: 'two', stage: 'won', amount: 20, owner: 'u2' },
  { id: 'd3', name: 'three', stage: 'open', amount: 5, owner: 'u1' },
];
const GROUPS = [{ owner: 'u1', n: 2, total: 15 }, { owner: 'u2', n: 1, total: 20 }];

const LABELS = servedLabelsOf(DEF);

describe('composeObjectQuerySource — the block and its line', () => {
  it('an aggregate: every key from the read that ran, parsing against the published schema', () => {
    const where = { stage: 'won' };
    const block = composeObjectQuerySource({
      object: OBJECT,
      where,
      groupBy: ['owner'],
      aggregations: [{ function: 'count', alias: 'n' }, { function: 'sum', field: 'amount', alias: 'total' }],
      records: 3,
    }, LABELS, ['en']);
    expect(ObjectQuerySourceSchema.safeParse(block).success).toBe(true);
    expect(block).toMatchObject({
      object: OBJECT,
      filter: where,
      scope: 'visible_to_you',
      groupBy: ['owner'],
      aggregations: [{ function: 'count' }, { function: 'sum', field: 'amount' }],
      records: 3,
    });
    // The schema's `label` follows its own translation rule; the producer sets none.
    expect(block).not.toHaveProperty('label');
    const line = block!.line;
    expect(line.startsWith('Source: ')).toBe(true);
    // The object by its served plural label beside its name, the measure and
    // the grouping by their served labels, the filter as sent.
    for (const named of ['Deals (src_deal)', 'Amount', 'Owner', '{"stage":"won"}']) expect(line).toContain(named);
  });

  it('a field the served definition does not show is named by the caller\'s own string, never by a label', () => {
    const hidden = servedLabelsOf({ ...DEF, fields: { amount: DEF.fields.amount } });
    const block = composeObjectQuerySource({
      object: OBJECT,
      groupBy: ['owner'],
      aggregations: [{ function: 'sum', field: 'amount', alias: 't' }],
    }, hidden, ['en'])!;
    expect(block.line).toContain('owner');
    expect(block.line).not.toContain('Owner');
    // No served definition at all: machine names throughout.
    const bare = composeObjectQuerySource({ object: OBJECT }, servedLabelsOf(undefined), ['en'])!;
    expect(bare.line.startsWith(`Source: ${OBJECT}`)).toBe(true);
  });

  for (const [codes, lead] of [
    [['zh-CN'], '来源：'],
    [['zh-TW'], '來源：'],
    [['ja-JP'], '出典：'],
    [['fr-FR', 'zh-CN'], '来源：'],
    [['fr-FR'], 'Source: '],
    [[], 'Source: '],
  ] as const) {
    it(`the caller's ladder ${JSON.stringify(codes)} writes the line in the language it picks`, () => {
      const block = composeObjectQuerySource({ object: OBJECT }, LABELS, codes)!;
      expect(block.line.startsWith(lead)).toBe(true);
    });
  }

  it('the cut is stated only beside the caller\'s own order, as the schema has it', () => {
    const withOrder = composeObjectQuerySource({ object: OBJECT, orderBy: [{ field: 'amount', order: 'desc' }], limit: 5 }, LABELS, ['en'])!;
    expect(withOrder).toMatchObject({ orderBy: [{ field: 'amount', order: 'desc' }], limit: 5 });
    const withoutOrder = composeObjectQuerySource({ object: OBJECT, limit: 5 }, LABELS, ['en'])!;
    expect(withoutOrder).not.toHaveProperty('limit');
    expect(withoutOrder).not.toHaveProperty('orderBy');
  });

  it('a long filter is shortened in the line, never in the block, and the line keeps its budget', () => {
    const where = { name: { $in: Array.from({ length: 80 }, (_, i) => `deal-${i}`) } };
    const block = composeObjectQuerySource({ object: OBJECT, where, records: 80 }, LABELS, ['en'])!;
    expect(Array.from(block.line).length).toBeLessThanOrEqual(SOURCE_LINE_MAX);
    expect(block.line).toContain('…');
    expect(block.line).toContain('80 records');
    expect(block.filter).toEqual(where);
  });

  it('one record per group over one key is stated; over several keys no block is served', () => {
    const one = composeObjectQuerySource({
      object: OBJECT,
      latestPer: { by: ['owner'], orderBy: [{ field: 'amount', order: 'desc' }] },
    }, LABELS, ['en'])!;
    expect(one.latestPer).toEqual({ groupBy: 'owner', orderField: 'amount' });
    expect(composeObjectQuerySource({
      object: OBJECT,
      latestPer: { by: ['owner', 'stage'], orderBy: [{ field: 'amount', order: 'desc' }] },
    }, LABELS, ['en'])).toBeUndefined();
  });

  it('a block the published schema refuses is no block', () => {
    // An array in the equality slot is refused by `FilterConditionSchema`.
    expect(composeObjectQuerySource({ object: OBJECT, where: { stage: ['won', 'open'] } }, LABELS, ['en'])).toBeUndefined();
  });
});

type Door = { bridge: McpDataBridge };

/** The HTTP door's bridge: the data door's page facts, the caller's served definition and locale ladder. */
function httpDoor(locales: readonly string[] = []): Door {
  const bridge = {
    async listObjects() { return [{ name: OBJECT, label: 'Deal' }]; },
    async describeObject(name: string) { return name === OBJECT ? { name, fields: Object.keys(DEF.fields).map((n) => ({ name: n })) } : null; },
    async servedObjectDefinitionOf(name: string) { return name === OBJECT ? DEF : null; },
    async userTextLocales() { return locales; },
    async query(object: string, opts: { where?: Record<string, unknown>; limit?: number }) {
      const records = ROWS.filter((r) => Object.entries(opts.where ?? {}).every(([k, v]) => (r as Record<string, unknown>)[k] === v));
      const page = records.slice(0, opts.limit);
      return { object, records: page, total: records.length, hasMore: page.length < records.length };
    },
    async aggregate() { return GROUPS.map((g) => ({ ...g })); },
    async aggregateGroups(_object: string, o: { limit?: number }) {
      return { rows: GROUPS.slice(0, o.limit).map((g) => ({ ...g })), totalGroups: GROUPS.length };
    },
    async get(object: string, id: string) { return { ...ROWS.find((r) => r.id === id), object }; },
    async create(object: string, data: unknown) { return { object, data }; },
    async update(object: string, id: string) { return { object, id }; },
    async remove(object: string, id: string) { return { object, id, success: true }; },
  } as unknown as McpDataBridge;
  return { bridge };
}

/** The stdio door's bridge, over a stand-in engine; the principal's locale is the ladder. */
function stdioDoor(locales: readonly string[] = []): Door {
  const principal = { userId: 'u1', isSystem: false, ...(locales[0] ? { locale: locales[0] } : {}) } as unknown as ExecutionContext;
  const engine = {
    find: vi.fn(async (_object: string, query: { where?: Record<string, unknown>; limit?: number }) =>
      ROWS.filter((r) => Object.entries(query.where ?? {}).every(([k, v]) => (r as Record<string, unknown>)[k] === v)).slice(0, query.limit)),
    count: vi.fn(async (_object: string, query: { where?: Record<string, unknown> }) =>
      ROWS.filter((r) => Object.entries(query?.where ?? {}).every(([k, v]) => (r as Record<string, unknown>)[k] === v)).length),
    aggregate: vi.fn(async () => GROUPS.map((g) => ({ ...g }))),
  };
  const metadataService = { getObject: vi.fn(async (name: string) => (name === OBJECT ? DEF : undefined)) };
  const bridge = createStdioDataBridge({
    engine: engine as unknown as IDataEngine,
    metadataService: metadataService as unknown as IMetadataService,
    resolvePrincipal: async () => principal,
  });
  return { bridge };
}

async function callTool(
  bridge: McpDataBridge,
  name: string,
  args: Record<string, unknown>,
  options: { maxQueryLimit?: number } = {},
): Promise<{ isError: boolean; payload: any }> {
  const server = new McpServer({ name: 'pin', version: '0' });
  registerObjectTools(server, bridge, options);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'pin', version: '0' });
  await client.connect(clientSide);
  try {
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
    let payload: any;
    try { payload = JSON.parse(res.content[0]!.text); } catch { payload = res.content[0]?.text; }
    return { isError: res.isError === true, payload };
  } finally {
    await client.close();
  }
}

const DOORS = [
  ['HTTP', httpDoor],
  ['stdio', stdioDoor],
] as const;

describe('query_records / aggregate_records — the source block on both doors (#35138)', () => {
  for (const [door, make] of DOORS) {
    it(`${door} door: query_records states the object, the filter as sent and the counted total`, async () => {
      const { bridge } = make();
      const { isError, payload } = await callTool(bridge, 'query_records', {
        objectName: OBJECT,
        where: { stage: 'won' },
        orderBy: [{ field: 'amount', order: 'desc' }],
        limit: 1,
      });
      expect(isError).toBe(false);
      expect(ObjectQuerySourceSchema.safeParse(payload.source).success).toBe(true);
      expect(payload.source).toMatchObject({
        object: OBJECT,
        filter: { stage: 'won' },
        scope: 'visible_to_you',
        orderBy: [{ field: 'amount', order: 'desc' }],
        limit: 1,
        records: 2,
      });
      expect(payload.source.line).toContain('Deals (src_deal)');
    });

    it(`${door} door: an uncut aggregate states its measures, grouping and the records every group covers`, async () => {
      const { bridge } = make();
      // A cap of one group: the bare count is summed over every group, the one past the cap included.
      const { isError, payload } = await callTool(bridge, 'aggregate_records', {
        objectName: OBJECT,
        groupBy: ['owner'],
        aggregations: [{ function: 'count', alias: 'n' }, { function: 'sum', field: 'amount', alias: 'total' }],
      }, { maxQueryLimit: 1 });
      expect(isError).toBe(false);
      expect(payload.truncated).toBe(true);
      expect(payload.rows).toHaveLength(1);
      expect(payload.source).toMatchObject({
        object: OBJECT,
        scope: 'visible_to_you',
        groupBy: ['owner'],
        aggregations: [{ function: 'count' }, { function: 'sum', field: 'amount' }],
        records: 3,
      });
      expect(payload.source).not.toHaveProperty('filter');
      for (const named of ['Amount', 'Owner']) expect(payload.source.line).toContain(named);
    });

    it(`${door} door: the caller's locale writes the line`, async () => {
      const { bridge } = make(['zh-CN']);
      const { payload } = await callTool(bridge, 'aggregate_records', {
        objectName: OBJECT,
        aggregations: [{ function: 'count', alias: 'n' }],
      });
      expect(payload.source.line.startsWith('来源：')).toBe(true);
    });

    it(`${door} door: an error answers no block, and get_record answers none`, async () => {
      const { bridge } = make();
      const refused = await callTool(bridge, 'query_records', { objectName: 'sys_user' });
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.payload)).not.toContain('"source"');
      const record = await callTool(bridge, 'get_record', { objectName: OBJECT, recordId: 'd1' });
      expect(record.isError).toBe(false);
      expect(record.payload).not.toHaveProperty('source');
    });
  }

  it('the order-and-cut path states the caller\'s order and the cut, and no records (the groups after a cut are not all)', async () => {
    const { bridge } = httpDoor();
    const { isError, payload } = await callTool(bridge, 'aggregate_records', {
      objectName: OBJECT,
      groupBy: ['owner'],
      aggregations: [{ function: 'count', alias: 'n' }],
      orderBy: [{ field: 'n', order: 'desc' }],
      limit: 1,
    });
    expect(isError).toBe(false);
    expect(payload.source).toMatchObject({ orderBy: [{ field: 'n', order: 'desc' }], limit: 1 });
    expect(payload.source).not.toHaveProperty('records');
  });

  it('a bridge with no served definition and no locale member still answers the block, in machine names and English', async () => {
    const { bridge } = httpDoor();
    delete (bridge as Partial<McpDataBridge>).servedObjectDefinitionOf;
    delete (bridge as Partial<McpDataBridge>).userTextLocales;
    const { payload } = await callTool(bridge, 'query_records', { objectName: OBJECT });
    expect(payload.source.line.startsWith(`Source: ${OBJECT}`)).toBe(true);
    expect(payload.source.records).toBe(3);
  });
});

/**
 * The words an answer names a stored value by: `aggregate_records` groups and
 * `query_records` rows carry each option value's label beside it in
 * `<key>__label`, and the `source` line names the object and its fields, all
 * in the caller's language — read off the object as the caller is served it
 * in their locale (`McpDataBridge.localizedObjectDefinitionOf`), the `/meta`
 * object translation the console reads. The stored value stays where it was,
 * for a filter to match. An English caller's line is unchanged.
 */
describe('query_records / aggregate_records — option labels and the source line in the caller\'s language', () => {
  const CO = 'smoke_company';
  const CO_DEF = {
    name: CO,
    label: 'Company',
    pluralLabel: 'Companies',
    fields: {
      name: { type: 'text', label: 'Name' },
      type: {
        type: 'select',
        label: 'Type',
        options: [
          { value: 'prospect', label: 'Prospect' },
          { value: 'customer', label: 'Customer' },
          { value: 'partner', label: 'Partner' },
        ],
      },
      tags: { type: 'multiselect', label: 'Tags', options: [{ value: 'vip', label: 'VIP' }, { value: 'new', label: 'New' }] },
      founded: { type: 'date', label: 'Founded' },
    },
  };
  /** The zh-CN translation bundle of the object, as the i18n service holds it. */
  const ZH_BUNDLE = {
    objects: {
      [CO]: {
        label: '公司',
        pluralLabel: '公司',
        fields: {
          name: { label: '名称' },
          type: { label: '类型', options: { prospect: '潜在客户', customer: '客户', partner: '合作伙伴' } },
          tags: { label: '标签', options: { vip: '重要客户', new: '新客户' } },
        },
      },
    },
  };
  /** The object as the HTTP door serves it to a zh-CN caller: the bundle laid over it. */
  const CO_DEF_ZH = {
    ...CO_DEF,
    label: '公司',
    pluralLabel: '公司',
    fields: {
      ...CO_DEF.fields,
      name: { ...CO_DEF.fields.name, label: '名称' },
      type: {
        ...CO_DEF.fields.type,
        label: '类型',
        options: [
          { value: 'prospect', label: '潜在客户' },
          { value: 'customer', label: '客户' },
          { value: 'partner', label: '合作伙伴' },
        ],
      },
      tags: { ...CO_DEF.fields.tags, label: '标签', options: [{ value: 'vip', label: '重要客户' }, { value: 'new', label: '新客户' }] },
    },
  };
  const CO_ROWS = [
    { id: 'c1', name: 'Acme', type: 'customer', tags: ['vip'], founded: '2020-01-01' },
    { id: 'c2', name: 'Globex', type: 'prospect', tags: ['vip', 'new'], founded: '2021-01-01' },
    { id: 'c3', name: 'Initech', type: 'retired_code', tags: [], founded: '2022-01-01' },
  ];
  const CO_GROUPS = [{ type: 'customer', n: 1 }, { type: 'prospect', n: 1 }, { type: 'retired_code', n: 1 }];

  /** The HTTP door's bridge over the company: the served definition, and the same in the caller's locale. */
  function httpCompanyDoor(locales: readonly string[], served: Record<string, unknown> = CO_DEF, groups: unknown[] = CO_GROUPS) {
    const zh = locales.some((l) => l.startsWith('zh'));
    return {
      async listObjects() { return [{ name: CO, label: 'Company' }]; },
      async describeObject(name: string) { return name === CO ? { name, fields: Object.keys(CO_DEF.fields).map((n) => ({ name: n })) } : null; },
      async servedObjectDefinitionOf(name: string) { return name === CO ? served : null; },
      async localizedObjectDefinitionOf(name: string) { return name === CO ? (zh ? CO_DEF_ZH : served) : null; },
      async userTextLocales() { return locales; },
      async query(object: string, opts: { limit?: number }) {
        return { object, records: CO_ROWS.slice(0, opts.limit).map((r) => ({ ...r })), total: CO_ROWS.length };
      },
      async aggregate() { return groups.map((g) => ({ ...(g as object) })); },
      async get() { return null; },
      async create() { return {}; },
      async update() { return {}; },
      async remove() { return {}; },
    } as unknown as McpDataBridge;
  }

  /** The stdio door over a stand-in engine, localized by an i18n service whose default is `locale`. */
  function stdioCompanyDoor(locale: string): McpDataBridge {
    const principal = { userId: 'u1', isSystem: false, locale } as unknown as ExecutionContext;
    const engine = {
      find: vi.fn(async (_object: string, query: { limit?: number }) => CO_ROWS.slice(0, query.limit).map((r) => ({ ...r }))),
      count: vi.fn(async () => CO_ROWS.length),
      aggregate: vi.fn(async () => CO_GROUPS.map((g) => ({ ...g }))),
    };
    const bundles: Record<string, unknown> = { 'zh-CN': ZH_BUNDLE, en: {} };
    return createStdioDataBridge({
      engine: engine as unknown as IDataEngine,
      metadataService: { getObject: vi.fn(async (name: string) => (name === CO ? CO_DEF : undefined)) } as unknown as IMetadataService,
      resolvePrincipal: async () => principal,
      i18n: () => ({
        getLocales: () => Object.keys(bundles),
        getTranslations: (l: string) => bundles[l],
        getDefaultLocale: () => locale,
      }),
    });
  }

  const COMPANY_DOORS = [
    ['HTTP', (locale: string) => httpCompanyDoor([locale])],
    ['stdio', stdioCompanyDoor],
  ] as const;

  for (const [door, make] of COMPANY_DOORS) {
    it(`${door} door, a zh-CN caller: each option group carries its Chinese label beside the stored value, and the line names the object and the key in Chinese`, async () => {
      const { isError, payload } = await callTool(make('zh-CN'), 'aggregate_records', {
        objectName: CO,
        groupBy: ['type'],
        aggregations: [{ function: 'count', alias: 'n' }],
      });
      expect(isError).toBe(false);
      const byValue = new Map(payload.rows.map((r: Record<string, unknown>) => [r.type, r]));
      expect(byValue.get('customer')).toEqual({ type: 'customer', type__label: '客户', n: 1 });
      expect(byValue.get('prospect')).toEqual({ type: 'prospect', type__label: '潜在客户', n: 1 });
      // A value no option declares names nothing.
      expect(byValue.get('retired_code')).toEqual({ type: 'retired_code', n: 1 });
      const line: string = payload.source.line;
      expect(line.startsWith('来源：公司（smoke_company）')).toBe(true);
      expect(line).toContain('按类型分组');
      for (const english of ['Companies', 'Type']) expect(line).not.toContain(english);
    });

    it(`${door} door, a zh-CN caller: query_records rows carry each option value's Chinese label beside it`, async () => {
      const { isError, payload } = await callTool(make('zh-CN'), 'query_records', { objectName: CO });
      expect(isError).toBe(false);
      const acme = payload.records.find((r: Record<string, unknown>) => r.id === 'c1');
      expect(acme).toMatchObject({ type: 'customer', type__label: '客户', tags: ['vip'], tags__label: ['重要客户'] });
      // Each label sits right after its value.
      expect(Object.keys(acme)).toEqual(['id', 'name', 'type', 'type__label', 'tags', 'tags__label', 'founded']);
      expect(payload.records.find((r: Record<string, unknown>) => r.id === 'c2')).toMatchObject({ tags__label: ['重要客户', '新客户'] });
      const initech = payload.records.find((r: Record<string, unknown>) => r.id === 'c3');
      expect(initech).not.toHaveProperty('type__label');
      expect(initech).not.toHaveProperty('tags__label');
      expect(payload.source.line.startsWith('来源：公司（smoke_company）')).toBe(true);
    });

    it(`${door} door, an English caller: the line reads as before, and the labels are the declared ones`, async () => {
      const { payload } = await callTool(make('en'), 'aggregate_records', {
        objectName: CO,
        groupBy: ['type'],
        aggregations: [{ function: 'count', alias: 'n' }],
      });
      expect(payload.source.line.startsWith('Source: Companies (smoke_company)')).toBe(true);
      expect(payload.source.line).toContain('grouped by Type');
      expect(payload.rows.find((r: Record<string, unknown>) => r.type === 'customer')).toMatchObject({ type__label: 'Customer' });
    });
  }

  it('an aliased key is labelled under its alias; a date-bucketed key, and a member the row already carries, are left alone', async () => {
    const aliased = await callTool(httpCompanyDoor(['zh-CN'], CO_DEF, [{ kind: 'customer', n: 2 }]), 'aggregate_records', {
      objectName: CO,
      groupBy: [{ field: 'type', alias: 'kind' }],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(aliased.payload.rows).toEqual([{ kind: 'customer', kind__label: '客户', n: 2 }]);
    const bucketed = await callTool(httpCompanyDoor(['zh-CN'], CO_DEF, [{ founded: '2020', n: 1 }]), 'aggregate_records', {
      objectName: CO,
      groupBy: [{ field: 'founded', dateGranularity: 'year' }],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(bucketed.payload.rows).toEqual([{ founded: '2020', n: 1 }]);
    const own = await callTool(httpCompanyDoor(['zh-CN'], CO_DEF, [{ type: 'customer', type__label: 'theirs', n: 1 }]), 'aggregate_records', {
      objectName: CO,
      groupBy: ['type'],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(own.payload.rows).toEqual([{ type: 'customer', type__label: 'theirs', n: 1 }]);
  });

  it('an object that declares a field named <key>__label gets no label there, so no label is read as that field', async () => {
    const declared = { ...CO_DEF, fields: { ...CO_DEF.fields, type__label: { type: 'text', label: 'Type note' } } };
    const { payload } = await callTool(httpCompanyDoor(['en'], declared), 'aggregate_records', {
      objectName: CO,
      groupBy: ['type'],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(payload.rows.find((r: Record<string, unknown>) => r.type === 'customer')).toEqual({ type: 'customer', n: 1 });
  });

  it('a bridge with no localized member labels from the served definition, as the tools named things before', async () => {
    const bridge = httpCompanyDoor(['zh-CN']);
    delete (bridge as Partial<McpDataBridge>).localizedObjectDefinitionOf;
    const { payload } = await callTool(bridge, 'aggregate_records', {
      objectName: CO,
      groupBy: ['type'],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(payload.rows.find((r: Record<string, unknown>) => r.type === 'customer')).toMatchObject({ type__label: 'Customer' });
    expect(payload.source.line.startsWith('来源：Companies（smoke_company）')).toBe(true);
  });

  it('a localized read that throws never fails the answer: the served labels stand', async () => {
    const bridge = httpCompanyDoor(['zh-CN']);
    bridge.localizedObjectDefinitionOf = async () => { throw new Error('i18n down'); };
    const { isError, payload } = await callTool(bridge, 'query_records', { objectName: CO });
    expect(isError).toBe(false);
    expect(payload.records.find((r: Record<string, unknown>) => r.id === 'c1')).toMatchObject({ type__label: 'Customer' });
  });
});

/**
 * [#47750] The currency of an amount that has none of its own is the
 * organization's default one. Both read tools name it in `currencies` (by the
 * aggregate's alias, by the record's field) and in `source.line`, so a client
 * that quotes nothing but the line names it too. `null` says that the
 * organization has set none. A default that could not be read is neither.
 */
describe('query_records / aggregate_records — the organization\'s currency (#47750)', () => {
  const PAY = 'src_payment';
  const PAY_DEF = {
    name: PAY,
    label: 'Payment',
    fields: {
      title: { type: 'text', label: 'Title' },
      amount: { type: 'currency', label: 'Amount' },
      fee: { type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' } },
      billed: { type: 'currency', label: 'Billed', currencyConfig: { currencyMode: 'record', currencyField: 'code' } },
      net: { type: 'formula', returnType: 'currency', label: 'Net' },
      lines: {
        type: 'summary', label: 'Lines', currencyConfig: { currencyMode: 'dynamic' },
        summaryOperations: { object: 'src_line', field: 'amount', function: 'sum' },
      },
      undeclared: { type: 'summary', label: 'Undeclared', summaryOperations: { object: 'src_line', field: 'amount', function: 'sum' } },
      rate: { type: 'percent', label: 'Rate' },
      seats: { type: 'number', label: 'Seats' },
      code: { type: 'text', label: 'Code' },
      payer: { type: 'lookup', reference: 'src_payer', label: 'Payer' },
    },
  };
  type Organization = () => Promise<string | null | undefined>;
  const rowsOf = (row: Record<string, unknown>) => [{ id: 'p1', ...row }];

  /** Each door over one payment; `organization` is the door's own reading of the setting. */
  const PAY_DOORS = {
    HTTP: (row: Record<string, unknown>, organization?: Organization, locale?: string): McpDataBridge => ({
      ...httpDoor(locale ? [locale] : []).bridge,
      async listObjects() { return [{ name: PAY, label: 'Payment' }]; },
      async servedObjectDefinitionOf() { return PAY_DEF; },
      async query(object: string) { return { object, records: rowsOf(row), total: 1, hasMore: false }; },
      async aggregate() { return [row]; },
      async aggregateGroups() { return { rows: [row], totalGroups: 1 }; },
      ...(organization ? { organizationCurrency: organization } : {}),
    } as unknown as McpDataBridge),
    stdio: (row: Record<string, unknown>, organization?: Organization, locale?: string): McpDataBridge => createStdioDataBridge({
      engine: { find: async () => rowsOf(row), count: async () => 1, aggregate: async () => [row] } as unknown as IDataEngine,
      metadataService: { getObject: async (name: string) => (name === PAY ? PAY_DEF : undefined) } as unknown as IMetadataService,
      resolvePrincipal: async () => ({ userId: 'u1', isSystem: false, ...(locale ? { locale } : {}) }) as unknown as ExecutionContext,
      ...(organization ? { organizationCurrency: organization } : {}),
    }),
  };
  type Make = (typeof PAY_DOORS)['HTTP'];

  const SUMS = { objectName: PAY, aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'count', alias: 'n' }] };
  const sums = async (make: Make, organization?: Organization, locale?: string) =>
    (await callTool(make({ total: 30, n: 2 }, organization, locale), 'aggregate_records', SUMS)).payload;
  const page = async (make: Make, row: Record<string, unknown>, organization?: Organization, args: Record<string, unknown> = {}) =>
    (await callTool(make(row, organization), 'query_records', { objectName: PAY, ...args })).payload;

  for (const [door, make] of Object.entries(PAY_DOORS)) {
    it(`${door} door: both tools name the organization's currency, in the answer and in the line`, async () => {
      const read = vi.fn(async () => 'EUR');
      const aggregate = await sums(make, read);
      expect(aggregate.currencies).toEqual({ total: 'EUR' });
      expect(aggregate.source.line).toContain('EUR');
      const records = await page(make, { title: 'one', amount: 30 }, read);
      expect(records.currencies).toEqual({ amount: 'EUR' });
      expect(records.source.line).toContain('EUR');
      for (const { source } of [aggregate, records]) expect(ObjectQuerySourceSchema.safeParse(source).success).toBe(true);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it(`${door} door: none set is \`null\` and said in the line; a default that could not be read says nothing`, async () => {
      const silent = { aggregate: await sums(make), records: await page(make, { amount: 30 }) };
      const unset = { aggregate: await sums(make, async () => null), records: await page(make, { amount: 30 }, async () => null) };
      expect(unset.aggregate.currencies).toEqual({ total: null });
      expect(unset.records.currencies).toEqual({ amount: null });
      for (const tool of ['aggregate', 'records'] as const) {
        expect(silent[tool]).not.toHaveProperty('currencies');
        expect(unset[tool].source.line.length).toBeGreaterThan(silent[tool].source.line.length);
      }
      for (const organization of [async () => undefined, async () => { throw new Error('settings down'); }]) {
        expect(await sums(make, organization)).toEqual(silent.aggregate);
        expect(await page(make, { amount: 30 }, organization)).toEqual(silent.records);
      }
    });
  }

  it('every language of the line names the code, and says none is set in its own words', async () => {
    const unset = new Set<string>();
    for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja-JP']) {
      expect((await sums(PAY_DOORS.HTTP, async () => 'EUR', locale)).source.line, locale).toContain('EUR');
      unset.add((await sums(PAY_DOORS.HTTP, async () => null, locale)).source.line);
      const silent = (await sums(PAY_DOORS.HTTP, undefined, locale)).source.line;
      expect(unset, locale).not.toContain(silent);
    }
    expect(unset.size).toBe(4);
  });

  it('CONTROL — a count, a percentage, a number, a record-mode amount and an undeclared summary carry none, and the setting is not read', async () => {
    const read = vi.fn(async () => 'EUR');
    const { payload } = await callTool(PAY_DOORS.HTTP({ n: 1, k: 1, r: 5, s: 3, b: 7, u: 9, code: 'GBP' }, read), 'aggregate_records', {
      objectName: PAY,
      groupBy: ['code'],
      aggregations: [
        { function: 'count', alias: 'n' }, { function: 'count_distinct', field: 'amount', alias: 'k' },
        { function: 'avg', field: 'rate', alias: 'r' }, { function: 'sum', field: 'seats', alias: 's' },
        { function: 'sum', field: 'billed', alias: 'b' }, { function: 'sum', field: 'undeclared', alias: 'u' },
      ],
    });
    expect(payload).not.toHaveProperty('currencies');
    const records = await page(PAY_DOORS.HTTP, { title: 'one', rate: 5, seats: 3, billed: 7, code: 'GBP', undeclared: 9, amount: null }, read);
    expect(records).not.toHaveProperty('currencies');
    for (const { source } of [payload, records]) expect(source.line).not.toContain('EUR');
    expect(read).not.toHaveBeenCalled();
  });

  it('an amount with a fixed currency keeps its own, and the line says which amount is in which', async () => {
    const { payload } = await callTool(PAY_DOORS.HTTP({ total: 30, fees: 2 }, async () => 'EUR'), 'aggregate_records', {
      objectName: PAY,
      aggregations: [{ function: 'sum', field: 'amount', alias: 'total' }, { function: 'max', field: 'fee', alias: 'fees' }],
      orderBy: [{ field: 'total', order: 'desc' }],
    });
    expect(payload.currencies).toEqual({ total: 'EUR', fees: 'USD' });
    expect(payload.source.line).toMatch(/Amount\W+EUR\W.*Fee\W+USD\W/);
    const records = await page(PAY_DOORS.HTTP, { amount: 30, fee: 2, net: 28, lines: 30 }, async () => 'EUR');
    expect(records.currencies).toEqual({ amount: 'EUR', fee: 'USD', net: 'EUR', lines: 'EUR' });
    expect(records.source.line).toMatch(/EUR\W+Amount, Net, Lines\W.*USD\W+Fee\W/);
  });

  it('a page names its amounts where one statement would not hold for all of them', async () => {
    const alone = await page(PAY_DOORS.HTTP, { amount: 30 }, async () => 'EUR');
    expect(alone.source.line).not.toContain('Amount');
    // Beside an amount in each record's own currency.
    const mixed = await page(PAY_DOORS.HTTP, { amount: 30, billed: 7 }, async () => 'EUR');
    expect(mixed.currencies).toEqual({ amount: 'EUR' });
    expect(mixed.source.line).toMatch(/EUR\W+Amount\W/);
    expect(mixed.source.line).not.toContain('Billed');
  });
});

/**
 * [#48112] The line closes with whose records the figures cover, and its
 * budget never costs those words: without them everybody's sum reads as the
 * caller's own. Neither the closing words nor the ones for "none set" are
 * pinned here; both are read out of a short line of the same language.
 */
describe('composeObjectQuerySource — a long line keeps its closing words (#48112)', () => {
  const DEAL = 'crm_opportunity';
  const LABEL = 'Opportunities';
  const MONEY = ['Deal Value', 'Net Amount', 'Booked Amount', 'Discount', 'Tax Amount', 'Shipping', 'Margin', 'Commission'];
  const nameOf = (label: string) => label.toLowerCase().replace(' ', '_');
  const served = { object: LABEL, fields: new Map([...MONEY, 'Fee', 'Stage', 'Region'].map((l) => [nameOf(l), l])) };
  const lengthOf = (line: string) => Array.from(line).length;
  type Read = Parameters<typeof composeObjectQuerySource>[0];

  const sum = (label: string) => ({ function: 'sum' as const, field: nameOf(label), alias: nameOf(label) });
  const readOf = (amounts: number, extra: Partial<Read> = {}, mixed = false): Read => ({
    object: DEAL,
    aggregations: [
      ...(mixed ? [{ function: 'count' as const, alias: 'n' }, sum('Fee')] : []),
      ...MONEY.slice(0, amounts).map(sum),
    ],
    currencies: { ...(mixed ? { fee: 'USD' } : {}), ...Object.fromEntries(MONEY.slice(0, amounts).map((l) => [nameOf(l), null])) },
    ...extra,
  });
  const LONG_FILTER = { stage: { $in: Array.from({ length: 60 }, (_, i) => `stage-${i}`) } };
  const SHAPES: Record<string, Partial<Read>> = {
    plain: {},
    grouped: { groupBy: ['stage', { field: 'region' }] },
    filtered: { where: LONG_FILTER },
    everything: { where: LONG_FILTER, groupBy: ['stage', 'region'], orderBy: [{ field: 'deal_value', order: 'desc' }], limit: 5, records: 1200 },
  };

  for (const locale of ['en', 'zh-CN', 'zh-TW', 'ja-JP']) {
    const line = (read: Read, labels: Parameters<typeof composeObjectQuerySource>[1] = served) => {
      const block = composeObjectQuerySource(read, labels, [locale])!;
      expect(ObjectQuerySourceSchema.safeParse(block).success).toBe(true);
      return block.line;
    };
    const bare = line({ object: DEAL }, { fields: new Map() });
    const [lead, closing] = bare.split(DEAL) as [string, string];
    const notSet = line({ object: DEAL, amounts: [{ currency: null }] }, { fields: new Map() })
      .slice((lead + DEAL).length, -closing.length).replace(/^[;；、]\s*/, '');
    const opening = line({ object: DEAL }).slice(0, -closing.length);
    const timesNotSet = (text: string) => text.split(notSet).length - 1;

    for (const amounts of [4, 5, 8]) {
      for (const mixed of [false, true]) {
        for (const [shape, extra] of Object.entries(SHAPES)) {
          it(`${locale}: ${amounts} amounts${mixed ? ', a count and a USD amount' : ''}, ${shape}`, () => {
            const text = line(readOf(amounts, extra, mixed));
            expect(text.startsWith(opening)).toBe(true);
            expect(text.endsWith(closing)).toBe(true);
            expect(lengthOf(text)).toBeLessThanOrEqual(SOURCE_LINE_MAX);
            expect(timesNotSet(text)).toBe(1);
            // Anything left out is marked.
            if (mixed === false && !MONEY.slice(0, amounts).every((l) => text.includes(l))) expect(text).toContain('…');
          });
        }
      }
    }

    it(`${locale}: "none set" names its amounts only beside a measure it does not hold for`, () => {
      const all = line(readOf(4));
      for (const label of MONEY.slice(0, 4)) expect(all.split(label)).toHaveLength(2);
      const mixed = line(readOf(2, {}, true));
      const said = mixed.slice(mixed.indexOf(notSet), -closing.length);
      for (const label of ['Deal Value', 'Net Amount']) expect(said).toContain(label);
      expect(said).not.toContain('Fee');
      expect(mixed).toMatch(/Fee.{0,6}USD/);
      // One unset amount says it beside itself.
      const one = line({ ...readOf(1), aggregations: [sum('Deal Value'), { function: 'count', alias: 'n' }] });
      expect(one.indexOf(notSet)).toBeGreaterThan(one.indexOf('Deal Value'));
      expect(one.split('Deal Value')).toHaveLength(2);
    });

    it(`${locale}: the amounts of two functions on one field name that field once`, () => {
      const text = line({
        object: DEAL,
        aggregations: [{ function: 'count', alias: 'n' }, sum('Deal Value'), { function: 'avg', field: 'deal_value', alias: 'mean' }],
        currencies: { deal_value: null, mean: null },
      });
      expect(text.slice(text.indexOf(notSet)).split('Deal Value')).toHaveLength(2);
    });

    it(`${locale}: a label longer than the line costs the object, never the closing words`, () => {
      const many = { object: LABEL, fields: new Map(MONEY.map((l) => [nameOf(l), `${l} ${'x'.repeat(300)}`])) };
      const fields = line(readOf(8, SHAPES.everything), many);
      const object = line(readOf(8, SHAPES.everything), { object: '\u{1F4B0}'.repeat(400), fields: served.fields });
      const alone = line({ object: DEAL }, { object: 'y'.repeat(400), fields: new Map() });
      expect(fields.startsWith(opening)).toBe(true);
      for (const text of [fields, object, alone]) {
        expect(text.startsWith(lead)).toBe(true);
        expect(text.endsWith(closing)).toBe(true);
        expect(text).toContain('…');
        expect(lengthOf(text)).toBeLessThanOrEqual(SOURCE_LINE_MAX);
      }
    });
  }
});
