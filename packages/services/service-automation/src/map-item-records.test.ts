// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `map` step gives an item's flow the stored row the item names, where
 * everybody who supplied values to the run may read it (`map-item-records.ts`,
 * `run-value-suppliers.ts`). Read here on the real engine and a parked-run
 * store; the rows and who may read them are the test's.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { STARTED_BY_KEY, suppliedBy, type ValueSupplier } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';

type Row = Record<string, unknown> & { id: string };

const log = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } } as never;
const pluginContext = { logger: log, getService() { throw new Error('none'); } } as never;
const person = (userId: string): ValueSupplier => ({ kind: 'person', userId });

let store: InMemorySuspendedRunStore;
let engine: AutomationEngine;
/** The rows of `task`, and who is delivered each. */
let rows: Map<string, { row: Row; readers: string[] }>;
let closed: Set<string>;
/** Objects nobody holds a read grant on. */
let unreadable: Set<string>;
/** Every read: the object, the ids and whom it was for. */
let reads: Array<{ object: string; ids: string[]; as: string }>;
/** What each item's flow was given. */
let given: Array<{ record: unknown; object: unknown; params: unknown }>;

/** The name a scope reads under in this test. */
function readerOf(scope: Record<string, any>): string {
  if (scope.isSystem) return 'system';
  if (scope.principalKind === 'guest') return 'guest';
  if (scope.onBehalfOf) return `agent:${scope.onBehalfOf.userId}:${scope.permissions.join('+')}`;
  return scope.userId;
}

const chain = (name: string, nodes: any[], variables: any[] = []) => {
  const all = [{ id: 'start', type: 'start' }, ...nodes, { id: 'end', type: 'end' }];
  return {
    name, label: name, type: 'autolaunched', variables,
    nodes: all.map((n) => ({ label: n.id, ...n })),
    edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i]!.id, target: n.id })),
  } as never;
};
const ITEMS = [{ name: 'items', type: 'list', isInput: true }];
const each = (source = 'items', config: Record<string, unknown> = {}) =>
  ({ id: 'each', type: 'map', config: { collection: { dialect: 'cel', source }, flowName: 'one', itemObject: 'task', ...config } });

function boot(): AutomationEngine {
  const next = new AutomationEngine(log, store);
  registerMapNode(next, pluginContext);
  registerSubflowNode(next, pluginContext);
  next.registerNodeExecutor({
    type: 'see',
    async execute(_node, _variables, context: any) {
      given.push({ record: context.record, object: context.object, params: context.params });
      return { success: true };
    },
  });
  next.registerNodeExecutor({
    type: 'hold',
    descriptor: defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'hold', supportsPause: true, resumeAuthority: 'any' }),
    async execute() { return { success: true, suspend: true }; },
  });
  next.registerNodeExecutor({
    type: 'answer',
    async execute(_node, variables) { variables.set('picked', variables.get('hold.items')); return { success: true }; },
  });
  next.setUserGrantsResolver(async () => ({ positions: ['user'], permissions: ['sales'] }));
  next.setItemRecordReader({
    async read(object, ids, scope) {
      const as = readerOf(scope as never);
      reads.push({ object, ids: [...ids], as });
      if (unreadable.has(object)) throw Object.assign(new Error('no'), { code: 'PERMISSION_DENIED' });
      return object !== 'task' ? [] : ids.map((id) => rows.get(id)).filter((r) => r && (as === 'system' || r.readers.includes(as)))
        // `secret` is a field only a run as the system is delivered.
        .map(({ row: { secret, ...row } }: any) => (as === 'system' && secret ? { ...row, secret } : row));
    },
    accountIsOpen: async (userId) => !closed.has(userId),
  });
  next.registerFlow('one', chain('one', [{ id: 'see', type: 'see' }]));
  next.registerFlow('one_held', chain('one_held', [{ id: 'see', type: 'see' }, { id: 'hold', type: 'hold' }]));
  next.registerFlow('batch', chain('batch', [each()], ITEMS));
  next.registerFlow('batch_held', chain('batch_held', [each('items', { flowName: 'one_held' })], ITEMS));
  next.registerFlow('unnamed', chain('unnamed', [each('items', { itemObject: undefined })], ITEMS));
  next.registerFlow('asks_then_batch', chain('asks_then_batch', [
    { id: 'hold', type: 'hold' }, { id: 'answer', type: 'answer' }, each('picked'),
  ]));
  // A called run asks for the list; the run that called it maps it.
  next.registerFlow('asks', chain('asks', [{ id: 'hold', type: 'hold' }, { id: 'answer', type: 'answer' }],
    [{ name: 'picked', type: 'list', isOutput: true }]));
  next.registerFlow('calls_then_batch', chain('calls_then_batch', [
    { id: 'call', type: 'subflow', config: { flowName: 'asks', outputVariable: 'told' } }, each('told.picked'),
  ]));
  next.registerFlow('calls_batch', chain('calls_batch', [
    { id: 'call', type: 'subflow', config: { flowName: 'batch', input: { items: { dialect: 'cel', source: 'items' } } } },
  ], ITEMS));
  return next;
}

const start = (flow: string, ids: unknown[], context: Record<string, unknown> = { userId: 'ann' }) =>
  engine.execute(flow, { ...context, params: { items: ids.map((id) => (typeof id === 'string' ? { id } : id)) } } as never);
const parked = async (flow: string) => (await store.list()).find((run) => run.flowName === flow)!;
const refusal = 'a person who supplied values to this run cannot read, or that does not exist';

beforeEach(() => {
  store = new InMemorySuspendedRunStore();
  closed = new Set();
  unreadable = new Set();
  reads = [];
  given = [];
  rows = new Map([
    ['shared', { row: { id: 'shared', amount: 10 }, readers: ['ann', 'ben', 'guest', 'agent:ann:sales'] }],
    ['anns', { row: { id: 'anns', amount: 20 }, readers: ['ann'] }],
    ['bens', { row: { id: 'bens', amount: 30 }, readers: ['ben'] }],
  ]);
  engine = boot();
});

describe('an item that names a record', () => {
  it('gives its flow the stored row, whatever the item says about it', async () => {
    const result = await start('batch', [{ id: 'anns', amount: 9999, note: 'sent' }]);
    expect(result.success, result.error).toBe(true);
    expect(given).toEqual([{ record: { id: 'anns', amount: 20 }, object: 'task', params: {} }]);
  });

  it.each([['is hidden from the starter', 'bens'], ['does not exist', 'none']])(
    'that %s stops the step before any item starts, and is not named', async (_what, id) => {
      const result = await start('batch', ['anns', id]);
      expect(result.success).toBe(false);
      expect(result.error).toContain(refusal);
      expect(result.error).not.toContain(id);
      expect(given).toEqual([]);
    });

  it('gives one answer for a hidden row and an absent one', async () => {
    expect((await start('batch', ['bens'])).error).toBe((await start('batch', ['none'])).error);
  });

  it('may be named by a whole number, which is read as its text', async () => {
    rows.set('7', { row: { id: '7', amount: 7 }, readers: ['ann'] });
    expect((await start('batch', [{ id: 7 }, { id: 7n }, '7'])).success).toBe(true);
    expect(reads.map((r) => r.ids)).toEqual([['7']]);
    expect(given.map((g) => g.record)).toEqual(Array(3).fill({ id: '7', amount: 7 }));
    rows.get('7')!.readers = ['ben'];
    expect((await start('batch', [{ id: 7 }])).error).toContain(refusal);
  });

  it.each([['no value', null], ['an empty text', ''], ['an object', { id: 'anns' }], ['no finite number', NaN], ['a number with a fraction', 7.5], ['a number past the safe range', 2 ** 53], ['a truth value', true]])(
    'stops the step before any item starts where its id is %s, in every run', async (_what, id) => {
      for (const context of [undefined, { startedBySystem: true }]) {
        const result = await start('batch', ['anns', { id }], context);
        expect(result.error).toContain('neither text nor a whole number');
      }
      expect([given, reads]).toEqual([[], []]);
    });

  it('is loaded with the whole list, in one read for each supplier', async () => {
    await start('batch', ['shared', 'anns', 'shared']);
    expect(reads).toEqual([{ object: 'task', ids: ['shared', 'anns'], as: 'ann' }]);
    expect(given).toHaveLength(3);
  });

  it('may be the batch\'s own record, once for each value of a list', async () => {
    engine.registerFlow('batch', chain('batch', [each("items.map(n, {'id': record.id, 'name': n})", {
      input: { name: { dialect: 'cel', source: 'item.name' } },
    })], ITEMS));
    const result = await start('batch', [], { userId: 'ann', object: 'task', record: { id: 'anns' } });
    expect(result.success, result.error).toBe(true);
    const both = await engine.execute('batch', { userId: 'ann', object: 'task', record: { id: 'anns' }, params: { items: ['x', 'y'] } } as never);
    expect(both.success, both.error).toBe(true);
    expect(given).toEqual(['x', 'y'].map((name) => ({ record: { id: 'anns', amount: 20 }, object: 'task', params: { name } })));
  });

  it('is loaded again at its turn after a pause', async () => {
    const run = await start('batch_held', ['anns', 'shared']);
    expect(run.status, run.error).toBe('paused');
    rows.get('shared')!.row.amount = 11;
    expect((await engine.resume((await parked('one_held')).runId, {})).success).toBe(true);
    expect(given.map((g) => g.record)).toEqual([{ id: 'anns', amount: 20 }, { id: 'shared', amount: 11 }]);

    given = [];
    const next = await start('batch_held', ['anns', 'shared']);
    rows.get('shared')!.readers = ['ben'];
    const item = (await store.list()).find((r) => r.flowName === 'one_held' && (r.context as any).$parentRunId === next.runId)!;
    await engine.resume(item.runId, {});
    expect(given.map((g) => g.record)).toEqual([{ id: 'anns', amount: 20 }]);
  });

  it('stops the step where the step names an object the row is not in, and the step says which', async () => {
    const flow = chain('batch', [each('items', { itemObject: 'invoice' })], ITEMS);
    engine.registerFlow('batch', flow);
    const result = await start('batch', ['anns']);
    expect(result.error).toContain(refusal);
    expect(result.error).toContain("'invoice'");
    unreadable.add('invoice');
    expect((await start('batch', ['anns'])).error).toBe(result.error);
    expect(given).toEqual([]);
  });
});

describe('an item that is data', () => {
  const data = { record: undefined, object: undefined };
  /** A run of a trigger on a row of `task`, which the item's flow does not get. */
  const byTrigger = { userId: 'ann', object: 'task', record: { id: 'shared', amount: 10 }, previous: { id: 'shared', amount: 5 } };
  const maps = (config: Record<string, unknown>) =>
    engine.registerFlow('unnamed', chain('unnamed', [each('items', { itemObject: undefined, ...config })], ITEMS));

  it.each([
    ['the step names no object', byTrigger, { id: 'anns' }],
    ['the step names no object, in a run nobody supplied values to', { ...byTrigger, userId: undefined, startedBySystem: true }, { id: 'anns' }],
    ['the step names no object, in a run that says neither', { ...byTrigger, userId: undefined }, { id: 'anns' }],
    ['the item is a value', byTrigger, 'anns'],
  ])('starts its flow with no record, its caller\'s included: %s', async (_when, context, item) => {
    maps({ input: { name: 'n' } });
    const result = await engine.execute('unnamed', { ...context, params: { items: [item] } } as never);
    expect(result.success, result.error).toBe(true);
    expect(given).toEqual([{ ...data, params: { name: 'n' } }]);
    expect(reads).toEqual([]);
  });

  it('is an item with no id, also where the step names an object', async () => {
    expect((await engine.execute('batch', { ...byTrigger, params: { items: [{ name: 'n' }, 'anns'] } } as never)).success).toBe(true);
    expect(given).toEqual([{ ...data, params: {} }, { ...data, params: {} }]);
  });

  it.each([
    ['a start condition', { type: 'start', config: { condition: 'record.amount > 100' } }, []],
    ['a start condition on what the record was', { type: 'start', config: { condition: 'previous.amount > 100' } }, []],
    ['a decision', { type: 'start' }, [{ id: 'large', type: 'decision', config: { conditions: [{ label: 'large', expression: 'record.amount > 100' }] } }]],
    ['a value', { type: 'start' }, [{ id: 'set', type: 'assignment', config: { assignments: { v: { dialect: 'cel', source: 'record.amount' } } } }]],
  ])('faults the step where its flow reads a record: %s', async (_what, begin, nodes) => {
    registerLogicNodes(engine, pluginContext);
    const flow = chain('one', [...nodes, { id: 'see', type: 'see' }]) as any;
    engine.registerFlow('one', { ...flow, nodes: [{ id: 'start', label: 'start', ...begin }, ...flow.nodes.slice(1)] } as never);
    maps({});
    const result = await start('unnamed', ['anns'], byTrigger);
    expect(result.success, 'never read as a condition that does not hold').toBe(false);
    expect(result.error).toMatch(/record|previous|amount/);
    expect(given).toEqual([]);
  });

  it('faults an edge whose condition reads a record', async () => {
    const flow = chain('one', [{ id: 'see', type: 'see' }]) as any;
    flow.edges[0].condition = { dialect: 'cel', source: 'record.amount > 100' };
    engine.registerFlow('one', flow);
    maps({});
    expect((await start('unnamed', ['anns'], byTrigger)).success).toBe(false);
    expect(given).toEqual([]);
  });
});

describe('an item that is data and hands on its id, whose flow runs as the system', () => {
  const calls = (name: string, target: string) =>
    engine.registerFlow(name, chain(name, [{ id: 'sub', type: 'subflow', config: { flowName: target } }]));
  const maps = (flowName: string) =>
    engine.registerFlow('unnamed', chain('unnamed', [each('items', { itemObject: undefined, flowName, input: { row: { dialect: 'cel', source: 'item' } } })], ITEMS));
  beforeEach(() => {
    engine.registerFlow('as_system', { ...(chain('as_system', [{ id: 'see', type: 'see' }]) as object), runAs: 'system' } as never);
  });

  it.each([
    ['itself', () => maps('as_system')],
    ['in a flow it calls', () => { calls('outer', 'as_system'); maps('outer'); }],
    ['in a flow that one calls', () => { calls('inner', 'as_system'); calls('outer', 'inner'); maps('outer'); }],
    ['for all that can be told: a flow it calls is not there', () => { calls('outer', 'not_there'); maps('outer'); }],
  ])('fails the step before an item starts: %s', async (_where, arrange) => {
    arrange();
    const result = await start('unnamed', [{ ref: 'x' }, 'anns']);
    expect(result.error).toContain('Declare `itemObject`');
    expect(result.error).not.toContain('anns');
    expect([given, reads]).toEqual([[], []]);
  });

  it.each([['no value', null], ['an empty text', '']])('starts for %s, which names no record', async (_what, id) => {
    maps('as_system');
    expect((await start('unnamed', [{ id }])).success).toBe(true);
  });

  it.each([['a number', 7], ['an object', { of: 'anns' }]])(
    'fails the step whatever the id is: %s', async (_what, id) => {
      maps('as_system');
      expect((await start('unnamed', [{ id }])).error).toContain('Declare `itemObject`');
      expect(given).toEqual([]);
    });

  it('goes on where no item carries an id, and in a run nobody supplied values to', async () => {
    maps('as_system');
    expect((await start('unnamed', [{ name: 'n' }])).success).toBe(true);
    expect((await start('unnamed', ['anns'], { startedBySystem: true })).success).toBe(true);
    expect(given).toHaveLength(2);
  });

  it.each([
    ['an agent', { userId: 'bot', onBehalfOf: { userId: 'ann' }, permissions: ['sales'], principalKind: 'agent' }],
    ['a guest', { principalKind: 'guest', positions: ['guest'] }],
    ['a guest whose write began it', { userId: 'ann', beganForGuest: true }],
  ])('fails the step for %s too', async (_who, context) => {
    calls('outer', 'as_system');
    maps('outer');
    expect((await start('unnamed', ['anns'], context)).error).toContain('Declare `itemObject`');
    expect(given).toEqual([]);
  });

  it('is asked to the end where the flows it calls call each other', async () => {
    calls('one_way', 'back');
    calls('back', 'one_way');
    maps('one_way');
    expect((await start('unnamed', ['anns'])).error).not.toContain('itemObject');
  });
});

describe('whose scope the rows are read in', () => {
  it.each([
    ['a guest', { principalKind: 'guest', positions: ['guest'] }],
    ['an agent on its own limits', { userId: 'bot', onBehalfOf: { userId: 'ann' }, permissions: ['sales'], principalKind: 'agent' }],
  ])('%s', async (_who, context) => {
    expect((await start('batch', ['shared'], context)).success).toBe(true);
    expect((await start('batch', ['anns'], context)).error).toContain(refusal);
  });

  it('a person\'s and a guest\'s, in a run a person started on what a guest had sent', async () => {
    const both = { userId: 'ann', beganForGuest: true };
    expect((await start('batch', ['shared'], both)).success).toBe(true);
    expect((await start('batch', ['anns'], both)).error).toContain(refusal);
  });

  it('an account that is closed reads nothing', async () => {
    closed.add('ann');
    expect((await start('batch', ['anns'])).error).toContain(refusal);
    expect(reads).toEqual([]);
  });

  const asSystem = async (name: string) =>
    engine.registerFlow(name, { ...((await engine.getFlow(name)) as Record<string, unknown>), runAs: 'system' } as never);

  it('the person\'s, also where the item\'s flow runs as the system: only what the record shows is wider', async () => {
    rows.get('anns')!.row.secret = 's1';
    await start('batch', ['anns']);
    await asSystem('batch');
    await start('batch', ['anns']);
    expect(given.map((g) => g.record)).toEqual([{ id: 'anns', amount: 20 }, { id: 'anns', amount: 20 }]);
    given = [];
    reads = [];
    await asSystem('one');
    expect((await start('batch', ['bens'])).error).toContain(refusal);
    expect(reads.map((r) => r.as)).toEqual(['ann']);
    expect((await start('batch', ['anns'])).success).toBe(true);
    expect(given.map((g) => g.record)).toEqual([{ id: 'anns', amount: 20, secret: 's1' }]);
  });

  it.each([
    ['a schedule', { startedBySystem: true }],
    ['a trigger that says so', { [STARTED_BY_KEY]: { kind: 'system' } }],
    ['the system principal', { isSystem: true }],
  ])('the system\'s, on the positive mark of %s: the record is the stored row there too', async (_who, context) => {
    const result = await start('batch', [{ id: 'bens', amount: 1 }], context);
    expect(result.success, result.error).toBe(true);
    expect(given).toEqual([{ record: { id: 'bens', amount: 30 }, object: 'task', params: {} }]);
    expect(reads).toEqual([{ object: 'task', ids: ['bens'], as: 'system' }]);
    expect((await start('batch', ['none'], context)).error).toContain("a record of 'task' that this run cannot read, or that does not exist");
  });

  it.each([['says neither who nor nobody', {}], ['is elevated and names a kind of principal, and nobody', { isSystem: true, principalKind: 'agent' }]])(
    'a start that %s starts no item', async (_what, context) => {
    expect((await start('batch', ['anns'], context)).error).toContain('does not say who supplied its values');
    expect(given).toEqual([]);
  });

  it('the starter\'s, whatever list of suppliers the start hands in', async () => {
    const handed = { userId: 'ann', $valueSuppliers: [{ kind: 'system' }] };
    expect((await start('batch', ['bens'], handed)).error).toContain(refusal);
    expect((await start('batch', ['anns'], handed)).success).toBe(true);
  });

  it('a list with no record in it asks nobody', async () => {
    expect((await start('batch', ['plain', 7].map((name) => ({ name })), {})).success).toBe(true);
    expect(reads).toEqual([]);
  });

  it('a read that fails starts no item, and does not say the row is missing', async () => {
    engine.setItemRecordReader({ read: async () => { throw new Error('down'); }, accountIsOpen: async () => true });
    const result = await start('batch', ['anns']);
    expect(result.error).toContain('could not be read');
    expect(result.error).not.toContain('down');
    expect(given).toEqual([]);
  });

  it('a list handed to a called flow is read for the starter there', async () => {
    expect((await start('calls_batch', ['anns'])).success).toBe(true);
    expect((await start('calls_batch', ['bens'])).error).toContain(refusal);
  });
});

describe('values that arrive while the run is under way', () => {
  const sends = (ids: string[], who?: ValueSupplier[]) => {
    const signal = { output: { items: ids.map((id) => ({ id })) } };
    return who ? suppliedBy(signal, who) : signal;
  };

  it.each([
    ['both read the row', 'shared', true],
    ['only the starter does', 'anns', false],
    ['only the sender does', 'bens', false],
  ])('of two suppliers, %s', async (_what, id, passes) => {
    const run = await start('asks_then_batch', []);
    // On another engine: the list of suppliers is kept with the run.
    engine = boot();
    const result = await engine.resume(run.runId!, sends([id], [person('ben')]));
    expect(result.success, result.error).toBe(passes);
    expect(given).toHaveLength(passes ? 1 : 0);
  });

  it('are given as the starter reads the row, where the sender reads it too', async () => {
    engine.setItemRecordReader({
      read: async (_object, ids, scope) => ids.map((id) => ({ id, readBy: readerOf(scope as never) })),
      accountIsOpen: async () => true,
    });
    const run = await start('asks_then_batch', []);
    await engine.resume(run.runId!, sends(['shared'], [person('ben')]));
    expect(given.map((g) => g.record)).toEqual([{ id: 'shared', readBy: 'ann' }]);
  });

  it.each([['bens', 1], ['anns', 0]])('in a run a schedule started, by the one who sent them: %s', async (id, started) => {
    const run = await start('asks_then_batch', [], { startedBySystem: true });
    await engine.resume(run.runId!, sends([id as string], [person('ben')]));
    expect(given).toHaveLength(started as number);
  });

  it.each([['shared', 1], ['anns', 0]])('sent before the flow that maps them was called: %s', async (id, started) => {
    engine.registerFlow('asks_then_calls', chain('asks_then_calls', [
      { id: 'hold', type: 'hold' }, { id: 'answer', type: 'answer' },
      { id: 'call', type: 'subflow', config: { flowName: 'batch', input: { items: { dialect: 'cel', source: 'picked' } } } },
    ]));
    const run = await start('asks_then_calls', []);
    await engine.resume(run.runId!, sends([id as string], [person('ben')]));
    expect(given).toHaveLength(started as number);
  });

  it('sent by nobody the door names, start no item', async () => {
    const run = await start('asks_then_batch', []);
    expect((await engine.resume(run.runId!, sends(['shared']))).error).toContain('does not say who supplied its values');
  });

  it('that are none add nobody', async () => {
    const run = await start('batch_held', ['anns', 'anns']);
    expect(run.status).toBe('paused');
    await engine.resume((await parked('one_held')).runId, {});
    expect(given).toHaveLength(2);
  });

  it.each([['shared', 1], ['anns', 0], ['bens', 0]])(
    'supplied in a called run and mapped by its caller: %s', async (id, started) => {
      await start('calls_then_batch', []);
      await engine.resume((await parked('asks')).runId, sends([id as string], [person('ben')]));
      expect(given).toHaveLength(started as number);
    });

  it.each([
    ['refused where the name is the engine\'s', { $record: { id: 'bens' } }, ['anns']],
    ['kept under the step where it is a field\'s', { record: { id: 'bens' }, object: 'other' }, ['anns', 'shared']],
  ])('cannot put a record in place of the row: %s', async (_what, output, seen) => {
    await start('batch_held', ['anns', 'shared']);
    await engine.resume((await parked('one_held')).runId, suppliedBy({ output }, [person('ann')]));
    expect(given.map((g) => [(g.record as Row).id, g.object])).toEqual(seen.map((id) => [id, 'task']));
  });
});

describe('a run parked before runs kept who supplied their values', () => {
  /** The stored run as an earlier version left it. */
  const forget = async (flow: string, also: Record<string, unknown> = {}) => {
    const run = await parked(flow);
    const context = { ...(run.context as Record<string, unknown>), ...also };
    delete context.$valueSuppliers;
    await store.save({ ...run, context } as never);
    engine = boot();
    return run.runId;
  };

  it('is judged by its starter and by who resumes it now', async () => {
    for (const [id, started] of [['shared', 1], ['bens', 0]] as const) {
      given = [];
      await start('asks_then_batch', []);
      const runId = await forget('asks_then_batch');
      await engine.resume(runId, suppliedBy({ output: { items: [{ id }] } }, [person('ben')]));
      expect(given).toHaveLength(started);
    }
  });

  it('starts no item where its record does not tell who has resumed it', async () => {
    await start('asks_then_batch', []);
    const runId = await forget('asks_then_batch', { triggerUserId: 'cat' });
    const result = await engine.resume(runId, suppliedBy({ output: { items: [{ id: 'shared' }] } }, [person('ben')]));
    expect(result.error).toContain('does not say who supplied its values');
    expect(given).toEqual([]);
  });
});
