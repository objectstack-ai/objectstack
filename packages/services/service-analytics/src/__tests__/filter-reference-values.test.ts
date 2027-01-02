// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47764] The values a dataset filter compares a reference field with that are
 * the id of no record the caller can read: which values are judged, how many
 * reads that takes, and that a fault costs only the note. Over the live door
 * and the real security: `dataset-filter-by-record-name-47764` (dogfood).
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { withServedLabelTargets, type DimensionLabelDeps, type NotAnOptionRequest } from '../dimension-labels.js';
import { REFERENCE_VALUES_MAX, resolveFilterTokens } from '@objectstack/core';
import { answerReferenceValues, createReferenceValueReader } from '../filter-reference-values.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { AnalyticsService } from '../analytics-service.js';

const FIELDS: Record<string, Record<string, Record<string, unknown>>> = {
  expense: {
    unit: { type: 'lookup', reference: 'department' },
    payer: { type: 'lookup', reference: 'department' },
    owner: { type: 'user' },
    title: { type: 'text' },
    stage: { type: 'select', options: [{ value: 'open', label: 'Open' }] },
  },
  department: { name: { type: 'text' } },
  sys_user: { name: { type: 'text' }, home: { type: 'lookup', reference: 'department' } },
  legacy: { id: { type: 'number' }, name: { type: 'text' } },
  computed: { name: { type: 'formula' } },
};
const DEPARTMENTS = [{ id: 'd1', name: 'Sales' }, { id: 'd2', name: 'Twin' }, { id: 'd3', name: 'Twin' }];

type Aggregate = Parameters<typeof createReferenceValueReader>[0]['aggregate'];
/** An engine over `rows` that groups by what it is asked, as the real one answers. */
const engineOver = (rows: Array<Record<string, unknown>>) => vi.fn<Aggregate>(async (_target, { groupBy, aggregations, filter, context }) => {
  const resolved = <T>(one: T): T => resolveFilterTokens(one, { userId: context?.userId });
  const mark = Object.entries(resolved(aggregations.find(({ alias }) => alias === '_m')?.filter ?? {}));
  const [[column, { $in }]] = Object.entries(resolved(filter)) as Array<[string, { $in: unknown[] }]>;
  const groups = new Map<string, Record<string, unknown>>();
  for (const row of rows.filter((r) => $in.includes(r[column]))) {
    const key = JSON.stringify(groupBy.map((name) => row[name]));
    const group = groups.get(key) ?? { ...Object.fromEntries(groupBy.map((name) => [name, row[name]])), _c: 0, _m: 0 };
    groups.set(key, { ...group, _c: Number(group._c) + 1, _m: Number(group._m) + Number(mark.some(([name, value]) => row[name] === value)) });
  }
  return [...groups.values()];
});
type Warn = (message: string) => void;
const readerOver = (aggregate: Aggregate, warn: Warn = () => {}) => createReferenceValueReader({
  objectOf: (name) => ({ nameField: 'name', fields: FIELDS[name] as never }),
  assertScopeRunnable: () => {},
  aggregate,
  logger: { warn },
});
const refusal = () => Object.assign(new Error('not yours'), { code: 'PERMISSION_DENIED', status: 403 });

describe('[#47764] answerReferenceValues', () => {
  const judge = async (filter: unknown, {
    aggregate = engineOver(DEPARTMENTS),
    entries,
    mayTell = async () => true,
    serves = () => true,
    warn,
    context,
  }: {
    aggregate?: Aggregate; entries?: NotAnOptionRequest['entries']; mayTell?: (path: string) => Promise<boolean>;
    serves?: (target: string) => boolean; warn?: Warn; context?: { userId: string };
  } = {}) => {
    const request: NotAnOptionRequest = { filter, locale: 'en', entries };
    const deps = withServedLabelTargets({
      getObjectFields: (name) => FIELDS[name] as never,
      fetchRecordLabels: async () => new Map(),
      readReferenceValues: readerOver(aggregate, warn),
    } satisfies DimensionLabelDeps, serves);
    await answerReferenceValues(
      request,
      {
        baseObject: 'expense',
        dimensions: [{ name: 'department', field: 'owner.home' }, { name: 'title', field: 'unit' }],
        columnObjectOfField: (field) => (field.includes('.') ? 'sys_user' : 'expense'),
      },
      deps, undefined, context as never, mayTell, { warn },
    );
    return request.entries;
  };

  it('reads nothing for a filter that compares no reference field, nor for one that names no value', async () => {
    const aggregate = engineOver(DEPARTMENTS);
    // `title` is a field of the object, so the dimension of that name is not what the key reads.
    for (const filter of [undefined, { title: 'Sales' }, { stage: 'Open' }, { unit: null }, { unit: { name: 'Sales' } }, { unit: '{today}' }, { owner: '{current_org_id}' }]) {
      expect(await judge(filter, { aggregate }), JSON.stringify(filter)).toBeUndefined();
    }
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('asks each target once for all the fields that point at it, and reads names only when a value is no id', async () => {
    const aggregate = engineOver(DEPARTMENTS);
    expect(await judge({ unit: 'd1', payer: { $in: ['d2', 'd3'] }, department: 'd1' }, { aggregate })).toBeUndefined();
    expect(aggregate).toHaveBeenCalledTimes(1);
    expect(await judge({ unit: 'Sales', payer: { $in: ['d2', 'Twin', 'Sales'] }, department: 'x' }, { aggregate })).toEqual([
      { field: 'unit', values: [{ value: 'Sales', storedValue: 'd1' }], reference: 'department' },
      { field: 'payer', values: [{ value: 'Twin' }, { value: 'Sales', storedValue: 'd1' }], reference: 'department' },
      { field: 'department', values: [{ value: 'x' }], reference: 'department' },
    ]);
    // The ids, the names counted, the id of the one name that one record has.
    expect(aggregate).toHaveBeenCalledTimes(4);
    expect(aggregate.mock.calls[3][1].filter).toEqual({ name: { $in: ['Sales'] } });
  });

  it('[#48317] {current_user_id} is judged as the id it resolves to for this caller, and shown as sent', async () => {
    const context = { userId: 'usr_mei' };
    for (const rows of [DEPARTMENTS, [...DEPARTMENTS, { id: 'usr_mei', name: 'Mei' }]]) {
      const aggregate = engineOver(rows);
      const placeholder = await judge({ department: { $ne: '{current_user_id}' }, unit: 'd1' }, { aggregate, context });
      const written = await judge({ department: { $ne: 'usr_mei' }, unit: 'd1' }, { aggregate: engineOver(rows), context });
      expect(JSON.stringify(placeholder)).toBe(JSON.stringify(written)?.split('usr_mei').join('{current_user_id}'));
      expect(placeholder).toEqual(rows === DEPARTMENTS ? [{ field: 'department', values: [{ value: '{current_user_id}' }], reference: 'department' }] : undefined);
      expect(aggregate.mock.calls.length).toBeLessThanOrEqual(3);
    }
  });

  it('keeps the choice fields\' entries, ahead of its own', async () => {
    const choice = [{ field: 'stage', values: [{ value: 'Open', storedValue: 'open' }] }];
    expect((await judge({ stage: 'Open', unit: 'x' }, { entries: choice }))?.map((e) => e.field)).toEqual(['stage', 'unit']);
  });

  it('judges the first values up to the cap, in one read', async () => {
    const aggregate = engineOver([]);
    const values = Array.from({ length: REFERENCE_VALUES_MAX + 5 }, (_, i) => `v${i}`);
    expect((await judge({ unit: { $in: values } }, { aggregate }))?.[0].values).toHaveLength(REFERENCE_VALUES_MAX);
    expect(aggregate).toHaveBeenCalledTimes(2);
  });

  it('an object the caller may not read, or this door does not serve, says so of every value and is not named', async () => {
    const note = [{ field: 'unit', values: [{ value: 'd1' }, { value: 'Sales' }, { value: 'x' }] }];
    const filter = { unit: { $in: ['d1', 'Sales', 'x'] } };
    expect(await judge(filter, { aggregate: async () => { throw refusal(); } })).toEqual(note);
    const aggregate = engineOver(DEPARTMENTS);
    expect(await judge(filter, { aggregate, serves: () => false })).toEqual(note);
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('a field this caller may not be told of is not read and not named', async () => {
    const aggregate = engineOver(DEPARTMENTS);
    const mayTell = vi.fn(async () => false);
    expect(await judge({ department: 'Sales' }, { aggregate, mayTell })).toBeUndefined();
    expect(mayTell).toHaveBeenCalledWith('owner.home');
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('a read that fails is logged and leaves its own fields without a note, never with a made-up one', async () => {
    const warn = vi.fn();
    const departments = engineOver(DEPARTMENTS);
    const aggregate: Aggregate = async (target, input) => {
      if (target === 'sys_user') throw new Error('connection lost');
      return departments(target, input);
    };
    expect(await judge({ owner: 'nobody', unit: 'x' }, { aggregate, warn })).toEqual([{ field: 'unit', values: [{ value: 'x' }], reference: 'department' }]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
  });
});

describe('[#47764] createReferenceValueReader: the name is an offer, never the judgement', () => {
  const read = (aggregate: Aggregate, target: string, values: string[], scope?: Record<string, unknown>, warn?: Warn) =>
    readerOver(aggregate, warn)(target, values, scope, undefined);

  it('a name read that is refused or fails offers no id, and only the failure is logged', async () => {
    const warn = vi.fn();
    const failing = (error: Error): Aggregate => async (_target, { groupBy }) => {
      if (groupBy.includes('name')) throw error;
      return [];
    };
    expect(await read(failing(refusal()), 'department', ['Sales'], undefined, warn)).toEqual({ ids: new Set(), idByName: new Map() });
    expect(warn).not.toHaveBeenCalled();
    expect((await read(failing(new Error('down')), 'department', ['Sales'], undefined, warn)).idByName.size).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    // A title no read can filter by is not asked for.
    const aggregate = engineOver([]);
    await read(aggregate, 'computed', ['Sales']);
    expect(aggregate).toHaveBeenCalledTimes(1);
  });

  it('runs every read under the target\'s own scope', async () => {
    const aggregate = vi.fn<Aggregate>(async (_target, { groupBy }) => (groupBy[0] === 'name' ? [{ name: 'Sales', _c: 1 }] : []));
    const scope = { region: 'north' };
    await read(aggregate, 'department', ['Sales'], scope);
    expect(aggregate).toHaveBeenCalledTimes(3);
    for (const [, { filter }] of aggregate.mock.calls) expect(filter).toEqual({ $and: [expect.anything(), scope] });
  });

  it('a numeric key is asked only for the values that read as numbers', async () => {
    const aggregate = engineOver([{ id: 7, name: 'Seven' }]);
    const answer = await read(aggregate, 'legacy', ['7', 'Seven', '8']);
    expect(aggregate.mock.calls[0][1].filter).toEqual({ id: { $in: ['7', '8'] } });
    expect(answer.idByName).toEqual(new Map([['Seven', '7']]));
  });
});

describe('[#47764] the target\'s declared exposure is asked before it is read', () => {
  const ask = async (enable: Record<string, unknown> | (() => never) | undefined) => {
    const aggregate = engineOver(DEPARTMENTS);
    const names = async (object: string) => Object.keys(FIELDS[object]);
    const service = new AnalyticsService({
      queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
      executeAggregate: async () => [{ n: 0 }],
      getReadableFields: names,
      getQueryableFields: names,
      getObjectDeclaration: (name) => {
        if (name !== 'department') return { fields: FIELDS[name] };
        return { enable: typeof enable === 'function' ? enable() : enable, fields: FIELDS[name] };
      },
      labelResolver: {
        getObjectFields: (name) => FIELDS[name] as never,
        fetchRecordLabels: async () => new Map(),
        readReferenceValues: readerOver(aggregate),
      },
    });
    const dataset = { name: 'expenses', label: 'Expenses', object: 'expense', dimensions: [{ name: 'unit', field: 'unit' }], measures: [{ name: 'n', aggregate: 'count' }] };
    const runtimeFilter = { unit: { $in: ['d1', 'Sales', 'x'] } };
    const notAnOption: NotAnOptionRequest = { filter: runtimeFilter, locale: 'en' };
    await service.queryDataset(dataset as never, { measures: ['n'], runtimeFilter } as never, undefined, { notAnOption });
    return { entries: notAnOption.entries, readBy: aggregate.mock.calls.map(([, { groupBy }]) => groupBy.join()) };
  };

  it.each([
    ['apiEnabled: false, whatever the whitelist', { apiEnabled: false, apiMethods: ['get', 'list'] }],
    ['the deny-all whitelist', { apiMethods: [] }],
    ['a whitelist that grants list but not get', { apiMethods: ['list'] }],
    ['a declaration that cannot be read', () => { throw new Error('store unavailable'); }],
  ])('%s: the target is never read, no id is offered, and it is not named', async (_label, enable) => {
    expect(await ask(enable)).toEqual({
      entries: [{ field: 'unit', values: [{ value: 'd1' }, { value: 'Sales' }, { value: 'x' }] }],
      readBy: [],
    });
  });

  it('a whitelist that grants get but not list: the ids are judged, and no record is looked for by name', async () => {
    expect(await ask({ apiMethods: ['get'] })).toEqual({
      entries: [{ field: 'unit', values: [{ value: 'Sales' }, { value: 'x' }], reference: 'department' }],
      readBy: ['id'],
    });
  });

  it.each([['no enable block', undefined], ['get and list', { apiMethods: ['get', 'list'] }]])('CONTROL %s: the name offers the id', async (_label, enable) => {
    expect(await ask(enable)).toEqual({
      entries: [{ field: 'unit', values: [{ value: 'Sales', storedValue: 'd1' }, { value: 'x' }], reference: 'department' }],
      readBy: ['id', 'name', 'id,name'],
    });
  });
});

describe('[#47764] an external table with a numeric key, through the plugin\'s own reader', () => {
  const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } } as never;
  let engine: ObjectQL;
  let service: AnalyticsService;

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, schemaMode: 'external' } as never);
    engine = new ObjectQL({ logger: quiet });
    engine.registerDriver(driver as never, true);
    await engine.init();
    const objects = {
      os47764_parent: { id: { name: 'id', type: 'number' }, title: { name: 'title', type: 'text' } },
      os47764_line: { id: { name: 'id', type: 'number' }, parent: { name: 'parent', type: 'lookup', reference: 'os47764_parent' } },
    };
    for (const [name, fields] of Object.entries(objects)) {
      engine.registry.registerObject({ name, label: name, tenancy: { enabled: false }, external: { writable: true, remoteName: name }, fields } as never);
      await engine.syncObjectSchema(name);
    }
    await driver.execute('create table os47764_parent (id integer primary key, title varchar(50))');
    await driver.execute('create table os47764_line (id integer primary key, parent integer)');
    await driver.execute("insert into os47764_parent (id, title) values (7, 'North'), (8, 'South')");
    await driver.execute('insert into os47764_line (id, parent) values (1, 7), (2, 7), (3, 8)');
    const names = async (object: string) => Object.keys(objects[object as keyof typeof objects]);
    const security = { getReadFilter: async () => undefined, canReadObject: () => true, getReadableFields: names, getQueryableFields: names };
    const registered: Record<string, unknown> = { data: engine, security };
    await new AnalyticsServicePlugin({}).init({
      getService: (name: string) => registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    service = registered.analytics as AnalyticsService;
  });
  afterAll(async () => { await engine?.destroy(); });

  it('a name offers the key as text, a key given as a number or as text is a record', async () => {
    const dataset = {
      name: 'lines', label: 'Lines', object: 'os47764_line',
      dimensions: [{ name: 'parent', field: 'parent' }], measures: [{ name: 'n', aggregate: 'count' }],
    };
    const ask = async (runtimeFilter: Record<string, unknown>) => {
      const notAnOption: NotAnOptionRequest = { filter: runtimeFilter, locale: 'en' };
      const { rows } = await service.queryDataset(dataset as never, { measures: ['n'], runtimeFilter } as never, undefined, { notAnOption });
      return [Number(rows[0]?.n), notAnOption.entries];
    };
    expect(await ask({ parent: 'North' })).toEqual([0, [{ field: 'parent', values: [{ value: 'North', storedValue: '7' }], reference: 'os47764_parent' }]]);
    expect(await ask({ parent: 7 })).toEqual([2, []]);
    expect(await ask({ parent: '7' })).toEqual([2, []]);
  });
});
