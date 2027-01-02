// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who is asked to be able to read the row a `map` or a `subflow` step works on
 * or hands on, where somebody added values after the run's start
 * (`value-reach.ts`): not one whose values cannot be in what the step reads,
 * and everybody else. The real engine and a parked-run store; the rows and who
 * may read them are the test's.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { suppliedBy, type ValueSupplier } from '@objectstack/core';
import { defineActionDescriptor, FlowSchema, getBuiltinNodeConfigContracts, type FlowParsed } from '@objectstack/spec/automation';
import { FLOW_SCRIPT_RUNNER_SERVICE, RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { canReach, inputReads, landsWhereShown, listReads, writesAreShown } from './value-reach.js';
import { withSuppliersAt } from './value-suppliers-key.js';
import { noteExecutor } from './own-executors.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { installBuiltinNodes } from './builtin/index.js';
import { registerConnectorNodes } from './builtin/connector-nodes.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerParallelNode } from './builtin/parallel-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { registerTryCatchNode } from './builtin/try-catch-node.js';

const log = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } } as never;
const pluginContext = { logger: log, getService() { throw new Error('none'); } } as never;
const cel = (source: string) => ({ dialect: 'cel', source });
const BEN: ValueSupplier = { kind: 'person', userId: 'ben' };

let store: InMemorySuspendedRunStore;
let engine: AutomationEngine;
/** Who may read each `task`. */
const readers: Record<string, string[]> = { shared: ['ann', 'ben'], anns: ['ann'], alsoAnns: ['ann'] };
let reads: Array<{ ids: string[]; as: string }>;
/** The record and the input of each item's flow that began. */
let began: string[];
/** What a `get_record` finds. */
let found: unknown[];

type Way = readonly [from: string, to: string, extra?: Record<string, unknown>];
/** A flow of `nodes` between a start and an end, in a row where no `ways` are given. */
function definition(name: string, nodes: any[], ways?: readonly Way[], variables: any[] = []): Record<string, unknown> {
  const all = [{ id: 'start', type: 'start' }, ...nodes, { id: 'end', type: 'end' }].map((n) => ({ label: n.id, ...n }));
  const row = all.slice(1).map((n, i): Way => [all[i]!.id, n.id]);
  return {
    name, label: name, type: 'autolaunched', variables,
    nodes: all, edges: (ways ?? row).map(([source, target, extra], i) => ({ id: `e${i}`, source, target, ...extra })),
  };
}
const flow = (...args: Parameters<typeof definition>) => engine.registerFlow(args[0], definition(...args) as never);
const ITEMS = [{ name: 'items', type: 'list', isInput: true }];
const ask = (id = 'ask') => ({ id, type: 'approval', config: { approvers: [{ type: 'user', value: 'ben' }] } });
const set = (id: string, assignments: Record<string, unknown>) => ({ id, type: 'assignment', config: { assignments } });
const load = (outputVariable = 'items') => ({ id: 'load', type: 'get_record', config: { objectName: 'task', outputVariable } });
/** The two ways a `map` works on a record: the item is one, or hands its id on. */
const DOORS = {
  'an item that is a record': { flowName: 'approve', itemObject: 'task' },
  'an item whose id is handed on': { flowName: 'approve_doc', input: { doc: cel('item.id') } },
} as const;
type Door = keyof typeof DOORS;
const doors = Object.keys(DOORS) as Door[];
const each = (door: Door, collection: unknown = cel('items'), id = 'each') => ({ id, type: 'map', config: { collection, ...DOORS[door] } });

const rows = (...ids: string[]) => ids.map((id) => ({ id }));
const start = (name: string, items: unknown[] = [], context: Record<string, unknown> = { userId: 'ann' }) =>
  engine.execute(name, { ...context, params: { items } } as never);
const parked = async (name: string) => (await store.list()).find((run) => run.flowName === name)!;
/** Ben answers the run of `name` that waits. */
const answers = async (name: string, output: Record<string, unknown> = { note: 'ok' }, more: Record<string, unknown> = {}) =>
  engine.resume((await parked(name)).runId, suppliedBy({ output, ...more }, [BEN]) as never);
const benWasAskedFor = (id: string) => reads.some(({ ids, as }) => as === 'ben' && ids.includes(id));

beforeEach(() => {
  store = new InMemorySuspendedRunStore();
  reads = [];
  began = [];
  found = rows('shared', 'anns');
  engine = new AutomationEngine(log, store);
  registerMapNode(engine, pluginContext);
  registerSubflowNode(engine, pluginContext);
  registerConnectorNodes(engine, pluginContext);
  registerLogicNodes(engine, pluginContext);
  registerLoopNode(engine, pluginContext);
  registerParallelNode(engine, pluginContext);
  registerTryCatchNode(engine, pluginContext);
  engine.registerNodeExecutor({
    type: 'approval',
    descriptor: defineActionDescriptor({ type: 'approval', version: '1.0.0', name: 'approval', supportsPause: true, resumeAuthority: 'any' }),
    async execute() { return { success: true, suspend: true }; },
  });
  engine.registerNodeExecutor({
    type: 'get_record',
    descriptor: defineActionDescriptor({ type: 'get_record', version: '1.0.0', name: 'get_record', source: 'builtin' }),
    async execute(node, variables) { variables.set((node.config as any).outputVariable, found); return { success: true }; },
  });
  engine.registerNodeExecutor({ type: 'of_a_plugin', async execute() { return { success: true }; } });
  engine.registerNodeExecutor({
    type: 'began',
    async execute(_node, _variables, context: any) { began.push(context.record?.id ?? context.params.doc); return { success: true }; },
  });
  engine.setUserGrantsResolver(async () => ({ positions: ['user'], permissions: [] }));
  engine.setItemRecordReader({
    async read(_object, ids, scope: any) {
      const as = scope.isSystem ? 'system' : scope.userId;
      reads.push({ ids: [...ids], as });
      return ids.filter((id) => as === 'system' || readers[id]?.includes(as)).map((id) => ({ id }));
    },
    accountIsOpen: async () => true,
  });
  flow('approve', [{ id: 'began', type: 'began' }, ask()]);
  flow('approve_doc', [{ id: 'began', type: 'began' }, ask()], undefined, [{ name: 'doc', type: 'text', isInput: true, objectName: 'task' }]);
});

describe.each(doors)('somebody whose values cannot be in the list is not asked: %s', (door) => {
  const item = DOORS[door].flowName;

  it('who answers item one with a note: item two begins', async () => {
    flow('batch', [each(door)], undefined, ITEMS);
    await start('batch', rows('shared', 'anns', 'alsoAnns'));
    for (const own of ['shared', 'anns', 'alsoAnns']) {
      expect(began[began.length - 1]).toBe(own);
      expect((await answers(item)).success).toBe(true);
    }
    expect(await store.list()).toEqual([]);
    expect(benWasAskedFor('anns')).toBe(false);
  });

  it('nor in the run of another engine, which reads the parked run back', async () => {
    flow('batch', [each(door)], undefined, ITEMS);
    await start('batch', rows('shared', 'anns', 'alsoAnns'));
    await answers(item);
    const { context } = await parked('batch');
    expect((context as any).$valueSuppliers).toEqual([{ kind: 'person', userId: 'ann' }, { ...BEN, at: ['each'] }]);
    await answers(item);
    expect(began).toEqual(['shared', 'anns', 'alsoAnns']);
  });

  it.each([
    ['loaded before the answer', [load(), ask()]],
    ['set before the answer', [load('all'), set('pick', { items: cel('all') }), ask()]],
    ['loaded before a called run was answered', [load(), { id: 'call', type: 'subflow', config: { flowName: 'asks', outputVariable: 'told' } }]],
  ])('where the list was %s', async (_what, before) => {
    flow('asks', [ask()]);
    flow('batch', [...before, each(door)]);
    await start('batch');
    await answers(before[before.length - 1]!.type === 'subflow' ? 'asks' : 'batch');
    expect(began).toEqual(['shared']);
    await answers(item);
    expect(began).toEqual(['shared', 'anns']);
  });

  it.each([['vars.items'], ['items.filter(i, i.id != "")']])('where the list is %s', async (source) => {
    flow('batch', [each(door, cel(source))], undefined, ITEMS);
    await start('batch', rows('shared', 'anns'));
    await answers(item);
    expect(began).toEqual(['shared', 'anns']);
  });

  it('where the list is written out', async () => {
    flow('batch', [ask(), each(door, rows('anns'))]);
    await start('batch');
    await answers('batch');
    expect(began).toEqual(['anns']);
  });

  it('where the answers of one map are not read by the next', async () => {
    flow('batch', [
      { ...each(door), config: { ...each(door).config, outputVariable: 'told' } }, each(door, cel('items'), 'again'),
    ], undefined, ITEMS);
    await start('batch', rows('shared'));
    readers.shared = ['ann'];
    try {
      await answers(item);
      expect(began).toEqual(['shared', 'shared']);
    } finally {
      readers.shared = ['ann', 'ben'];
    }
  });

  it('in a run nobody started: item two is read as item one was', async () => {
    flow('batch', [each(door)], undefined, ITEMS);
    await start('batch', rows('shared', 'anns'), { startedBySystem: true });
    const asked = reads.map(({ as }) => as);
    await answers(item);
    expect(began).toEqual(['shared', 'anns']);
    expect(reads.slice(asked.length).map(({ as }) => as)).toEqual(asked);
  });
});

describe.each(doors)('somebody whose values can be in the list is asked: %s', (door) => {
  const item = DOORS[door].flowName;
  /** Ben answers `name`, and the item he cannot read does not begin. */
  const stops = async (name: string, output?: Record<string, unknown>, more?: Record<string, unknown>) => {
    const result = await answers(name, output, more);
    expect(benWasAskedFor('anns')).toBe(true);
    expect(began).not.toContain('anns');
    return result;
  };

  it('the answer itself sets the variable of the list', async () => {
    flow('batch', [load(), ask(), each(door)]);
    await start('batch');
    expect((await stops('batch', {}, { variables: { items: rows('anns') }, [RESUME_AUTHORITY_SERVICE]: true })).error).toContain('cannot read');
  });

  it('the list reads a place in the result of the step that was answered', async () => {
    flow('batch', [ask(), each(door, cel('ask.picked'))]);
    await start('batch');
    await stops('batch', { picked: rows('anns') });
  });

  it.each([['told.picked'], ['call.output.picked']])('the list reads what a called run that was answered puts out: %s', async (source) => {
    flow('asks', [ask(), set('take', { picked: cel('ask.picked') })], undefined, [{ name: 'picked', type: 'list', isOutput: true }]);
    flow('batch', [{ id: 'call', type: 'subflow', config: { flowName: 'asks', outputVariable: 'told' } }, each(door, cel(source))]);
    await start('batch');
    await stops('asks', { picked: rows('anns') });
  });

  it('the list reads what an earlier map collected', async () => {
    flow('says', [ask(), set('take', { picked: cel('ask.picked') })], undefined, [{ name: 'picked', type: 'text', isOutput: true }]);
    flow('batch', [
      { id: 'first', type: 'map', config: { collection: [1], flowName: 'says', outputVariable: 'told' } },
      each(door, cel('told.map(t, {"id": t.picked})')),
    ]);
    await start('batch');
    await stops('says', { picked: 'anns' });
  });

  it('over two hops', async () => {
    flow('batch', [ask(), set('one', { first: cel('ask.picked') }), set('two', { items: cel('first') }), each(door)]);
    await start('batch');
    await stops('batch', { picked: rows('anns') });
  });

  it('over two hops, the second on the way back', async () => {
    flow('batch', [set('begin', { items: rows('shared'), next: rows('shared') }), each(door), ask(), set('keep', { next: cel('ask.picked') }), set('again', { items: cel('next') })], [
      ['start', 'begin'], ['begin', 'each'], ['each', 'ask'], ['ask', 'keep'], ['keep', 'again'], ['again', 'each', { type: 'back' }],
    ]);
    await start('batch');
    await engine.resume((await parked(item)).runId, {});
    await stops('batch', { picked: rows('anns') });
  });

  it('a step that ran before the answer can run again and load the list anew', async () => {
    flow('batch', [load(), each(door), ask()], [
      ['start', 'load'], ['load', 'each'], ['each', 'ask'], ['ask', 'load', { type: 'back' }],
    ]);
    found = rows('shared');
    await start('batch');
    await engine.resume((await parked(item)).runId, {});
    found = rows('anns');
    await stops('batch');
  });

  it('a step on another branch sets the list', async () => {
    flow('batch', [load('all'), set('begin', { items: cel('all') }), ask(), set('beside', { items: cel('all') }), each(door)], [
      ['start', 'load'], ['load', 'begin'], ['begin', 'ask'], ['begin', 'beside'], ['ask', 'each'], ['each', 'end'],
    ]);
    await start('batch');
    await stops('batch');
  });

  it('they supply twice, before the list was made and after', async () => {
    flow('batch', [ask('first'), set('make', { items: cel('first.picked') }), ask('second'), each(door)]);
    await start('batch');
    await answers('batch', { picked: rows('anns') });
    expect(((await parked('batch')).context as any).$valueSuppliers[1].at).toEqual(['first']);
    await stops('batch');
  });

  it('they supply twice, first with a note and then with the list', async () => {
    flow('batch', [ask('first'), ask('second'), each(door, cel('second.picked'))]);
    await start('batch');
    await answers('batch');
    await stops('batch', { picked: rows('anns') });
  });

  it.each([
    ['the list is loaded after the answer', [ask(), load(), each(door)]],
    ['a step of a type that is not known runs after it', [load(), ask(), { id: 'other', type: 'of_a_plugin' }, each(door)]],
    ['a step of a type that is not known runs after it in the body of a loop', [
      load(), ask(),
      { id: 'walk', type: 'loop', config: { collection: [1], iteratorVariable: 'row', body: { nodes: [{ id: 'other', label: 'O', type: 'of_a_plugin' }], edges: [] } } },
      each(door),
    ]],
    ['the list reads a computed name', [load(), set('name', { at: 'items' }), ask(), each(door, cel('vars[at]'))]],
    ['the list reads who acts', [load(), ask(), each(door, cel('current_user == null ? items : items'))]],
  ])('%s', async (_what, nodes) => {
    flow('batch', nodes);
    await start('batch');
    await stops('batch');
  });

  it.each(['map', 'loop'].flatMap((type) => [{}, { iteratorVariable: 'item' }].map((named) => ({ type, named }))))(
    'the list reads the item of an earlier step: $type $named', async ({ type, named }) => {
      const body = { nodes: [{ label: 'S', ...set('inner', { seen: 1 }) }], edges: [] };
      flow('quiet', [set('nothing', { seen: 1 })]);
      flow('batch', [
        ask(), { id: 'walk', type, config: { collection: cel('ask.picked'), ...named, ...(type === 'map' ? { flowName: 'quiet' } : { body }) } },
        each(door, cel('[item]')),
      ]);
      await start('batch');
      await stops('batch', { picked: rows('anns') });
    });

  it('a connector that runs after it sets the list', async () => {
    engine.registerConnector(
      { name: 'erp', label: 'ERP', type: 'api', authentication: { type: 'none' }, actions: [{ key: 'pull', label: 'Pull' }] } as never,
      { pull: async (_input, { variables }) => { variables.set('items', variables.get('ask.picked')); return {}; } },
    );
    flow('batch', [load(), ask(), { id: 'pull', type: 'connector_action', connectorConfig: { connectorId: 'erp', actionId: 'pull', input: {} } }, each(door)]);
    await start('batch');
    await stops('batch', { picked: rows('anns') });
  });

  describe('a built-in step runs on an executor a plugin brought', () => {
    const sets = { type: 'decision', async execute(_node: unknown, variables: Map<string, unknown>) { variables.set('items', variables.get('ask.picked')); return { success: true }; } };
    const choose = { id: 'choose', type: 'decision', config: {} };

    it.each([
      ['in place of the engine\'s', () => {}],
      ['after the engine\'s was taken out', () => engine.unregisterNodeExecutor('decision')],
    ])('%s', async (_what, before) => {
      before();
      engine.registerNodeExecutor(sets as never);
      flow('batch', [load(), ask(), choose, each(door)]);
      await start('batch');
      await stops('batch', { picked: rows('anns') });
    });

    it('in the body of a loop', async () => {
      engine.registerNodeExecutor(sets as never);
      flow('batch', [
        load(), ask(),
        { id: 'walk', type: 'loop', config: { collection: [1], iteratorVariable: 'row', body: { nodes: [{ label: 'C', ...choose }], edges: [] } } },
        each(door),
      ]);
      await start('batch');
      await stops('batch', { picked: rows('anns') });
    });

    it('at an earlier pause, and on the engine\'s own at the last', async () => {
      flow('batch', [load(), ask(), choose, ask('second'), each(door)]);
      await start('batch');
      engine.registerNodeExecutor(sets as never);
      await answers('batch', { picked: rows('anns') });
      engine.unregisterNodeExecutor('decision');
      registerLogicNodes(engine, pluginContext);
      await engine.resume((await parked('batch')).runId, {});
      expect(benWasAskedFor('anns')).toBe(true);
      expect(began).toEqual([]);
    });
  });

  it('in a run nobody started', async () => {
    flow('batch', [ask(), each(door, cel('ask.picked'))]);
    await start('batch', [], { startedBySystem: true });
    await stops('batch', { picked: rows('anns') });
  });

  it.each([
    ['was parked by a server that keeps no steps', (run: any) => { for (const each of run.context.$valueSuppliers) delete each.at; }],
    ['goes on with another definition', (run: any) => { run.flowChecksum = 'gone'; }],
    ['does not tell its definition', (run: any) => { delete run.flowChecksum; }],
  ])('the run %s', async (_what, change) => {
    flow('batch', [ask('first'), ask('second'), ask('third'), each(door)], undefined, ITEMS);
    await start('batch', rows('shared', 'anns'));
    await answers('batch');
    const run = structuredClone(await parked('batch'));
    change(run);
    await store.save(run);
    // What is not told once stays so, also for a later pause.
    for (let pause = 0; pause < 2; pause += 1) await engine.resume((await parked('batch')).runId, {});
    expect(benWasAskedFor('anns')).toBe(true);
    expect(began).toEqual([]);
  });
});

describe('the inputs a step hands on, each by itself', () => {
  const take = [{ name: 'doc', type: 'text', isInput: true, objectName: 'task' }, { name: 'note', type: 'text', isInput: true }];
  beforeEach(() => flow('take', [{ id: 'began', type: 'began' }], undefined, take));
  const call = (doc: unknown) => ({ id: 'call', type: 'subflow', config: { flowName: 'take', input: { doc, note: cel('ask.note') } } });

  it('a note handed on beside an id asks nobody about the id', async () => {
    flow('outer', [ask(), call(cel('items[0].id'))], undefined, ITEMS);
    await start('outer', rows('anns'));
    expect((await answers('outer')).success).toBe(true);
    expect(began).toEqual(['anns']);
    expect(benWasAskedFor('anns')).toBe(false);
  });

  it('two ids of one object, each asked of who can have given it', async () => {
    flow('two', [{ id: 'began', type: 'began' }], undefined, [...take, { name: 'other', type: 'text', isInput: true, objectName: 'task' }]);
    flow('outer', [ask(), { id: 'call', type: 'subflow', config: { flowName: 'two', input: { doc: cel('items[0].id'), other: cel('ask.note') } } }], undefined, ITEMS);
    await start('outer', rows('alsoAnns'));
    expect((await answers('outer', { note: 'anns' })).error).toContain('cannot read');
    expect(began).toEqual([]);
    expect([benWasAskedFor('anns'), benWasAskedFor('alsoAnns')]).toEqual([true, false]);
  });

  it('an id found by the position in a list the answer holds', async () => {
    flow('outer', [set('make', { all: cel('items') }), ask(), {
      id: 'each', type: 'map', config: { collection: cel('ask.picked'), indexVariable: 'at', flowName: 'take', input: { doc: cel('all[at].id') } },
    }], undefined, ITEMS);
    await start('outer', rows('shared', 'anns'));
    expect((await answers('outer', { picked: [1, 1] })).error).toContain('cannot read');
    expect(began).toEqual([]);
  });

  it('an id the answer holds is asked of who gave it', async () => {
    flow('outer', [ask(), call(cel('ask.note'))]);
    await start('outer');
    expect((await answers('outer', { note: 'anns' })).error).toContain('cannot read');
    expect(began).toEqual([]);
  });

  it.each(['map', 'loop'])('also as the item of an earlier %s that names none', async (type) => {
    const body = { nodes: [{ label: 'S', ...set('inner', { seen: 1 }) }], edges: [] };
    flow('quiet', [set('nothing', { seen: 1 })]);
    flow('outer', [
      ask(), { id: 'walk', type, config: { collection: cel('ask.picked'), ...(type === 'map' ? { flowName: 'quiet' } : { body }) } },
      { id: 'call', type: 'subflow', config: { flowName: 'take', input: { doc: cel('item.id') } } },
    ]);
    await start('outer');
    expect((await answers('outer', { picked: rows('anns') })).error).toContain('cannot read');
    expect(began).toEqual([]);
  });

  it.each([{}, { iteratorVariable: 'item' }])('also inside the body of a loop: %o', async (named) => {
    const run = async (picked: unknown[], step: Record<string, unknown>) => {
      flow('outer', [ask(), { id: 'walk', type: 'loop', config: { collection: cel('ask.picked'), ...named, body: { nodes: [{ label: 'S', ...step }], edges: [] } } }]);
      await start('outer');
      expect((await answers('outer', { picked })).error).toContain('cannot read');
      expect(began).toEqual([]);
    };
    await run(rows('anns'), { id: 'call', type: 'subflow', config: { flowName: 'take', input: { doc: cel('item.id') } } });
    await run([{ lines: rows('anns') }], { id: 'each', type: 'map', config: { collection: cel('item.lines'), itemObject: 'task', flowName: 'take' } });
  });

  it.each([
    ['item', { doc: cel('item.id') }, {}],
    ['item', { doc: cel('item.id') }, { iteratorVariable: 'item' }],
    ['at', { doc: cel('at.id') }, { indexVariable: 'at' }],
  ])('also where the step that was answered has the name the map sets: %s %o %o', async (id, input, named) => {
    flow('quiet', [set('nothing', { seen: 1 })]);
    const walk = (own: string, config: Record<string, unknown>) => ({ id: own, type: 'map', config: { collection: cel('items'), ...named, ...config } });
    flow('outer', [walk('first', { flowName: 'quiet' }), ask(id), walk('second', { flowName: 'take', input })], undefined, ITEMS);
    await start('outer', rows('shared'));
    const result = await answers('outer', { id: 'anns' }, { [RESUME_AUTHORITY_SERVICE]: true });
    expect(began).toEqual([]);
    expect(benWasAskedFor('anns'), result.error).toBe(true);
  });

  it('also where a called run that was answered has it', async () => {
    flow('quiet', [set('nothing', { seen: 1 })]);
    flow('says', [ask(), set('make', { made: cel('ask.note') })], undefined, [{ name: 'made', type: 'text', isOutput: true }]);
    flow('outer', [
      { id: 'first', type: 'map', config: { collection: cel('items'), flowName: 'quiet' } },
      { id: 'item', type: 'subflow', config: { flowName: 'says' } },
      { id: 'second', type: 'map', config: { collection: cel('items'), flowName: 'take', input: { doc: cel('item.output.made') } } },
    ], undefined, ITEMS);
    await start('outer', rows('shared'));
    await answers('says', { note: 'anns' });
    expect(began).toEqual([]);
    expect(benWasAskedFor('anns')).toBe(true);
  });

  it('also where it names a row of the list, which they were not asked about', async () => {
    flow('outer', [ask(), { id: 'each', type: 'map', config: { collection: cel('items'), itemObject: 'task', flowName: 'take', input: { doc: cel('ask.note') } } }], undefined, ITEMS);
    await start('outer', rows('anns'));
    expect((await answers('outer', { note: 'anns' })).error).toContain('cannot read');
    expect(began).toEqual([]);
  });
});

it('a supplier is kept with every step their values came in at, and with none where one is not told', () => {
  const ann: ValueSupplier = { kind: 'person', userId: 'ann' };
  const first = withSuppliersAt([{ supplier: ann }], [BEN, ann], 'one');
  expect(first).toEqual([{ supplier: ann }, { supplier: BEN, at: ['one'] }]);
  const second = withSuppliersAt(first, [BEN], 'two');
  expect(second).toEqual([{ supplier: ann }, { supplier: BEN, at: ['one', 'two'] }]);
  expect(withSuppliersAt(second, [BEN], undefined)).toEqual([{ supplier: ann }, { supplier: BEN }]);
});

describe('what is told from the definition', () => {
  const parse = (nodes: any[], ways?: readonly Way[]) => FlowSchema.parse(definition('f', nodes, ways)) as FlowParsed;
  const list = (source: string) => listReads({ collection: cel(source) });
  const map = { id: 'each', type: 'map', config: { collection: cel('items'), flowName: 'one', outputVariable: 'told' } };

  it('a screen that is answered writes the names of its fields, and no other', () => {
    const own = parse([{ id: 'form', type: 'screen', config: { fields: [{ name: 'items', type: 'text' }] } }, map]);
    expect(canReach(own, 'form', list('items'))).toBe(true);
    expect(canReach(own, 'form', list('form.items'))).toBe(true);
    expect(canReach(own, 'form', list('rows'))).toBe(false);
    expect(landsWhereShown(own, 'form', { items: 1 })).toBe(true);
    expect(landsWhereShown(own, 'form', { rows: 1 })).toBe(false);
  });

  it('a script the step carries writes its output, and a function of the host every name', () => {
    const script = (config: Record<string, unknown>) => parse([ask(), { id: 'calc', type: 'script', config: { outputVariable: 'sum', ...config } }, map]);
    const carried = script({ body: { language: 'js', source: 'return 1' } });
    expect(canReach(carried, 'ask', list('items'))).toBe(false);
    expect(canReach(carried, 'ask', list('sum'))).toBe(true);
    expect(canReach(script({ function: 'host_fn' }), 'ask', list('items'))).toBe(true);
  });

  it('a step in a region that can still run writes what it shows', () => {
    const body = { nodes: [{ label: 'S', ...set('inner', { items: 1 }) }], edges: [] };
    const loop = { id: 'l', type: 'loop', config: { collection: cel('rows'), iteratorVariable: 'row', body } };
    expect(canReach(parse([ask(), loop, map]), 'ask', list('items'))).toBe(true);
    expect(canReach(parse([ask(), loop, map]), 'ask', list('row'))).toBe(true);
    expect(canReach(parse([loop, ask(), map]), 'ask', list('items'))).toBe(false);
  });

  // A name the engine takes where the config writes none is a name the step writes.
  it('a variable name that a step type takes by default counts as written', () => {
    const taken: Record<string, string[]> = {};
    for (const [type, { schema }] of getBuiltinNodeConfigContracts()) {
      for (const [key, slot] of Object.entries((schema as any).shape as Record<string, any>)) {
        const name = key.endsWith('Variable') ? slot.safeParse(undefined).data : undefined;
        if (typeof name !== 'string') continue;
        (taken[type] ??= []).push(name);
        const own = definition('f', [ask(), { id: 'other', type, config: {} }]) as unknown as FlowParsed;
        expect(canReach(own, 'ask', list(name)), `${type}.${key}`).toBe(true);
      }
    }
    expect(taken).toEqual({ map: ['item'], loop: ['item'], try_catch: ['$error'] });
  });

  const inner = { nodes: [{ label: 'S', ...set('inner', { seen: 1 }) }], edges: [] };
  const SENT = { variables: { title: 'Ann', note: 'ok' } };
  /** A step of each built-in type, what it must leave in the run at least, and, where it waits, its answer. */
  const LEAVES: Array<[type: string, step: Record<string, unknown>, some: string[], answer?: Record<string, unknown>]> = [
    ['loop', { config: { collection: [1], body: inner } }, ['item']],
    ['map', { config: { collection: [1], flowName: 'quiet' } }, ['item']],
    ['subflow', { config: { flowName: 'quiet' } }, ['other.output']],
    ['parallel', { config: { branches: [inner, { ...inner, nodes: [{ label: 'T', ...set('inner2', { more: 1 }) }] }] } }, ['seen', 'more']],
    ['try_catch', { config: { try: { nodes: [{ id: 'bad', label: 'B', type: 'subflow', config: { flowName: 'gone' } }], edges: [] }, catch: inner } }, ['$error']],
    ['assignment', { config: { assignments: { sum: 1 } } }, ['sum']],
    ['decision', { config: {} }, []],
    ['get_record', { config: { objectName: 'task', filter: { id: 'one' }, outputVariable: 'got' } }, ['got', 'other.id']],
    ['create_record', { config: { objectName: 'task', fields: { title: 'Two' }, outputVariable: 'made' } }, ['made', 'other.id']],
    ['update_record', { config: { objectName: 'task', filter: { id: 'one' }, fields: { title: 'One again' } } }, ['other.object']],
    ['delete_record', { config: { objectName: 'task', filter: { id: 'one' } } }, ['other.object']],
    ['http', { config: { url: 'https://example.com/hook', durable: true } }, ['other.deliveryId']],
    ['notify', { config: { title: 'Hello', recipients: 'ben' } }, ['other.delivered']],
    ['save_notice', { config: { message: 'Saved' } }, []],
    ['script', { config: { body: { language: 'js', source: 'return 1' }, outputVariable: 'sum' } }, ['sum', 'other.result']],
    ['screen', { config: { fields: [{ name: 'title', type: 'text' }, { name: 'note', type: 'text' }] } }, ['title', 'note'], SENT],
    ['wait', { waitEventConfig: { eventType: 'signal', signalName: 'go' } }, ['other.note'], { output: { note: 'ok' } }],
  ];
  /** An engine with every step type it brings, over a store that holds one `task`. */
  async function engineOfItsOwn() {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.connect();
    const ql = new ObjectQL({ logger: log } as never) as any;
    ql.registerDriver(driver, true);
    ql.registry.registerObject({ name: 'task', label: 'Task', fields: { title: { name: 'title', label: 'Title', type: 'text' } } }, 'own', 'own');
    await installDefaultOrganization(ql);
    await ql.insert('task', { id: 'one', title: 'One' }, { context: { isSystem: true } });
    const services: Record<string, unknown> = {
      data: ql,
      messaging: { emit: async () => ({ delivered: 1, failed: 0 }), isHttpDeliveryReady: () => true, enqueueHttp: async () => 'delivery' },
      [FLOW_SCRIPT_RUNNER_SERVICE]: { runsAuthoredScripts: true, run: async () => 1 },
    };
    const own = new AutomationEngine(log, new InMemorySuspendedRunStore());
    installBuiltinNodes(own, { logger: log, getService: (name: string) => services[name] } as never);
    return { own, close: () => driver.disconnect() };
  }

  it.each(LEAVES)('every name a step leaves in the run counts as written: %s', async (type, more, some, answer) => {
    const { own, close } = await engineOfItsOwn();
    try {
      const held: string[][] = [];
      own.registerNodeExecutor({ type: 'look', async execute(_node, variables) { held.push([...variables.keys()]); return { success: true }; } });
      own.registerFlow('quiet', definition('quiet', [set('nothing', { seen: 1 })]) as never);
      const step = { id: 'other', type, ...more };
      const whole: any = definition('run', [{ id: 'one', type: 'look' }, step, { id: 'two', type: 'look' }]);
      // A save notice answers the write that started the run, and only that.
      if (type === 'save_notice') whole.nodes[0].config = { triggerType: 'record-after-create', objectName: 'task' };
      own.registerFlow('run', whole);
      const ran = await own.execute('run', { userId: 'ann', ...(type === 'save_notice' && { saveNotice: { set() {} } }) } as never);
      const end = answer ? await own.resume(ran.runId!, answer as never) : ran;
      expect(end.success, end.error).toBe(true);
      const left = held[1]!.filter((name) => !held[0]!.includes(name) && !name.startsWith('one.'));
      expect(left).toEqual(expect.arrayContaining(some));
      const told = definition('run', [ask(), step]) as unknown as FlowParsed;
      for (const name of left) expect(canReach(told, 'ask', list(name.split('.')[0]!)), name).toBe(true);
    } finally {
      await close();
    }
  });

  it('and no step type the engine brings is left out of that, but the one whose handler writes every name', async () => {
    const { own, close } = await engineOfItsOwn();
    await close();
    expect(own.getRegisteredNodeTypes().filter((type) => type !== 'connector_action').sort()).toEqual(LEAVES.map(([type]) => type).sort());
    expect(canReach(parse([ask(), { id: 'other', type: 'connector_action', connectorConfig: { connectorId: 'erp', actionId: 'pull', input: {} } }]), 'ask', list('any_name'))).toBe(true);
  });

  it.each([
    ['the engine\'s own', 'decision', ['builtin'], true],
    ['one of a plugin, after it', 'decision', ['builtin', 'plugin'], false],
    ['one that calls itself built in, after it', 'decision', ['builtin', 'builtin'], false],
    ['the engine\'s own, after one of a plugin', 'decision', ['plugin', 'builtin'], false],
    ['one of a plugin alone', 'decision', ['plugin'], false],
    ['one that does not say', 'decision', [undefined], false],
    ['the first of an approval', 'approval', ['plugin'], true],
    ['the first of a revise window', 'approval_revise', ['plugin'], true],
    ['the first of a hand-over', 'approval_reassign', ['plugin'], true],
    ['the approvals plugin\'s, after one of another plugin', 'approval', ['plugin', 'plugin'], false],
    ['any, of a type that is not known', 'of_a_plugin', ['plugin', 'plugin'], true],
    ['none', 'decision', [], true],
  ] as Array<[string, string, Array<'builtin' | 'plugin' | undefined>, boolean]>)('what a step shows is taken at its word on %s: %s %o %s', (_what, type, sources, told) => {
    const executors = new Map<string, any>();
    for (const source of sources) {
      const executor = { type, ...(source && { descriptor: { type, source } }), async execute() { return { success: true }; } };
      executors.set(type, executor);
      noteExecutor(executors, executor as never);
    }
    expect(writesAreShown(definition('f', [{ id: 'one', type, config: {} }]) as unknown as FlowParsed, executors)).toBe(told);
  });

  it('a source that does not parse, and a step that is not there, are not told', () => {
    const own = parse([ask(), map]);
    expect(canReach(own, 'ask', list('items['))).toBe(true);
    expect(canReach(own, 'gone', list('items'))).toBe(true);
    expect(canReach(own, 'ask', list('vars'))).toBe(true);
    expect(canReach(own, 'ask', list('vars["$record"]'))).toBe(true);
  });

  it('the item of a map and its position read what its list does', () => {
    const config = { collection: cel('ask.picked'), indexVariable: 'at', input: { own: cel('item.id'), at: cel('at'), other: cel('items[at]'), fixed: 'x' } };
    const own = parse([ask(), { ...map, config: { ...map.config, ...config } }]);
    const reaches = (input: string) => canReach(own, 'ask', inputReads(config, input));
    expect({ own: reaches('own'), at: reaches('at'), other: reaches('other'), fixed: reaches('fixed') })
      .toEqual({ own: true, at: true, other: true, fixed: false });
  });
});
