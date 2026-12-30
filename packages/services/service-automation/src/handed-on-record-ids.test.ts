// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A flow works on a row a person sent only if that person may read it: read
 * here where a `map` or a `subflow` step hands the row's id to the flow it
 * calls (`handed-on-record-ids.ts`). The real engine and a parked-run store;
 * the rows and who may read them are the test's.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STARTED_BY_KEY, suppliedBy, valueSuppliersOn, type ValueSupplier } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { resolveRunDataContext } from './runtime-identity.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import { registerLogicNodes } from './builtin/logic-nodes.js';
import { registerLoopNode } from './builtin/loop-node.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

const log = { info() {}, warn() {}, error() {}, debug() {}, child() { return log; } } as never;
const pluginContext = { logger: log, getService() { throw new Error('none'); } } as never;
const cel = (source: string) => ({ dialect: 'cel', source });
const person = (userId: string): ValueSupplier => ({ kind: 'person', userId });

let store: InMemorySuspendedRunStore;
let engine: AutomationEngine;
/** Who may read each row, by `object/id`. */
let readers: Record<string, string[]>;
let reads: Array<{ object: string; ids: string[]; as: string }>;
/** The inputs each called flow began with. */
let given: unknown[];

const flow = (name: string, inputs: string[], nodes: any[], extra: Record<string, unknown> = {}) => {
  const all = [{ id: 'start', type: 'start' }, ...nodes, { id: 'end', type: 'end' }].map((n) => ({ label: n.id, ...n }));
  engine.registerFlow(name, {
    name, label: name, type: 'autolaunched',
    variables: inputs.map((input) => ({ name: input, type: 'json', isInput: true })),
    nodes: all, edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i]!.id, target: n.id })),
    ...extra,
  } as never);
};
const SYSTEM = { runAs: 'system' };
const see = { id: 'see', type: 'see' };
const update = (id: unknown, objectName = 'task') => ({ id: 'write', type: 'update_record', config: { objectName, filter: { id }, fields: { done: true } } });
const each = (input: Record<string, unknown>, config: Record<string, unknown> = {}) =>
  ({ id: 'each', type: 'map', config: { collection: cel('items'), flowName: 'take', input, ...config } });
const call = (input: Record<string, unknown>, flowName = 'take') => ({ id: 'call', type: 'subflow', config: { flowName, input } });

beforeEach(() => {
  store = new InMemorySuspendedRunStore();
  reads = [];
  given = [];
  readers = { 'task/shared': ['ann', 'ben'], 'task/also': ['ann', 'ben'], 'task/anns': ['ann'], 'task/bens': ['ben'], 'task/7': ['ann'], 'note/n1': ['ann'] };
  engine = new AutomationEngine(log, store);
  registerMapNode(engine, pluginContext);
  registerSubflowNode(engine, pluginContext);
  registerLoopNode(engine, pluginContext);
  registerLogicNodes(engine, pluginContext);
  const seen = async (_node: unknown, _variables: unknown, context: any) => { given.push(context.params); return { success: true }; };
  for (const type of ['see', 'update_record']) {
    engine.registerNodeExecutor({ type, descriptor: defineActionDescriptor({ type, version: '1.0.0', name: type }), execute: seen });
  }
  engine.registerNodeExecutor({
    type: 'hold',
    descriptor: defineActionDescriptor({ type: 'hold', version: '1.0.0', name: 'hold', supportsPause: true, resumeAuthority: 'any' }),
    async execute() { return { success: true, suspend: true }; },
  });
  engine.registerNodeExecutor({ type: 'answer', async execute(_node, variables) { variables.set('items', variables.get('hold.items')); return { success: true }; } });
  engine.setUserGrantsResolver(async () => ({ positions: ['user'], permissions: ['sales'] }));
  engine.setItemRecordReader({
    async read(object, ids, scope: any) {
      reads.push({ object, ids: [...ids], as: scope.userId });
      return ids.filter((id) => readers[`${object}/${id}`]?.includes(scope.userId)).map((id) => ({ id }));
    },
    accountIsOpen: async () => true,
  });
  flow('take', ['doc'], [update(cel('doc'))], SYSTEM);
  flow('take_row', ['row'], [update(cel('row.ref'))], SYSTEM);
  flow('take_as_user', ['doc'], [update(cel('doc'))]);
  flow('take_declared', ['doc'], [see], { ...SYSTEM, variables: [{ name: 'doc', type: 'text', isInput: true, objectName: 'task' }] });
  flow('take_unsaid', ['doc'], [see], SYSTEM);
});

const ANN = { userId: 'ann' };
const run = (name: string, params: Record<string, unknown>, context: Record<string, unknown> = ANN) => engine.execute(name, { ...context, params } as never);
const REFUSED = "names a record of 'task' that a person who supplied values to this run cannot read, or that does not exist";

describe('the id of a record in what a step hands on', () => {
  const nodes: Record<string, () => { params: (id: unknown) => Record<string, unknown>; handed: (id: unknown) => unknown }> = {
    'a member of an item': () => {
      flow('outer', ['items'], [each({ doc: cel('item.ref') })]);
      return { params: (ref) => ({ items: [{ ref }] }), handed: (doc) => ({ doc }) };
    },
    'an item\'s own id, where the called flow shows the object': () => {
      flow('outer', ['items'], [each({ doc: cel('item.id') })]);
      return { params: (id) => ({ items: [{ id }] }), handed: (doc) => ({ doc }) };
    },
    'an item\'s own id, by its place in the list': () => {
      flow('outer', ['items'], [each({ doc: cel('items[i].id') }, { indexVariable: 'i' })]);
      return { params: (id) => ({ items: [{ id }] }), handed: (doc) => ({ doc }) };
    },
    'an item handed on whole, whose member is read': () => {
      flow('outer', ['items'], [each({ row: cel('item') }, { flowName: 'take_row' })]);
      return { params: (ref) => ({ items: [{ ref, n: 1 }] }), handed: (ref) => ({ row: { ref, n: 1 } }) };
    },
    'an item of a computed list': () => {
      flow('outer', ['items'], [each({ doc: cel('item') }, { collection: cel('items.map(i, i.ref)') })]);
      return { params: (ref) => ({ items: [{ ref }] }), handed: (doc) => ({ doc }) };
    },
    'a member of what a subflow step is given': () => {
      flow('outer', ['order'], [call({ doc: cel('order.ref') })]);
      return { params: (ref) => ({ order: { ref } }), handed: (doc) => ({ doc }) };
    },
    'an item of a loop with a subflow step': () => {
      flow('outer', ['items'], [{ id: 'l', type: 'loop', config: { collection: cel('items'), iteratorVariable: 'x', body: { nodes: [{ label: 'C', ...call({ doc: cel('x') }) }], edges: [] } } }]);
      return { params: (id) => ({ items: [id] }), handed: (doc) => ({ doc }) };
    },
    'read by a flow the called one calls': () => {
      flow('between', ['row'], [call({ doc: cel('row.ref') })]);
      flow('outer', ['order'], [call({ row: cel('order') }, 'between')]);
      return { params: (ref) => ({ order: { ref } }), handed: (doc) => ({ doc }) };
    },
    'of the object the called flow declares for the input': () => {
      flow('outer', ['items'], [each({ doc: cel('item.ref') }, { flowName: 'take_declared' })]);
      return { params: (ref) => ({ items: [{ ref }] }), handed: (doc) => ({ doc }) };
    },
    'that the called flow sets to a variable first': () => {
      flow('take_kept', ['order'], [{ id: 'keep', type: 'assignment', config: { assignments: { kept: cel('order.ref') } } }, update(cel('kept'))], SYSTEM);
      flow('outer', ['order'], [call({ order: cel('order') }, 'take_kept')]);
      return { params: (ref) => ({ order: { ref } }), handed: (ref) => ({ order: { ref } }) };
    },
    'an item\'s own id that the called flow sets to a variable first': () => {
      flow('take_kept', ['doc'], [{ id: 'keep', type: 'assignment', config: { assignments: { kept: cel('doc') } } }, update(cel('vars.kept'))], SYSTEM);
      flow('outer', ['items'], [each({ doc: cel('vars["item"].id') }, { flowName: 'take_kept' })]);
      return { params: (id) => ({ items: [{ id }] }), handed: (doc) => ({ doc }) };
    },
    'one of a list the called flow reads by': () => {
      flow('take_list', ['docs'], [update({ $in: cel('docs') })], SYSTEM);
      flow('outer', ['docs'], [call({ docs: cel('docs') }, 'take_list')]);
      return { params: (id) => ({ docs: ['shared', id] }), handed: (id) => ({ docs: ['shared', id] }) };
    },
  };

  describe.each(Object.keys(nodes))('%s', (place) => {
    it('starts the flow where the person who sent it may read the row', async () => {
      const { params, handed } = nodes[place]!();
      const result = await run('outer', params('anns'));
      expect(result.success, result.error).toBe(true);
      expect(given).toEqual([handed('anns')]);
    });

    it.each([['may not read the row', 'bens'], ['names a row that does not exist', 'none']])('stops where that person %s', async (_what, id) => {
      const result = await run('outer', nodes[place]!().params(id));
      expect(result.success).toBe(false);
      expect(result.error).toContain(REFUSED);
      expect(result.error).not.toContain(id);
      expect(result.innerRefusal?.code).toBe('RECORD_NOT_FOUND');
      expect(given).toEqual([]);
    });

    it('goes on as text where it is a whole number, which is what was read', async () => {
      const { params, handed } = nodes[place]!();
      const result = await run('outer', params(7));
      expect(result.success, result.error).toBe(true);
      expect(given).toEqual([handed('7')]);
      expect(reads.flatMap(({ ids }) => ids)).toContain('7');
    });
  });

  it('that is no text and no whole number fails the step, and one that is empty names no record', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') })]);
    for (const ref of [1.5, true, { id: 'anns' }, ['anns']]) {
      const result = await run('outer', { items: [{ ref: 'anns' }, { ref }] });
      expect(result.error).toContain('neither text nor a whole number');
    }
    expect([given, reads]).toEqual([[], []]);
    expect((await run('outer', { items: [{ ref: '' }, { ref: null }] })).success).toBe(true);
    expect(given).toEqual([{ doc: '' }, { doc: null }]);
    expect(reads).toEqual([]);
  });

  it('is read once for the whole list, for each supplier, and stops every item', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') })]);
    expect((await run('outer', { items: [{ ref: 'shared' }, { ref: 'anns' }, { ref: 'shared' }] })).success).toBe(true);
    expect(reads).toEqual([{ object: 'task', ids: ['shared', 'anns'], as: 'ann' }]);
    given = [];
    expect((await run('outer', { items: [{ ref: 'anns' }, { ref: 'bens' }] })).success).toBe(false);
    expect(given).toEqual([]);
  });

  it('is not read again where the step names it as its item', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.id') }, { itemObject: 'task' })]);
    expect((await run('outer', { items: [{ id: 'anns' }] })).success).toBe(true);
    // The last read is of what the record is, as the flow that runs as the system.
    expect(reads.map(({ ids, as }) => [ids, as])).toEqual([[['anns'], 'ann'], [['anns'], 'ann']]);
  });

  it('is asked of the object the called flow reads, whatever the step\'s items are', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.id') }, { itemObject: 'note' })]);
    expect((await run('outer', { items: [{ id: 'n1' }] })).error).toContain(REFUSED);
    expect(given).toEqual([]);
    readers['task/n1'] = ['ann'];
    expect((await run('outer', { items: [{ id: 'n1' }] })).success).toBe(true);
  });

  it('is each one of a list that answers a lookup field of a screen', async () => {
    flow('take_answer', ['docs'], [{ id: 'ask', type: 'see', config: {} }], SYSTEM);
    const asking = engine as unknown as { flows: Map<string, { nodes: Array<Record<string, unknown>> }> };
    asking.flows.get('take_answer')!.nodes.push({ id: 'form', type: 'screen', label: 'Form', config: { fields: [{ name: 'docs', type: 'lookup', reference: 'task' }] } });
    flow('outer', ['order'], [call({ docs: cel('order.refs') }, 'take_answer')]);
    expect((await run('outer', { order: { refs: ['anns', 'bens'] } })).error).toContain(REFUSED);
    expect((await run('outer', { order: { refs: ['anns', 7] } })).success).toBe(true);
    expect(given).toEqual([{ docs: ['anns', '7'] }]);
  });

  it('is an entry of a list of ids the called flow writes out, or in an `$and` of its filter', async () => {
    flow('take_list', ['doc'], [update({ $in: [cel('doc')] })], SYSTEM);
    flow('take_and', ['doc'], [{ id: 'write', type: 'update_record', config: { objectName: 'task', filter: { $and: [{ id: cel('doc') }] }, fields: {} } }], SYSTEM);
    for (const flowName of ['take_list', 'take_and']) {
      flow('outer', ['order'], [call({ doc: cel('order.ref') }, flowName)]);
      expect((await run('outer', { order: { ref: 'bens' } })).error).toContain(REFUSED);
      expect((await run('outer', { order: { ref: 'anns' } })).success).toBe(true);
    }
  });

  it('is at more places than are followed: the step fails and says how to write the flow', async () => {
    const loop = (id: string, collection: string, nodes: unknown[]) =>
      ({ id, type: 'loop', label: id, config: { collection: cel(collection), iteratorVariable: 'item', body: { nodes: nodes.map((node: any) => ({ label: node.id, ...node })), edges: [] } } });
    const taking = (members: number) => flow('take_many', ['rows'], [...Array.from({ length: members }, (_, at) => loop(`l${at}`, `item.c${at}`, [{ ...see, id: `see${at}` }])), loop('rows', 'rows', [update(cel('item.id'))])], SYSTEM);
    flow('outer', ['order'], [call({ rows: cel('order.rows') }, 'take_many')]);
    taking(6);
    const refused = await run('outer', { order: { rows: [{ id: 'anns' }] } });
    expect(refused.error).toContain("reads the ids of records in its input 'rows' at more places than can be checked");
    expect(refused.error).toContain('an item variable of its own');
    expect(given).toEqual([]);
    flow('outer_nothing', ['order'], [call({ rows: cel('order.none') }, 'take_many')]);
    expect((await run('outer_nothing', { order: { none: null } })).error ?? '').not.toContain('more places');
    flow('take_many', ['rows'], [
      { id: 'first', type: 'assignment', config: { assignments: { cur: cel('rows') } } },
      { id: 'up', type: 'loop', label: 'up', config: { collection: cel('[1, 2]'), iteratorVariable: 'i', body: { nodes: [{ id: 'one', type: 'assignment', label: 'one', config: { assignments: { cur: cel('cur.parent') } } }], edges: [] } } },
      update(cel('cur.ref')),
    ], SYSTEM);
    const further = await run('outer', { order: { rows: { parent: { parent: { ref: 'bens' } } } } });
    expect(further.error).toContain('set no variable to a member of itself in a loop');
    expect(given).toEqual([]);
    taking(0);
    const result = await run('outer', { order: { rows: [{ id: 'anns' }] } });
    expect(result.success, result.error).toBe(true);
  });

  it('is asked of its own object', async () => {
    flow('take_note', ['doc', 'note'], [update(cel('doc')), { ...update(cel('note'), 'note'), id: 'write_note' }], SYSTEM);
    flow('outer', ['a', 'b'], [call({ doc: cel('a'), note: cel('b') }, 'take_note')]);
    expect((await run('outer', { a: 'anns', b: 'n1' })).success).toBe(true);
    expect((await run('outer', { a: 'n1', b: 'n1' })).error).toContain("'task'");
    expect((await run('outer', { a: 'anns', b: 'anns' })).error).toContain("'note'");
  });

  it('an input that cannot be evaluated fails at its item\'s turn, as the ones before it run', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') })]);
    const result = await run('outer', { items: [{ ref: 'anns' }, {}, { ref: 'bens' }] });
    expect(result.success).toBe(false);
    expect(result.error).toContain('item.ref');
    expect(given).toEqual([{ doc: 'anns' }]);
  });
});

describe('who is asked', () => {
  const held = { id: 'hold', type: 'hold' };
  const answered = [held, { id: 'answer', type: 'answer' }];
  const resume = (runId: string, items: unknown[], by: string) =>
    engine.resume(runId, suppliedBy({ output: { items } }, [person(by)]) as never);

  it('everybody who supplied values: one who may not read a row stops every item', async () => {
    flow('outer', [], [...answered, each({ doc: cel('item.ref') })]);
    const first = await run('outer', {});
    expect((await resume(first.runId!, [{ ref: 'shared' }, { ref: 'anns' }], 'ben')).error).toContain(REFUSED);
    const second = await run('outer', {});
    expect((await resume(second.runId!, [{ ref: 'shared' }, { ref: 'bens' }], 'ben')).error).toContain(REFUSED);
    expect(given).toEqual([]);
    const third = await run('outer', {});
    expect((await resume(third.runId!, [{ ref: 'shared' }, { ref: 'also' }], 'ben')).success).toBe(true);
    expect(given).toEqual([{ doc: 'shared' }, { doc: 'also' }]);
  });

  it('everybody but the run\'s own user, where the called flow runs as that user', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') }, { flowName: 'take_as_user' })]);
    expect((await run('outer', { items: [{ ref: 'bens' }] })).success, 'its own steps read as ann').toBe(true);
    expect(given).toEqual([{ doc: 'bens' }]);
    expect(reads).toEqual([]);
    flow('asks', [], [...answered, each({ doc: cel('item.ref') }, { flowName: 'take_as_user' })]);
    const { runId } = await run('asks', {});
    expect((await resume(runId!, [{ ref: 'anns' }], 'ben')).error).toContain(REFUSED);
    expect(reads.map(({ as }) => as)).toEqual(['ben']);
  });

  it.each([['take_as_user', 7], ['take', '7']])('a whole number is handed on as its text where somebody is asked, and as it is where nobody is: %s', async (flowName, doc) => {
    flow('outer', ['order'], [call({ doc: cel('order.ref') }, flowName)]);
    expect((await run('outer', { order: { ref: 7 } })).success).toBe(true);
    expect(given).toEqual([{ doc }]);
  });

  const between: Record<string, (called: string) => void> = {
    'that declares the object': (called) => flow('between', ['doc'], [call({ doc: cel('doc') }, called)],
      { variables: [{ name: 'doc', type: 'text', isInput: true, objectName: 'task' }] }),
    'that names the row in a step': (called) => flow('between', ['doc'], [update(cel('doc')), call({ doc: cel('doc') }, called)]),
    'that calls another': (called) => {
      flow('further', ['doc'], [update(cel('doc')), call({ doc: cel('doc') }, called)]);
      flow('between', ['row'], [call({ doc: cel('row.ref') }, 'further')]);
    },
  };
  it.each(Object.keys(between).flatMap((how) => ['subflow', 'map'].map((type) => [how, type])))(
    'the run\'s own user, where a flow of theirs comes between, %s, and one that runs as the system comes after: a %s step', async (how, type) => {
      between[how]!('take_unsaid');
      const input = how === 'that calls another' ? { row: cel('order') } : { doc: cel('order.ref') };
      flow('outer', ['order'], [type === 'map' ? each(input, { flowName: 'between', collection: cel('[1]') }) : call(input, 'between')]);
      expect((await run('outer', { order: { ref: 'bens' } })).error).toContain(REFUSED);
      expect(given).toEqual([]);
      const result = await run('outer', { order: { ref: 'anns' } });
      expect(result.success, result.error).toBe(true);
    });

  it('the run\'s own user is not asked where every flow in between runs as that user', async () => {
    between['that declares the object']!('take_as_user');
    flow('outer', ['order'], [call({ doc: cel('order.ref') }, 'between')]);
    expect((await run('outer', { order: { ref: 'bens' } })).success).toBe(true);
    expect(reads).toEqual([]);
  });

  const pausing = (more: Record<string, unknown>) => ({ descriptor: defineActionDescriptor({ type: 'decide', version: '1.0.0', name: 'decide', supportsPause: true, ...more } as never) });
  it.each<[string, Record<string, unknown>, boolean]>([
    ['lets a service alone go on', pausing({ resumeAuthority: 'service' }), true],
    ['does not say who goes on', pausing({}), true],
    ['says nothing of itself', {}, true],
    ['lets anybody go on', pausing({ resumeAuthority: 'any' }), false],
    ['never pauses', pausing({ supportsPause: false }), false],
  ])('the run\'s own user, where a called flow of theirs has a step that %s', async (_what, declared, asked) => {
    engine.registerNodeExecutor({ type: 'decide', ...declared, async execute() { return { success: true }; } } as never);
    const decide = { id: 'decide', type: 'decide' };
    flow('take_decided', ['doc'], [decide, update(cel('doc'))]);
    flow('take_decided_below', ['doc'], [call({ doc: cel('doc') }, 'take_decided')]);
    flow('take_decided_inside', ['doc'], [{ id: 'l', type: 'loop', config: { collection: cel('[1]'), body: { nodes: [{ label: 'D', ...decide }], edges: [] } } }, update(cel('doc'))]);
    for (const called of ['take_decided', 'take_decided_below', 'take_decided_inside']) {
      flow('outer', ['order'], [call({ doc: cel('order.ref') }, called)]);
      flow('outer_map', ['order'], [each({ doc: cel('item.ref') }, { flowName: called, collection: cel('[order]') })]);
      for (const name of ['outer', 'outer_map']) {
        const result = await run(name, { order: { ref: 'bens' } });
        expect(result.error ?? '', `${name} ${called}`).toEqual(asked ? expect.stringContaining(REFUSED) : '');
        expect((await run(name, { order: { ref: 'anns' } })).success, `${name} ${called}`).toBe(true);
      }
    }
  });

  it('nobody, in a run nobody supplied values to: what it hands on stays as it is', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') })]);
    for (const context of [{ startedBySystem: true }, { [STARTED_BY_KEY]: { kind: 'system' } }]) {
      const result = await run('outer', { items: [{ ref: 'none' }, { ref: 7 }] }, { ...context, ...(STARTED_BY_KEY in context ? { userId: 'ann' } : {}) });
      expect(result.success, result.error).toBe(true);
    }
    expect(given).toEqual([{ doc: 'none' }, { doc: 7 }, { doc: 'none' }, { doc: 7 }]);
    expect(reads).toEqual([]);
  });

  it('a supplier the run cannot name reads nothing', async () => {
    flow('outer', ['order'], [call({ doc: cel('order.ref') })]);
    expect((await run('outer', { order: { ref: 'anns' } }, { ...ANN, [STARTED_BY_KEY]: { kind: 'unknown' } })).error).toContain('does not say who supplied its values');
    flow('outer_user', ['order'], [call({ doc: cel('order.ref') }, 'take_as_user')]);
    for (const context of [{ ...ANN, [STARTED_BY_KEY]: { kind: 'unknown' } }, {}]) {
      expect((await run('outer_user', { order: { ref: 'anns' } }, context)).error).toContain('does not say who supplied its values');
    }
    expect(given).toEqual([]);
  });

  it('everybody a trigger names, a guest whose write began the run too', async () => {
    flow('outer', ['order'], [call({ doc: cel('order.ref') })]);
    const by = [person('ann'), person('ben')];
    expect((await run('outer', { order: { ref: 'anns' } }, { ...ANN, [STARTED_BY_KEY]: by })).error).toContain(REFUSED);
    expect((await run('outer', { order: { ref: 'shared' } }, { ...ANN, [STARTED_BY_KEY]: by })).success).toBe(true);
    flow('outer_user', ['order'], [call({ doc: cel('order.ref') }, 'take_as_user')]);
    reads = [];
    expect((await run('outer_user', { order: { ref: 'shared' } }, { ...ANN, beganForGuest: true, [STARTED_BY_KEY]: by })).error).toContain(REFUSED);
    expect(reads.map(({ as }) => as), 'the guest names no user').toEqual([undefined]);
  });

  it('is said on every operation of a run, for a flow its writes fire', async () => {
    let context: AutomationContext | undefined;
    engine.registerNodeExecutor({ type: 'see', async execute(_node, _variables, given) { context = given; return { success: true }; } });
    for (const runAs of ['system', 'user']) {
      flow('writes', [], [see], { runAs });
      await run('writes', {}, { ...ANN, [STARTED_BY_KEY]: [person('ben')] });
      expect(valueSuppliersOn(resolveRunDataContext(context)!)).toEqual([person('ben')]);
    }
    expect(valueSuppliersOn(resolveRunDataContext({ userId: 'ann' } as AutomationContext)!), 'no run, no list').toBeUndefined();
  });

  it('again at an item\'s turn after a pause, by what may be read then', async () => {
    flow('take_and_hold', ['doc'], [update(cel('doc')), held], SYSTEM);
    flow('outer', ['items'], [each({ doc: cel('item.ref') }, { flowName: 'take_and_hold' })]);
    await run('outer', { items: [{ ref: 'anns' }, { ref: 'shared' }] });
    expect(given).toEqual([{ doc: 'anns' }]);
    readers['task/shared'] = ['ben'];
    const child = (await store.list()).find((parked) => parked.flowName === 'take_and_hold')!;
    await engine.resume(child.runId, {} as never);
    expect(given, 'the second item never starts').toEqual([{ doc: 'anns' }]);
    expect(reads[reads.length - 1]).toEqual({ object: 'task', ids: ['shared'], as: 'ann' });
  });
});

describe('a called flow that shows no object', () => {
  it('starts, for an id that is no item\'s own', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.ref') }, { flowName: 'take_unsaid' })]);
    flow('outer_one', ['order'], [call({ doc: cel('order.id') }, 'take_unsaid')]);
    expect((await run('outer', { items: [{ ref: 'bens' }] })).success).toBe(true);
    expect((await run('outer_one', { order: { id: 'bens' } })).success).toBe(true);
    expect(given).toEqual([{ doc: 'bens' }, { doc: 'bens' }]);
    expect(reads).toEqual([]);
  });

  it.each([
    ['is not handed on', { doc: cel('item.name') }],
    ['is only in a text', { doc: cel('"item " + item.name + " item.id"') }],
    ['is a member of something else', { doc: cel('item.of.id') }],
    ['is not handed on, but its place in the list is', { doc: cel('items[0].name') }],
    ['is not handed on, but how many there are is', { doc: cel('items.size() + size(items)') }],
  ])('starts, where the item\'s own id %s', async (_what, input) => {
    flow('outer', ['items'], [each(input, { flowName: 'take_unsaid' })]);
    const result = await run('outer', { items: [{ id: 'bens', name: 'n', of: { id: 'x' } }] });
    expect(result.success, result.error).toBe(true);
  });

  it.each([
    ['as it is', { doc: cel('item.id') }, {}],
    ['by its key', { doc: cel('item["id"]') }, {}],
    ['through vars', { doc: cel('vars.item.id') }, {}],
    ['with its item', { doc: cel('item') }, {}],
    ['by its place in the list', { doc: cel('items[i].id') }, { indexVariable: 'i' }],
    ['through vars, by its key', { doc: cel('vars["item"].id') }, {}],
    ['by keys alone', { doc: cel("vars['item']['id']") }, {}],
    ['with its item, by its key', { doc: cel('vars["item"]') }, {}],
    ['at a fixed place in the list', { doc: cel('items[0].id') }, {}],
    ['at a computed place in the list', { doc: cel('items[i + 0].id') }, { indexVariable: 'i' }],
    ['at a converted place in the list', { doc: cel('items[int(i)].id') }, { indexVariable: 'i' }],
    ['with the whole list', { doc: cel('items') }, {}],
    ['with the whole list, by its key', { doc: cel('vars["items"]') }, {}],
    ['in something computed from the list', { doc: cel('items.map(x, x.id)') }, {}],
    ['in something computed from a list that is computed', { doc: cel('items.map(x, x.id)') }, { collection: cel('items.filter(x, x.id != "")') }],
    ['in something computed', { doc: cel('[item.id]') }, {}],
    ['in something computed from its item', { doc: cel('{"row": item}') }, {}],
    ['as its first one in something computed from the list', { doc: cel('items.map(q, q.id)[0]') }, {}],
    ['as text that is computed', { doc: cel('item.id + ""') }, {}],
    ['beside its item\'s name', { name: cel('"n"'), doc: cel('items.filter(q, true)[i].id') }, { indexVariable: 'i' }],
  ])('does not start for an item\'s own id, %s', async (_how, input, config) => {
    flow('outer', ['items'], [each(input, { flowName: 'take_unsaid', ...config })]);
    expect((await run('outer', { items: [{ id: 'anns' }] })).error).toContain('Declare `itemObject`');
    expect([given, reads]).toEqual([[], []]);
    expect((await run('outer', { items: [{ id: 'anns' }] }, { startedBySystem: true })).success).toBe(true);
  });

  it.each([
    ['int(item.id)', ['07', '+7', '7']],
    ['item.id.trim()', [' anns', 'anns ']],
    ['item.id.lowerAscii()', ['ANNS']],
    ['item.id.substring(0, 4)', ['anns-1']],
    ['item.id.split("-")[0]', ['anns-1']],
    ['string(int(item.id))', ['07']],
    ['{"of": {"row": int(items[i].id)}}', ['07']],
    ['items.map(q, int(q.id))', ['07']],
    ['kept.map(q, q.trim())[i]', ['anns ']],
    ['item.id + 1', [6]],
    ['item.id % 10', [17]],
    ['item.id == "anns" ? "a" : "b"', ['anns']],
  ])('does not start for what is made of an item\'s own id: %s', async (source, ids) => {
    flow('outer', ['items'], [
      { id: 'keep', type: 'assignment', config: { assignments: { kept: cel('items.map(q, q.id)') } } },
      each({ name: cel('item.name'), doc: cel(source) }, { flowName: 'take_unsaid', indexVariable: 'i' }),
    ]);
    for (const id of ids) {
      const { error } = await run('outer', { items: [{ id, name: 'n' }] });
      expect(error, String(id)).toContain('Declare `itemObject`');
      expect(error).toContain("the input 'doc'");
    }
    expect([given, reads]).toEqual([[], []]);
  });

  it.each([
    'item.name + " " + string(i + 1)', 'items.size() * 100', 'item.id == items[i].id', 'item.id != ""', '[item.name]',
    'items.filter(q, q.id == item.id).map(q, q.name)', 'now()', '{"at": now(), "due": today()}', 'duration("1h")', 'current_user.id', 'item.n / 2',
  ])('starts for what is computed and not made of an item\'s own id: %s', async (source) => {
    flow('outer', ['items'], [each({ doc: cel(source) }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
    for (const ids of [['anns', 'bens'], ['id', 'name'], [40, 41]]) {
      const result = await run('outer', { items: ids.map((id, n) => ({ id, name: `n${n}`, n: 10 })) });
      expect(result.success, result.error).toBe(true);
    }
  });

  it('starts for the time, however long the step takes', async () => {
    flow('outer', ['items'], [each({ doc: cel('now()') }, { flowName: 'take_unsaid' })]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1) });
    // A second goes by each time the run's values are looked at.
    const own = { name: 'n', get id() { vi.setSystemTime(Date.now() + 1000); return 'anns'; } };
    try {
      const result = await run('outer', { items: [own] });
      expect(result.success, result.error).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is asked about where its object is shown, also where no other id could be computed', async () => {
    flow('outer', ['items'], [each({ doc: cel('{"anns": item.id, "bens": item.id}[item.id]') })]);
    expect((await run('outer', { items: [{ id: 'anns' }] })).success).toBe(true);
    expect((await run('outer', { items: [{ id: 'bens' }] })).success).toBe(false);
  });

  it('starts for what is computed from a number that is no id, also where it equals one', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.qty + 100') }, { flowName: 'take_unsaid' })]);
    const result = await run('outer', { items: [{ id: 8, qty: 8 }, { id: 9, qty: 8 }] });
    expect(result.success, result.error).toBe(true);
  });

  it.each<[string, Record<string, string>, string, unknown, string?]>([
    ['converted in a variable', { nums: 'items.map(q, int(q.id))' }, 'nums[i]', '07', 'nums'],
    ['trimmed in a variable', { trimmed: 'items.map(q, q.id.trim())' }, 'trimmed[i]', ' bens ', 'trimmed'],
    ['how long it is', {}, 'size(item.id)', 'aaaaaaa'],
    ['a list of numbers, computed again', { kept: 'items.map(q, q.id)' }, '"t" + string(kept[i])', 7, 'kept'],
    ['the first one', { first: 'int(items[0].id)' }, 'first', '07', 'first'],
    ['computed twice', { nums: 'items.map(q, int(q.id))' }, 'nums[i] + 1000', '07', 'nums'],
    ['a large remainder', {}, 'item.id % 1000003', 7],
    ['a small remainder', {}, 'int(item.id) % 11', '07'],
    ['how long one in a variable is', { kept: 'items.map(q, q.id)' }, 'size(kept[i])', 'aaaaaaa', 'kept'],
    ['a number that is the id of another item', {}, 'items[i].id', 7, 'items'],
    ['inside a value', { nice: 'items.map(q, {"row": int(q.id)})' }, 'nice[i]', '07', 'nice'],
  ])('does not start for a value made of an item\'s own id before the step, or of its length: %s', async (_how, assignments, source, id, via) => {
    flow('outer', ['items'], [
      { id: 'keep', type: 'assignment', config: { assignments: Object.fromEntries(Object.entries(assignments).map(([to, from]) => [to, cel(from)])) } },
      each({ doc: cel(source) }, { flowName: 'take_unsaid', indexVariable: 'i' }),
    ]);
    const { error } = await run('outer', { items: [{ id, name: 'n' }] });
    expect(error).toContain('Declare `itemObject`');
    expect(error).toContain(via === undefined ? "the input 'doc'" : `from the variable '${via}'`);
    expect([given, reads]).toEqual([[], []]);
  });

  it.each<[Record<string, string>, string]>([
    [{ sums: 'items.map(q, q.amount)' }, 'sums[i]'], [{ total: 'items.size()' }, 'total + 1'], [{ rows: 'items.filter(q, q.id != "")' }, 'rows[i].amount'],
    [{ yes: 'items[0].id == "7"' }, 'yes'], [{ nice: 'items.map(q, {"row": dyn(int(q.id)), "n": q.name})' }, 'nice[i].n'],
  ])('starts for a value made of what else the items hold: %j', async (assignments, source) => {
    flow('outer', ['items'], [
      { id: 'keep', type: 'assignment', config: { assignments: Object.fromEntries(Object.entries(assignments).map(([to, from]) => [to, cel(from)])) } },
      each({ doc: cel(source) }, { flowName: 'take_unsaid', indexVariable: 'i' }),
    ]);
    const result = await run('outer', { items: [{ id: '7', name: 'n', amount: 5 }, { id: '8', name: 'm', amount: 6 }] });
    expect(result.success, result.error).toBe(true);
  });

  it('does not start for an id that reached the run beside the items, or for how long it is', async () => {
    for (const source of ['others[i].trim()', 'size(others[i])']) {
      flow('outer', ['items', 'others'], [each({ doc: cel(source) }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
      expect((await run('outer', { items: [{ id: ' bens' }], others: [' bens'] })).error, source).toContain('Declare `itemObject`');
    }
    flow('outer', ['items', 'others'], [each({ doc: cel('others[i].id % 100') }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
    for (const id of [3, 7, 107]) expect((await run('outer', { items: [{ id }], others: [{ id }] })).error, String(id)).toContain('Declare `itemObject`');
    expect(given).toEqual([]);
  });

  it('starts for the time, also where it goes by between two looks at the values', async () => {
    flow('outer', ['items'], [each({ doc: cel('[item.name, dyn(now())]') }, { flowName: 'take_unsaid' })]);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 0, 1) });
    const own = { id: 'anns', get name() { vi.setSystemTime(Date.now() + 1000); return 'n'; } };
    try {
      const result = await run('outer', { items: [own] });
      expect(result.success, result.error).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says so where the called flow comes to an id in too many ways', async () => {
    const steps = Array.from({ length: 80 }, (_, at) => ({ id: `s${at}`, type: 'assignment', config: { assignments: { [`v${Math.floor(at / 2) + 1}`]: cel(at < 2 ? 'doc' : `v${Math.floor(at / 2)}`) } } }));
    flow('take_ways', ['doc'], [...steps, update(cel('v40'))], SYSTEM);
    flow('outer', ['order'], [call({ doc: cel('order.ref') }, 'take_ways')]);
    expect((await run('outer', { order: { ref: 'anns' } })).error).toContain('in more ways than can be checked');
    expect(given).toEqual([]);
  });

  it.each([7.5, -1.5, true, false, 1e21, 2 ** 53, [7.5], { of: true }])('does not start for an item whose id is no id: %j', async (id) => {
    for (const input of [{ doc: cel('item.id') }, { doc: cel('item') }, { doc: cel('item.name') }]) {
      flow('outer', ['items'], [each(input, { flowName: 'take_unsaid' })]);
      expect((await run('outer', { items: [{ id: 'anns', name: 'n' }, { id, name: 'n' }] })).error).toContain('is neither text nor a whole number');
    }
    expect([given, reads]).toEqual([[], []]);
    flow('outer', ['items'], [each({ doc: 'fixed' }, { flowName: 'take_unsaid' })]);
    expect((await run('outer', { items: [{ id }] })).success).toBe(true);
  });

  it('does not start where the called flow nests its steps too deep to be listed', async () => {
    const nested = (depth: number, last: unknown): any => (depth === 0 ? last
      : { id: `l${depth}`, label: 'l', type: 'loop', config: { collection: [1], iteratorVariable: `i${depth}`, body: { nodes: [nested(depth - 1, last)], edges: [] } } });
    flow('take_deep', ['doc'], [nested(33, { ...update(cel('doc')), label: 'w' })], SYSTEM);
    flow('outer', ['order'], [call({ doc: cel('order.ref') }, 'take_deep')]);
    expect((await run('outer', { order: { ref: 'anns' } })).error).toContain('at more places than can be checked');
    // A flow of the user's own whose deep steps may call one that runs as the system.
    flow('take_deep', ['doc'], [nested(33, { ...call({ doc: cel('doc') }, 'take_unsaid'), label: 'c' })]);
    flow('outer', ['order'], [call({ doc: cel('order.ref') }, 'take_deep')]);
    expect((await run('outer', { order: { ref: 'anns' } })).error).toContain('at more places than can be checked');
    expect(given).toEqual([]);
  });

  it('is asked in time of a long list', async () => {
    flow('outer', ['items', 'words'], [each({ a: cel('item.name + "x"'), b: cel('words'), c: cel('items.size() + i') }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
    const items = Array.from({ length: 2000 }, (_, at) => ({ id: at === 1999 ? 7.5 : `row${at}`, name: 'n', at }));
    const begun = performance.now();
    expect((await run('outer', { items, words: Array.from({ length: 2000 }, (_, at) => `w${at}`) })).error).toContain('is neither text');
    items[1999]!.id = 'row1999';
    flow('outer_last', ['items', 'words'], [each({ a: cel('item.name + "x"'), b: cel('words'), c: cel('i == 1999 ? int(item.id.substring(3, 4)) : 0') }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
    expect((await run('outer_last', { items, words: Array.from({ length: 2000 }, (_, at) => `w${at}`) })).error).toContain("the input 'c'");
    expect(performance.now() - begun).toBeLessThan(5000);
    expect(given).toEqual([]);
  });

  it('does not start for the id of another item of the list, nor for one its flow sets to a variable that nothing shows', async () => {
    flow('take_kept', ['doc'], [{ id: 'keep', type: 'assignment', config: { assignments: { kept: cel('doc + ""') } } }, see], SYSTEM);
    flow('outer', ['items'], [each({ doc: cel('item.next') }, { flowName: 'take_kept' })]);
    expect((await run('outer', { items: [{ id: 'a', next: 'b' }, { id: 'b' }] })).error).toContain('Declare `itemObject`');
    expect(given).toEqual([]);
  });

  it('a whole number is an item\'s own id where it is the one of the item that start is for', async () => {
    const items = [{ id: 7, n: 1 }, { id: 1, n: 5 }, { id: 2n, n: 5 }];
    flow('by_id', ['items'], [each({ doc: cel('item.id') }, { flowName: 'take_unsaid' })]);
    flow('by_text', ['items'], [each({ doc: cel('string(item.id)') }, { flowName: 'take_unsaid' })]);
    flow('by_place', ['items'], [each({ doc: cel('items[0 + 1].id') }, { flowName: 'take_unsaid' })]);
    for (const name of ['by_id', 'by_text', 'by_place']) expect((await run(name, { items })).error, name).toContain('Declare `itemObject`');
    expect(given).toEqual([]);
    // The count is the id of another item, and then a count and a value written out are the id of this one.
    flow('counted', ['items'], [each({ n: cel('item.n'), at: cel('i'), level: 7, word: '7' }, { flowName: 'take_unsaid', indexVariable: 'i' })]);
    const result = await run('counted', { items: [...items, { id: 3, n: 0 }] });
    expect(result.success, result.error).toBe(true);
    expect(given).toHaveLength(4);
  });

  it('an own id at a place the called flow reads is asked of its object, and stops at any other place', async () => {
    flow('take_two', ['doc', 'rows'], [update(cel('doc')), { ...update(cel('rows[0].id')), id: 'first' }], SYSTEM);
    const outer = (input: Record<string, unknown>) => flow('outer', ['items'], [each(input, { flowName: 'take_two' })]);
    outer({ doc: cel('item.id'), rows: cel('items.filter(q, q.id == item.id)') });
    const started = await run('outer', { items: [{ id: 'anns' }, { id: 'shared' }] });
    expect(started.success, started.error).toBe(true);
    expect(reads.map(({ ids }) => ids)).toEqual([['anns', 'shared']]);
    outer({ doc: cel('item.id'), rows: cel('items') });
    expect((await run('outer', { items: [{ id: 'anns' }] })).success).toBe(true);
    expect((await run('outer', { items: [{ id: 'anns' }, { id: 'shared' }] })).error).toContain('Declare `itemObject`');
  });

  it('an own id that is no text and no whole number, where the called flow shows the object, is named as such', async () => {
    flow('outer', ['items'], [each({ doc: cel('item.id'), other: cel('items') })]);
    expect((await run('outer', { items: [{ id: ['anns'] }] })).error).toContain('neither text nor a whole number');
    flow('unsaid', ['items'], [each({ doc: cel('item.id') }, { flowName: 'take_unsaid' })]);
    expect((await run('unsaid', { items: [{ id: ['anns'] }] })).error).toContain('Declare `itemObject`');
  });

  it.each([
    ['with what holds the list', 'order', false],
    ['with the list', 'order["lines"]', false],
    ['at its place in the list', 'order.lines[0].id', false],
    ['but only another member of what holds the list', 'order.name', true],
    ['but only another member, by its key', 'order["name"] + ""', true],
  ])('an item\'s own id of a list inside a value, handed on %s', async (_how, source, started) => {
    flow('outer', ['order'], [each({ doc: cel(source) }, { flowName: 'take_unsaid', collection: cel('order.lines') })]);
    const result = await run('outer', { order: { name: 'n', lines: [{ id: 'anns' }] } });
    expect(result.success, result.error).toBe(started);
    if (!started) expect(result.error).toContain('Declare `itemObject`');
  });

  it('starts for an item\'s own id where it and every flow it calls run as the user', async () => {
    flow('take_unsaid', ['doc'], [see]);
    flow('outer', ['items'], [each({ doc: cel('item.id') }, { flowName: 'take_unsaid' })]);
    expect((await run('outer', { items: [{ id: 'bens' }] })).success).toBe(true);
  });

  it('an item\'s own id whose object only a flow that runs as the user shows is asked of that user too', async () => {
    flow('between', ['doc'], [update(cel('doc')), { ...call({ doc: cel('doc') }, 'take_unsaid') }]);
    flow('outer', ['items'], [each({ doc: cel('item.id') }, { flowName: 'between' })]);
    expect((await run('outer', { items: [{ id: 'bens' }] })).error).toContain(REFUSED);
    expect(given).toEqual([]);
    expect((await run('outer', { items: [{ id: 'anns' }] })).success).toBe(true);
  });
});
