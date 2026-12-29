// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `map` step gives an item's flow the row the item names, loaded in the
 * scope of everybody who supplied values to the run (`map-item-records.ts`,
 * `run-value-suppliers.ts`). Read here on the real engine and a parked-run
 * store; the rows and who may read them are the test's.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { STARTED_BY_KEY, OBJECT_NAMED_BY_REQUEST_KEY, suppliedBy, type ValueSupplier } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

type Row = Record<string, unknown> & { id: string };

const log = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } } as never;
const pluginContext = { logger: log, getService() { throw new Error('none'); } } as never;
const person = (userId: string): ValueSupplier => ({ kind: 'person', userId });

let store: InMemorySuspendedRunStore;
let engine: AutomationEngine;
/** The rows of `task`, and who is delivered each. */
let rows: Map<string, { row: Row; readers: string[] }>;
let closed: Set<string>;
/** Every read: the object, the ids and whom it was for. */
let reads: Array<{ object: string; ids: string[]; as: string }>;
/** What each item's flow was given. */
let given: Array<{ record: unknown; object: unknown; params: unknown }>;

/** The name a scope reads under in this test. */
function readerOf(scope: Record<string, any>): string {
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
      return ids.map((id) => rows.get(id)).filter((r) => r?.readers.includes(as)).map((r) => ({ ...r!.row }));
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

  it('is loaded with the whole list, in one read for each supplier', async () => {
    await start('batch', ['shared', 'anns', 'shared']);
    expect(reads).toEqual([{ object: 'task', ids: ['shared', 'anns'], as: 'ann' }]);
    expect(given).toHaveLength(3);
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

  it('is data where only the start request names the object', async () => {
    await start('unnamed', ['anns'], { userId: 'ann', object: 'task', [OBJECT_NAMED_BY_REQUEST_KEY]: true });
    expect(given).toEqual([{ record: undefined, object: undefined, params: {} }]);
    expect(reads).toEqual([]);
  });

  it('is a record of the object of the trigger that started the run', async () => {
    await start('unnamed', ['anns'], { userId: 'ann', object: 'task' });
    expect(given).toEqual([{ record: { id: 'anns', amount: 20 }, object: 'task', params: {} }]);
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

  it('an account that is closed reads nothing', async () => {
    closed.add('ann');
    expect((await start('batch', ['anns'])).error).toContain(refusal);
    expect(reads).toEqual([]);
  });

  it('the person\'s, also in a flow that runs as the system', async () => {
    for (const name of ['batch', 'one']) {
      const flow = (await engine.getFlow(name)) as Record<string, unknown>;
      engine.registerFlow(name, { ...flow, runAs: 'system' } as never);
    }
    expect((await start('batch', ['bens'])).error).toContain(refusal);
    expect((await start('batch', ['anns'])).success).toBe(true);
  });

  it.each([
    ['a schedule', { startedBySystem: true }],
    ['a trigger that says so', { [STARTED_BY_KEY]: { kind: 'system' } }],
    ['the system principal', { isSystem: true }],
  ])('nobody\'s, on the positive mark of %s: the items are taken as they are', async (_who, context) => {
    const result = await start('batch', [{ id: 'bens', amount: 1 }], context);
    expect(result.success, result.error).toBe(true);
    expect(given).toEqual([{ record: { id: 'bens', amount: 1 }, object: 'task', params: {} }]);
    expect(reads).toEqual([]);
  });

  it('a start that says neither who nor nobody starts no item', async () => {
    expect((await start('batch', ['anns'], {})).error).toContain('does not say who supplied its values');
    expect(given).toEqual([]);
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
