// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43735] The engine hands a driver the declared codes of each single-choice
 * field a read sorts by (`option-order.ts`), so `find` and `findOne` answer in
 * the order of the dropdown, whoever asked and whoever wrote the sort.
 *
 * A recording driver shows what a driver is handed. What each driver makes of
 * the codes is pinned in its own package, and the whole read, from the data
 * API to the rows, in `@objectstack/runtime`'s
 * `option-order-real-driver.integration.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { LATEST_PER } from './latest-per.js';
import { OPTION_ORDER_DIRECTIVE, withDeclaredOptionOrder } from './option-order.js';

const options = (...values: string[]) => values.map((value) => ({ label: value.toUpperCase(), value }));
const PRIORITY = ['low', 'normal', 'high'];

const TICKET = {
  name: 'oo_ticket',
  label: 'Ticket',
  fields: {
    title: { name: 'title', type: 'text' },
    priority: { name: 'priority', type: 'select', options: options(...PRIORITY) },
    channel: { name: 'channel', type: 'radio', options: options('phone', 'email', 'chat') },
    severity: { name: 'severity', type: 'select', picklist: 'oo_severity' },
    labels: { name: 'labels', type: 'select', multiple: true, options: options('b', 'a') },
  },
};
const PACKAGE = {
  id: 'com.test.option.order',
  name: 'option-order',
  picklists: [{ name: 'oo_severity', label: 'Severity', options: options('minor', 'major', 'critical') }],
  picklistExtensions: [{ extend: 'oo_severity', options: options('blocker') }],
  objects: [TICKET],
};

const SYSTEM = { context: { isSystem: true } } as const;

type Handed = { verb: string; orderBy: unknown; codes: unknown };

/** A driver that answers no rows and keeps what it was handed. */
async function recordingEngine(): Promise<{ engine: ObjectQL; handed: Handed[] }> {
  const handed: Handed[] = [];
  const keep = (verb: string, ast: { orderBy?: unknown }) => {
    const codes = (ast as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE];
    handed.push({ verb, orderBy: ast.orderBy, codes: codes instanceof Map ? Object.fromEntries(codes) : codes });
  };
  const engine = new ObjectQL();
  engine.registerDriver({
    name: 'com.objectstack.driver.sql', version: '0.0.0', supports: { readableIdsLeaf: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(_object: string, ast: { orderBy?: unknown }) { keep('find', ast); return []; },
    async findOne(_object: string, ast: { orderBy?: unknown }) { keep('findOne', ast); return null; },
    async count() { return 0; },
    async create(_object: string, data: object) { return data; },
    async update() { return null; }, async delete() { return true; },
    async beginTransaction() { return {}; }, async commit() {}, async rollback() {},
  } as never, true);
  engine.registerApp(PACKAGE as never);
  await engine.init();
  handed.length = 0;
  return { engine, handed };
}

describe('[#43735] what the engine hands a driver', () => {
  it('the declared codes of each sorted select, radio and shared-picklist field', async () => {
    const { engine, handed } = await recordingEngine();
    const orderBy = [
      { field: 'priority', order: 'desc' as const }, { field: 'channel', order: 'asc' as const },
      { field: 'severity', order: 'asc' as const }, { field: 'title', order: 'asc' as const },
    ];
    await engine.find(TICKET.name, { orderBy, ...SYSTEM });
    expect(handed).toEqual([{
      verb: 'find',
      orderBy,
      codes: { priority: PRIORITY, channel: ['phone', 'email', 'chat'], severity: ['minor', 'major', 'critical', 'blocker'] },
    }]);
  });

  it('on findOne as on find', async () => {
    const { engine, handed } = await recordingEngine();
    await engine.findOne(TICKET.name, { where: { title: 'x' }, orderBy: [{ field: 'priority', order: 'asc' }], ...SYSTEM });
    expect(handed.map(({ verb, codes }) => ({ verb, codes }))).toEqual([{ verb: 'findOne', codes: { priority: PRIORITY } }]);
  });

  it('for a sort a beforeFind hook wrote', async () => {
    const { engine, handed } = await recordingEngine();
    engine.registerHook('beforeFind', async (ctx) => {
      (ctx.input as { ast: { orderBy: unknown } }).ast.orderBy = [{ field: 'priority', order: 'asc' }];
    }, { object: TICKET.name });
    await engine.find(TICKET.name, SYSTEM);
    expect(handed[0].codes).toEqual({ priority: PRIORITY });
  });

  it('for the order that picks each group\'s row in a latest-per read', async () => {
    const { engine, handed } = await recordingEngine();
    await engine.find(TICKET.name, SYSTEM, {
      [LATEST_PER]: { by: ['title'], orderBy: [{ field: 'priority', order: 'desc' }] },
    } as never);
    expect(handed.map(({ orderBy, codes }) => ({ orderBy, codes }))).toEqual([{ orderBy: undefined, codes: { priority: PRIORITY } }]);
  });

  it('nothing for a sort by other fields, by a multi-value choice, or for no sort', async () => {
    const { engine, handed } = await recordingEngine();
    await engine.find(TICKET.name, { orderBy: [{ field: 'title', order: 'asc' }], ...SYSTEM });
    await engine.find(TICKET.name, { orderBy: [{ field: 'labels', order: 'asc' }], ...SYSTEM });
    await engine.find(TICKET.name, { where: { priority: 'low' }, ...SYSTEM });
    expect(handed.map(({ codes }) => codes)).toEqual([undefined, undefined, undefined]);
  });
});

describe('[#43735] withDeclaredOptionOrder', () => {
  const sorted = { orderBy: [{ field: 'state', order: 'asc' }] };
  it.each([
    ['no schema', undefined],
    ['a field the object does not declare', { fields: {} }],
    ['a select with no options', { fields: { state: { type: 'select' } } }],
    ['a select with an empty list', { fields: { state: { type: 'select', options: [] } } }],
  ])('%s: the query itself, untouched', (_what, schema) => {
    expect(withDeclaredOptionOrder(sorted, schema)).toBe(sorted);
  });

  it('codes are handed down as text, the form a stored value is matched in', () => {
    const query = withDeclaredOptionOrder(sorted, { fields: { state: { type: 'select', options: [{ value: 2 }, { value: true }] } } });
    expect((query as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE]).toEqual(new Map([['state', ['2', 'true']]]));
  });
});
