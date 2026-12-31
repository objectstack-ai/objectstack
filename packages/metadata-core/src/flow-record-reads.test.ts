// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { MapConfigSchema, LoopConfigSchema, TryCatchConfigSchema } from '@objectstack/spec/automation';
import { flowBindings, flowRecordReads, hidesSteps, itemNameOf, handedOnVariable, mapPlaces, MAX_WALK_WORK, placeOfSlot } from './flow-record-reads.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const flow = (inputs: Array<string | Record<string, unknown>>, nodes: unknown[], more: Record<string, unknown> = {}) => ({
  variables: inputs.map((input) => ({ type: 'json', isInput: true, ...(typeof input === 'string' ? { name: input } : input) })), nodes, edges: [], ...more,
});
const update = (id: unknown, objectName = 'claim') => ({ id: 'u', type: 'update_record', config: { objectName, filter: { id } } });
const call = (flowName: string, input: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ id: 'c', type: 'subflow', config: { flowName, input, ...more } });
const map = (flowName: string, collection: string, input: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ id: 'm', type: 'map', config: { flowName, collection: cel(collection), input, ...more } });
/** `input path object`, with `!` for a read by the system and `*` for one marked `inside`. */
const readsOf = (root: unknown, flows: Record<string, unknown> = {}) =>
  flowRecordReads({ key: 'root', flow: root }, ({ name }) => (flows[name] ? { key: name, flow: flows[name] } : null))
    .map((read) => `${[read.input, ...read.path.map((part) => part ?? '[]')].join('.')} ${read.object}${read.bySystem ? '!' : ''}${read.inside ? '*' : ''}`);

describe('flowRecordReads: where an input holds the id of a row', () => {
  it('the input itself, by its declaration and by a step', () => {
    expect(readsOf(flow([{ name: 'doc', objectName: 'claim' }], [update(cel('doc'), 'order')]))).toEqual(['doc claim', 'doc order']);
    expect(readsOf(flow(['a', 'b'], [update({ $eq: cel('a') }), update({ $in: cel('vars.b') })], { runAs: 'system' }))).toEqual(['a claim!', 'b.[] claim!']);
  });

  it('an entry of a list of ids written out, and a filter in `$and` or `$or`', () => {
    expect(readsOf(flow(['a', 'b'], [update({ $in: [cel('a'), cel('b.ref'), 'x'] })]))).toEqual(['a claim*', 'b.ref claim*']);
    const filter = { $and: [{ id: cel('a') }, { $or: [{ id: { $in: cel('b') } }, { name: cel('c') }] }] };
    expect(readsOf(flow(['a', 'b', 'c'], [{ id: 'u', type: 'update_record', config: { objectName: 'claim', filter } }]))).toEqual(['a claim*', 'b.[] claim*']);
  });

  it('a member of it, and an item of a list in it', () => {
    expect(readsOf(flow(['order'], [update(cel('order.ref')), update(cel('order["ref 2"]')), update(cel('order.lines[0].id')), update(cel('order.lines[i].id'))])))
      .toEqual(['order.ref claim*', 'order.ref 2 claim*', 'order.lines.0.id claim*', 'order.lines.[].id claim*']);
  });

  it('an item of a loop, and of a loop over a member of that item', () => {
    const inner = { id: 'l2', type: 'loop', config: { collection: cel('row.lines'), iteratorVariable: 'line', body: { nodes: [update(cel('line.id'))], edges: [] } } };
    const outer = { id: 'l1', type: 'loop', config: { collection: cel('rows'), iteratorVariable: 'row', body: { nodes: [update(cel('row')), inner], edges: [] } } };
    expect(readsOf(flow(['rows'], [outer]))).toEqual(['rows.[] claim*', 'rows.[].lines.[].id claim*']);
  });

  it('an item of a loop that names none, by the name the engine gives it', () => {
    const loop = (collection: string, nodes: unknown[], more: Record<string, unknown> = {}) => ({ id: 'l', type: 'loop', config: { collection: cel(collection), body: { nodes }, ...more } });
    expect(readsOf(flow(['rows'], [loop('rows', [update(cel('item.ref'))])]))).toEqual(['rows.[].ref claim*']);
    expect(readsOf(flow(['rows'], [loop('rows', [loop('item', [update(cel('item'))])])]))).toEqual(['rows.[] claim*', 'rows.[].[] claim*']);
    expect(readsOf(flow(['rows'], [loop('rows', [call('x', { doc: cel('item') })])]), { x: flow(['doc'], [update(cel('doc.id'))]) })).toEqual(['rows.[].id claim*']);
    expect(readsOf(flow(['item'], [update(cel('item')), loop('rows', [])])), 'an input of that name is asked for as before').toEqual(['item claim']);
    expect(readsOf(flow(['item'], [update(cel('item')), loop('rows', [], { iteratorVariable: 'item' })]))).toEqual(['item claim*']);
    expect(readsOf(flow(['item'], [update(cel('item')), map('x', 'rows', {})]))).toEqual(['item claim*']);
    const region = { nodes: [], edges: [] };
    const named = LoopConfigSchema.parse({ collection: cel('rows'), body: { ...region, nodes: [{ id: 'n', type: 'end', label: 'n' }] } }).iteratorVariable;
    expect([itemNameOf({}), itemNameOf({}), itemNameOf({ iteratorVariable: '' })]).toEqual([named, MapConfigSchema.parse({ collection: cel('rows'), flowName: 'f' }).iteratorVariable, 'item']);
  });

  it('the item an error names in a loop, and not outside one', () => {
    const attempt = (id: string, more: Record<string, unknown> = {}) => ({ id: 't', type: 'try_catch', config: { try: { nodes: [] }, catch: { nodes: [update(cel(id))] }, ...more } });
    const loop = (nodes: unknown[], more: Record<string, unknown> = {}) => ({ id: 'l', type: 'loop', config: { collection: cel('rows'), body: { nodes }, ...more } });
    expect(readsOf(flow(['rows'], [loop([attempt('vars["$error"].item.ref')])]))).toEqual(['rows.[].ref claim*']);
    expect(readsOf(flow(['rows'], [loop([attempt('err.item', { errorVariable: 'err' })], { iteratorVariable: 'row' })]))).toEqual(['rows.[] claim*']);
    expect(readsOf(flow(['rows'], [loop([]), attempt('vars["$error"].item.ref')]))).toEqual([]);
    const inner = { id: 'l2', type: 'loop', config: { collection: cel('row.lines'), body: { nodes: [attempt('vars["$error"].item.ref')] } } };
    expect(readsOf(flow(['rows'], [loop([inner], { iteratorVariable: 'row' })])), 'the nearest loop').toEqual(['rows.[].lines.[].ref claim*']);
    expect(flowBindings(flow([], [loop([attempt('x')])]))[1]?.to).toBe(`${TryCatchConfigSchema.parse({ try: { nodes: [{ id: 'n', type: 'end', label: 'n' }], edges: [] } }).errorVariable}.item`);
  });

  it('the list of a loop with no steps in it', () => {
    expect(readsOf(flow(['rows'], [{ id: 'l', type: 'loop', config: { collection: 'rows' } }, update(cel('vars["$loopItems"][0].ref'))]))).toEqual(['rows.0.ref claim*']);
  });

  it.each<[string, Array<Record<string, unknown>>, unknown[], string[]]>([
    ['copied', [{ 'x.y': cel('doc') }, { z: cel('x') }], [update(cel('z.y')), update(cel('z.w'))], ['doc claim*']],
    ['copied twice, deeper', [{ 'a.b.c': cel('doc') }, { d: cel('a') }, { e: cel('d.b') }], [update(cel('e.c'))], ['doc claim*']],
    ['the steps the other way round', [{ e: cel('d.b') }, { d: cel('a') }, { 'a.b.c': cel('doc') }], [update(cel('e.c'))], ['doc claim*']],
    ['a place in a list', [{ list: [], 'list.0': cel('doc') }], [update(cel('list[0]')), update(cel('list[i].ref'))], ['doc claim*', 'doc.ref claim*']],
    ['a list of ids', [{ list: [], 'list.0': cel('doc') }], [update({ $in: cel('list') })], ['doc claim*']],
    ['a list walked', [{ list: [], 'list.0.ref': cel('doc') }], [{ id: 'l', type: 'loop', config: { collection: cel('list'), body: { nodes: [update(cel('item.ref')), update(cel('item.w'))] } } }], ['doc claim*']],
    ['a list of rows of a map', [{ list: [], 'list.0.id': cel('doc') }], [map('x', 'list', {}, { itemObject: 'claim' })], ['doc claim*']],
    ['set from it by its new name', [{ 'x.0': cel('doc') }, { z: cel('x') }, { w: cel('z[0].b') }], [update(cel('w'))], ['doc.b claim*']],
    ['set from it by a key that is left open', [{ 'x.a': cel('doc') }, { w: cel('x[k]') }], [update(cel('w.b')), update(cel('x[k].c'))], ['doc.b claim*', 'doc.c claim*']],
    ['what goes on after such a key', [{ 'x.a.b': cel('doc') }, { w: cel('x[k]') }], [update(cel('w.b'))], ['doc claim*']],
    ['set from a place in it that is left open', [{ 'x.0': cel('doc') }, { w: cel('x[i].b') }], [update(cel('w'))], ['doc.b claim*']],
    ['handed on', [{ 'x.y': cel('doc') }], [call('x', { row: cel('x') })], ['doc order*']],
    ['no item of a list', [{ 'x.y': cel('doc') }], [{ id: 'l', type: 'loop', config: { collection: cel('x'), body: { nodes: [update(cel('item'))] } } }], []],
    ['no variable of the input', [{ 'x.y': cel('other') }, { z: cel('x') }], [update(cel('z.y'))], []],
  ])('a variable whose name goes on from another one\'s: %s', (_how, sets, nodes, expected) => {
    const steps = sets.map((assignments, at) => ({ id: `s${at}`, type: 'assignment', config: { assignments } }));
    expect(readsOf(flow(['doc'], [...steps, ...nodes]), { x: flow(['row'], [update(cel('row.y'), 'order'), update(cel('row.w'))]) })).toEqual(expected);
  });

  it('such names that have no end, or are too many, are told', () => {
    const lost = (nodes: unknown[]) => flowRecordReads({ key: 'root', flow: flow(['doc'], nodes) }, () => null).map(({ input, unfollowed }) => [input, unfollowed ?? false]);
    const set = (assignments: Record<string, unknown>) => ({ id: 's', type: 'assignment', config: { assignments } });
    expect(lost([set({ 'x.y': cel('doc') }), set({ 'x.z': cel('x') }), update(cel(`x${'.z'.repeat(70)}.y`))])).toEqual([['doc', true]]);
    expect(lost([set({ 'x.z': cel('x'), 'x.n': 1 }), update(cel('x.z.w'))])).toEqual([]);
    expect(lost([set({ [`x${'.y'.repeat(70)}`]: cel('doc') }), update(cel('other'))])).toEqual([['doc', true]]);
    const many = Object.fromEntries(Array.from({ length: 100 }, (_, at) => [[`x.m${at}`, cel('doc')], [`z${at}`, cel('x')]]).flat());
    expect(lost([set(many), update(cel('other'))])).toEqual([['doc', true]]);
    const names = Object.fromEntries(Array.from({ length: 2000 }, (_, at) => [`x.m${at}`, cel('doc')]));
    expect(lost([set(names), ...Array.from({ length: 2000 }, () => update(cel('x[k].ref')))])).toContainEqual(['doc', true]);
  });

  it('an item of a map that names the object of its items', () => {
    expect(readsOf(flow(['rows'], [map('x', 'rows', {}, { itemObject: 'claim' })]))).toEqual(['rows.[].id claim*']);
  });

  it('a variable an `assignment` sets to one place, also to another such variable', () => {
    const set = (assignments: Record<string, unknown>) => ({ id: 's', type: 'assignment', config: { assignments } });
    expect(readsOf(flow(['order'], [set({ ref: cel('order.ref') }), update(cel('ref'))]))).toEqual(['order.ref claim*']);
    expect(readsOf(flow(['doc'], [set({ a: cel('doc') }), set({ b: cel('vars["a"]') }), update(cel('b'))]))).toEqual(['doc claim*']);
    expect(readsOf(flow(['rows'], [set({ list: cel('rows') }), map('x', 'list', {}, { itemObject: 'claim' })]))).toEqual(['rows.[].id claim*']);
    // On a way that does not pass the step, the name is what it was.
    expect(readsOf(flow(['doc', 'order'], [set({ doc: cel('order.ref'), 'order.head': cel('doc') }), update(cel('doc')), update(cel('order.head.id'))])))
      .toEqual(['doc claim', 'order.ref claim*', 'doc.id claim*', 'order.ref.id claim*', 'order.head.id claim*']);
    expect(readsOf(flow(['doc'], [set({ a: cel('doc + ""'), b: 'doc' }), update(cel('a')), update(cel('b'))]))).toEqual([]);
  });

  it('the declared object of an input, and not the one of a variable that is no input under the same name', () => {
    const variables = [{ name: 'doc', type: 'text', isInput: true }, { name: 'doc', type: 'text', objectName: 'claim' }];
    expect(readsOf({ ...flow([], []), variables })).toEqual([]);
  });

  it('what a called flow reads of what it is handed, by who that flow runs as', () => {
    const flows = { last: flow(['doc'], [update(cel('doc.id'))], { runAs: 'system' }), between: flow(['row'], [call('last', { doc: cel('row') })]) };
    expect(readsOf(flow(['order'], [call('between', { row: cel('order.head') })]), flows)).toEqual(['order.head.id claim!*']);
    expect(readsOf(flow(['rows'], [map('last', 'rows', { doc: cel('item') })]), flows)).toEqual(['rows.[].id claim!*']);
  });

  it('what steps hand on to the same input of a flow, each different value', () => {
    const x = flow(['doc'], [update(cel('doc'))]);
    expect(readsOf(flow(['a', 'b'], [call('x', { doc: cel('vars["a"]') }), call('x', { doc: cel('a') }), call('x', { doc: cel('b') }), call('x', { doc: cel('a') })]), { x })).toEqual(['a claim*', 'a claim', 'b claim']);
    expect(readsOf(flow(['a', 'b'], [map('x', 'a', { doc: cel('one') }, { iteratorVariable: 'one' }), map('x', 'b', { doc: cel('one') }, { iteratorVariable: 'one' })]), { x }).filter((read) => !read.endsWith('*')))
      .toEqual(['a.[] claim', 'b.[] claim']);
    expect(readsOf(flow(['a'], [call('x', { doc: cel('a') }), call('y', { doc: cel('a') })]), { x, y: flow(['doc'], [update(cel('doc'), 'order')]) })).toEqual(['a claim', 'a order']);
  });

  it('nothing for what is computed, for a name bound again and for a flow that is not there', () => {
    expect(readsOf(flow(['doc'], [update(cel('doc + "x"')), update('doc'), call('gone', { doc: cel('doc') })]))).toEqual([]);
    expect(readsOf(flow(['doc'], [{ id: 'l', type: 'loop', config: { collection: cel('f(doc)'), iteratorVariable: 'row' } }, update(cel('row.id'))]))).toEqual([]);
  });

  it('comes to an end where flows call each other, and where a loop walks its own item', () => {
    const one = flow(['doc'], [update(cel('doc')), call('two', { doc: cel('doc.next') })]);
    const flows = { two: flow(['doc'], [call('one', { doc: cel('doc.next') })]), one };
    expect(readsOf(flow(['doc'], [call('one', { doc: cel('doc') })]), flows)).toEqual(['doc claim', 'doc.next.next claim*', 'doc.next.next.next.next claim*', 'doc.next.next.next.next.next.next claim*']);
    const self = { id: 'l', type: 'loop', config: { collection: cel('row'), iteratorVariable: 'row' } };
    expect(readsOf(flow(['row'], [self, update(cel('row'))]))).toEqual(['row claim*', 'row.[] claim*']);
  });
});

describe('flowRecordReads: many lists, many flows', () => {
  const loop = (collection: string, nodes: unknown[] = [], iteratorVariable = 'item') =>
    ({ id: 'l', type: 'loop', config: { collection: cel(collection), iteratorVariable, body: { nodes, edges: [] } } });
  /** The reads of `root`, for a step or for a `door`, and whether the walk came to the end of the work it may do. */
  const readsIn = (root: unknown, flows: Record<string, unknown> = {}, atTheEnd = false, door = false) => {
    const work = { done: 0, ...(door ? { asItIsUncounted: true as const } : {}) };
    const reads = flowRecordReads({ key: 'root', flow: root }, ({ name }) => (flows[name] ? { key: name, flow: flows[name] } : null), work);
    expect(work.done === MAX_WALK_WORK).toBe(atTheEnd);
    return reads;
  };
  const members = (count: number) => Array.from({ length: count }, (_, at) => loop(`item.c${at}`));

  it('a name bound to a list and to three members of its item stands for each of them', () => {
    const reads = readsIn(flow(['rows'], [loop('rows', [...members(3), update(cel('item.id'))])]));
    expect(reads).toHaveLength(16);
    expect(reads.some(({ unfollowed }) => unfollowed)).toBe(false);
    expect(reads.map(({ path }) => path.join('.'))).toEqual(expect.arrayContaining(['.id', '.c0..id', '.c2..c0..c1..id']));
  });

  const set = (assignments: Record<string, string>, id = 's') =>
    ({ id, type: 'assignment', config: { assignments: Object.fromEntries(Object.entries(assignments).map(([to, from]) => [to, cel(from)])) } });
  const read = update(cel('cur.ref'));
  const again: Record<string, unknown[]> = {
    'a variable set to a member of itself in a loop': [set({ cur: 'row' }), loop('n', [set({ cur: 'cur.parent' })], 'i'), read],
    'an input set to a member of itself in a loop': [loop('n', [set({ row: 'row.parent' })], 'i'), update(cel('row.ref'))],
    'two variables, each set to a member of the other': [set({ cur: 'row' }), loop('n', [set({ b: 'cur.parent' }), set({ cur: 'b.parent' })], 'i'), read],
    'two variables, set in two loops inside a third': [set({ cur: 'row' }), loop('n', [loop('n', [set({ b: 'cur.parent' })], 'j'), loop('n', [set({ cur: 'b' })], 'k')], 'i'), read],
    'an inner loop over a member of its own item': [loop('n', [loop('cur.children', [], 'cur')], 'i'), loop('row', [], 'cur'), read],
    'two loops, one in the other, inside a third': [loop('row', [], 'cur'), loop('n', [loop('cur.a', [loop('cur.b', [], 'cur')], 'cur')], 'i'), read],
    'two loops that take from each other, one in the other, inside a third': [loop('row', [], 'cur'), loop('n', [loop('cur.a', [loop('p.b', [], 'cur')], 'p')], 'i'), read],
    'a loop that binds one of two variables anew, while the other keeps what it holds': [loop('list', [set({ cur: 'row' }), set({ row: 'cur.parent' })], 'cur'), update(cel('row.ref'))],
    'the same with two loops, one in the other': [loop('list', [loop('row', [set({ row: 'cur.parent' })], 'cur')], 'cur'), update(cel('row.ref'))],
  };
  it.each(Object.keys(again))('says that it did not follow what goes further in each time: %s', (how) => {
    const reads = readsIn(flow(['row', 'n'], again[how]!));
    expect(reads.filter(({ unfollowed }) => unfollowed)).toEqual([{ input: 'row', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true }]);
  });

  it('a way back in the flow runs the steps on it again, and no other', () => {
    const ask = (id: string) => ({ id, type: 'approval', config: {} });
    const edges = [['s', 'set'], ['set', 'ask'], ['ask', 'set', 'back'], ['ask', 'after'], ['after', 'u']].map(([source, target, type = 'default']) => ({ source, target, type }));
    const looped = (nodes: unknown[]) => readsIn({ ...flow(['row'], [set({ cur: 'row' }), ...nodes, read]), edges }).some(({ unfollowed }) => unfollowed);
    expect(looped([set({ cur: 'cur.parent' }, 'set'), ask('ask')])).toBe(true);
    expect(looped([{ ...loop('n', [set({ cur: 'cur.parent' })], 'i'), id: 'set' }, ask('ask')])).toBe(true);
    expect(looped([set({ cur: 'cur.parent' }, 'aside'), set({ x: 'row' }, 'set'), ask('ask')])).toBe(false);
    expect(looped([set({ x: 'row' }, 'set'), ask('ask'), set({ cur: 'cur.parent' }, 'after')])).toBe(false);
  });

  it.each([
    ['a step that runs once', [set({ cur: 'row' }), set({ cur: 'cur.parent' }), read]],
    ['a loop that binds the name anew each time', [loop('row', [set({ cur: 'cur.parent' })], 'cur'), read]],
    ['a loop inside one that binds the name anew', [loop('n', [loop('row', [loop('cur.children', [], 'cur')], 'cur')], 'i'), read]],
    ['a circle that goes no further in', [set({ x: 'row' }), set({ y: 'row' }), loop('n', [set({ x: 'x' }), set({ x: 'y' }), set({ y: 'x' })], 'i'), update(cel('x.ref'))]],
    ['two loops that do not run each other', [loop('row', [], 'cur'), loop('n', [set({ b: 'cur.parent' })], 'i'), loop('n', [set({ cur: 'b' })], 'j'), read]],
  ])('follows to the end: %s', (_how, nodes) => {
    const reads = readsIn(flow(['row', 'n'], nodes));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.some(({ unfollowed }) => unfollowed)).toBe(false);
  });

  it('regions nested deeper than their steps are listed', () => {
    const nested = (depth: number): unknown => (depth === 0 ? update(cel('row')) : loop('n', [nested(depth - 1)], `i${depth}`));
    expect(readsIn(flow(['row', 'n'], [nested(32)]))).toEqual([{ input: 'row', path: [], object: 'claim', bySystem: false }]);
    expect(readsIn(flow(['row', 'n'], [nested(33)])).map(({ input, unfollowed }) => [input, unfollowed])).toEqual([['row', true], ['n', true]]);
    const last = nested(31) as { config: { body: { nodes: unknown[] } } };
    expect(hidesSteps(flow([], [last]))).toBe(false);
    expect(hidesSteps(flow([], [nested(33)]))).toBe(true);
  });

  it('a variable set from the one before it, however many: says where it stopped', () => {
    const chain = (count: number) => readsIn(flow(['v0'], [...Array.from({ length: count }, (_, at) => set({ [`v${at + 1}`]: `v${at}` })), update(cel(`v${count}`))]));
    expect(chain(100)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true }]);
    expect(chain(30_000)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true }]);
  });

  it('a place reached in many ways is one place, and where the ways are too many it says so', () => {
    const stages = (count: number, each: number) => readsIn(flow(['v0'], [
      ...Array.from({ length: count * each }, (_, at) => set({ [`v${Math.floor(at / each) + 1}`]: `v${Math.floor(at / each)}` })), update(cel(`v${count}`)),
    ]));
    for (const [count, each] of [[8, 2], [5, 3], [11, 2]] as const) expect(stages(count, each)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true }]);
    expect(stages(40, 2).filter(({ unfollowed }) => unfollowed)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true, ways: true }]);
    // As many places as are followed, and another way to one of them.
    const many = Array.from({ length: 128 }, (_, at) => set({ b: `a.k${at}` }));
    const all128 = readsIn(flow(['v0'], [set({ a: 'v0' }), ...many, set({ b: 'a.k0' }), set({ c: 'a.k0' }), set({ b: 'c' }), update(cel('b'))]));
    expect([all128.length, all128.some(({ unfollowed }) => unfollowed)]).toEqual([128, false]);
    // Each of many variables set from each of the others.
    const all = Array.from({ length: 40 }, (_, at) => at);
    expect(readsIn(flow(['v0'], [...all.flatMap((from) => all.map((to) => set({ [`v${to}`]: `v${from}` }))), update(cel('v7'))])).some(({ ways }) => ways)).toBe(true);
  });

  it('a place of very many parts', () => {
    expect(readsIn(flow(['v0'], [update(cel(`v0${'.k'.repeat(20_000)}`))]))).toHaveLength(1);
  });

  it('many ways back in a flow', () => {
    const nodes = Array.from({ length: 5000 }, (_, at) => set({ [`v${at + 1}`]: 'v0.next' }, `n${at}`));
    const edges = nodes.flatMap(({ id }, at) => [{ source: id, target: `n${at + 1}`, type: 'default' }, { source: `n${at + 1}`, target: id, type: 'back' }]);
    expect(readsIn({ ...flow(['v0'], [...nodes, update(cel('v9'))]), edges })).toHaveLength(1);
  });

  it('says so too where the places handed on through many flows are more than it joins', () => {
    const names = Array.from({ length: 6 }, (_, at) => `f${at}`);
    // 200 places in each flow, handed on by 200 steps: no flow alone reads more than is followed.
    const own = Array.from({ length: 200 }, (_, at) => update(cel(`rows.c${at}`)));
    const all = Object.fromEntries(names.map((name, at) => [name, flow(['rows'], [
      ...(at === 5 ? own : []), ...Array.from({ length: 200 }, (__, by) => call(names[at + 1] ?? 'gone', { rows: cel(`rows.m${by}`) }))])]));
    const reads = readsIn(all.f0, all, true);
    expect(reads).toContainEqual({ input: 'rows', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true });
  });

  it.each([6, 60, 600])('%i members bound to the same name: says that it did not follow them all', (count) => {
    const reads = readsIn(flow(['rows', 'other'], [loop('rows', [...members(count), update(cel('item.id'))]), update(cel('other.id'))]));
    expect(reads.filter(({ unfollowed }) => unfollowed)).toEqual([{ input: 'rows', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true }]);
    expect(reads.filter(({ input }) => input === 'other')).toEqual([{ input: 'other', path: ['id'], object: 'claim', bySystem: false, inside: true }]);
    expect(reads.length).toBeLessThan(300);
  });

  it('a name bound to a member of an item that was not followed is not followed either', () => {
    const reads = readsIn(flow(['rows'], [loop('rows', members(6)), loop('item.lines', [update(cel('line.id'))], 'line')]));
    expect(reads.some(({ unfollowed }) => unfollowed)).toBe(true);
  });

  it('a name of its own for each loop: all of them, however many', () => {
    const own = Array.from({ length: 600 }, (_, at) => loop(`row.c${at}`, [update(cel(`r${at}.id`))], `r${at}`));
    const reads = readsIn(flow(['rows'], [loop('rows', own.slice(0, 200), 'row')]));
    expect(reads).toHaveLength(200);
    expect(readsIn(flow(['rows'], [loop('rows', own, 'row')])).some(({ unfollowed }) => unfollowed)).toBe(true);
  });

  it('a list that is an input is always followed', () => {
    const reads = readsIn(flow(['rows', 'more'], [loop('rows', members(6)), loop('more'), update(cel('item'))]));
    expect(reads.map(({ input, path }) => [input, ...path])).toEqual(expect.arrayContaining([['rows', null], ['more', null]]));
  });

  it('more lists that are inputs than the places one name is followed to', () => {
    const inputs = Array.from({ length: 200 }, (_, at) => `r${at}`);
    const reads = readsIn(flow(inputs, [...inputs.map((input) => loop(input)), update(cel('item'))]));
    expect(reads.map(({ input, path }) => [input, ...path])).toEqual(inputs.map((input) => [input, null]));
  });

  it('many places handed on by many steps, through many flows', () => {
    const names = Array.from({ length: 20 }, (_, at) => `f${at}`);
    const all = Object.fromEntries(names.map((name, at) => [name, flow(['rows'], [loop('rows', [...members(6), update(cel('item.id')),
      ...Array.from({ length: 60 }, () => call(names[at + 1] ?? names[0]!, { rows: cel('item') }))])])]));
    expect(readsIn(all.f0, all, true).some(({ unfollowed }) => unfollowed)).toBe(true);
  });

  it('a door is told of an input handed on as it is, or item by item, beside any number of places that are not', () => {
    const names = Array.from({ length: 8 }, (_, at) => `f${at}`);
    const handed = { rows: cel('item'), order: cel('order'), claims: cel('claims') };
    const all = Object.fromEntries(names.map((name, at) => [name, flow(['rows', 'order', 'claims'], [
      loop('rows', [...members(300), update(cel('item.id')), ...Array.from({ length: 60 }, () => call(names[at + 1] ?? 'gone', handed))]),
      update(cel('order.ref')), update(cel('claims[0].ref')),
      ...(at === 7 ? [update(cel('order'), 'order'), map('last', 'claims', { doc: cel('one') }, { iteratorVariable: 'one' })] : []),
    ])]));
    const reads = readsIn(all.f0, { ...all, last: flow(['doc'], [update(cel('doc'), 'last')]) }, true, true);
    expect(reads.some(({ unfollowed }) => unfollowed)).toBe(true);
    expect(reads.filter(({ inside }) => !inside)).toEqual([
      { input: 'order', path: [], object: 'order', bySystem: false }, { input: 'claims', path: [null], object: 'last', bySystem: false },
    ]);
  });

  it('once the work is done, a door is told of what is handed on as it is, and a step that it was not followed', () => {
    const last = flow(['doc'], [update(cel('doc'), 'last')]);
    const root = flow(['rows', 'claims', 'order'], [loop('rows', members(8000)), map('last', 'claims', { doc: cel('one') }, { iteratorVariable: 'one' }), call('last', { doc: cel('order') })]);
    expect(readsIn(root, { last }, true, true).filter(({ inside }) => !inside)).toEqual([
      { input: 'claims', path: [null], object: 'last', bySystem: false }, { input: 'order', path: [], object: 'last', bySystem: false },
    ]);
    const step = readsIn(root, { last }, true);
    expect(step.filter(({ inside }) => !inside)).toEqual([]);
    expect(step.filter(({ object, unfollowed }) => object === 'last' && unfollowed).map(({ input }) => input)).toEqual(['claims', 'order']);
  });

  it.each([[8, 20, 20, 50_400], [8, 60, 50, 126_000], [8, 120, 100, 252_000], [8, 600, 200, 504_000]])(
    'an input handed on as it is, again and again, is joined once: %i flows, %i calls, %i reads of each input', (count, calls, own, counted) => {
      const inputs = ['a', 'b', 'c'];
      const handed = Object.fromEntries(inputs.map((input) => [input, cel(input)]));
      const all = Object.fromEntries(Array.from({ length: count }, (_, at) => [`f${at}`, flow(inputs, [
        ...inputs.flatMap((input) => Array.from({ length: own }, (__, by) => update(cel(input), `o${at}_${by}`))),
        ...Array.from({ length: calls }, () => call(`f${at + 1}`, handed))])]));
      const work = { done: 0 };
      const reads = flowRecordReads({ key: 'f0', flow: all.f0 }, ({ name }) => (all[name] ? { key: name, flow: all[name] } : null), work);
      expect([reads.length, reads.some(({ inside }) => inside), work.done]).toEqual([count * own * 3, false, counted]);
    });

  it('inputs handed on under each other\'s names: a step counts what is joined, a door is told of every read', () => {
    const inputs = Array.from({ length: 10 }, (_, at) => `k${at}`);
    const all = Object.fromEntries(Array.from({ length: 8 }, (_, at) => [`f${at}`, flow(inputs, [
      ...inputs.flatMap((input) => Array.from({ length: 10 }, (__, by) => update(cel(input), `o${at}_${input}_${by}`))),
      ...inputs.map((___, by) => call(`f${at + 1}`, Object.fromEntries(inputs.map((input, to) => [input, cel(inputs[(to + by) % 10]!)]))))])]));
    const door = readsIn(all.f0, all, false, true);
    // Its own ten of each input, and every one of the seven flows after it.
    expect([door.length, door.some(({ inside }) => inside)]).toEqual([10 * (10 + 7 * 100), false]);
    const step = readsIn(all.f0, all, true);
    expect(step.filter(({ unfollowed }) => unfollowed).map(({ input }) => input).sort()).toEqual([...inputs].sort());
  });

  /** `count` flows, each called by the one before it in `calls` steps, with `lists` loops over members of one item that share its name. */
  const inARow = (count: number, lists: number, calls: number) => Object.fromEntries(Array.from({ length: count }, (_, at) => [`f${at}`, flow(['rows', 'order', 'claims'], [
    loop('rows', [...members(lists), update(cel('item.id')), ...Array.from({ length: calls }, () => call(`f${at + 1}`, { rows: cel('item'), order: cel('order'), claims: cel('claims') }))]),
    update(cel('order')), update(cel('claims[0].ref'))])]));
  it.each([[8, 300, 60], [8, 300, 600], [8, 1000, 60], [30, 1000, 600]])('the work of a walk has an end, for all its flows together: %i flows, %i lists, %i calls', (count, lists, calls) => {
    const all = inARow(count, lists, calls);
    const reads = readsIn(all.f0, all, true);
    expect(reads.filter(({ unfollowed }) => unfollowed).map(({ input }) => input)).toEqual(expect.arrayContaining(['rows', 'order', 'claims']));
    expect(reads).toContainEqual({ input: 'order', path: [], object: 'claim', bySystem: false });
  });

  it('what follows once the work is done is told for each input whose value it reads into', () => {
    const { f0: large } = inARow(1, 1000, 0);
    const small = flow(['doc', 'plain', 'other'], [update(cel('doc.id')), update(cel('plain'))]);
    const handed = { doc: cel('order'), plain: cel('claims'), other: cel('order') };
    const { nodes, ...rest } = large as { nodes: unknown[] };
    const huge = { nodes: [...Array.from({ length: 60 }, () => nodes).flat(), call('small', handed)], ...rest };
    const root = flow(['a', 'order', 'claims'], [call('huge', { rows: cel('a') }), call('small', handed)]);
    expect(readsIn(root, { huge, small }, true).filter(({ unfollowed }) => unfollowed).map(({ input }) => input).sort()).toEqual(['a', 'claims', 'order']);
    const spent = readsIn(root, { huge, small }, true, true);
    expect(spent.filter(({ unfollowed }) => unfollowed).map(({ input }) => input).sort()).toEqual(['a', 'order']);
    expect(spent.filter(({ inside }) => !inside)).toEqual([{ input: 'claims', path: [], object: 'claim', bySystem: false }]);
  });

  it('an input that is read after the work is done is told too, in whatever it was done', () => {
    const many = (count: number, of: (at: number) => unknown) => Array.from({ length: count }, (_, at) => of(at));
    const later = [set({ w1: 'late' }), ...many(60, (at) => set({ [`w${at + 2}`]: `w${at + 1}` })), update(cel('w61.ref'))];
    const done: Record<string, unknown[]> = {
      'ways to a name': [loop('rows', members(8000)), ...later],
      'places of a slot': [loop('rows', [...members(6), ...many(4000, (at) => update(cel(`item.z${at}`))), ...later])],
      'names that go on from one': [set(Object.fromEntries(many(2000, (at) => [`x.m${at}.a`, 'rows']) as Array<[string, string]>)), ...many(2000, () => update(cel('x[k].b'))), set({ 'y.n': 'late' }), update(cel('y[k].ref'))],
      'names that lists are named by': [set(Object.fromEntries(many(2000, (at) => [`x.m${at}`, 'rows']) as Array<[string, string]>)), ...many(2000, () => loop('x', [], 'y')), ...later],
    };
    for (const [how, nodes] of Object.entries(done)) {
      const reads = readsIn(flow(['rows', 'late'], nodes), {}, true);
      expect(reads.some(({ input, unfollowed }) => input === 'late' && unfollowed), how).toBe(true);
    }
  });

  it('eight flows in a row, each with a hundred loops and three hundred reads, are followed to the end', () => {
    const all = Object.fromEntries(Array.from({ length: 8 }, (_, at) => [`f${at}`, flow(['rows', 'order'], [
      loop('rows', Array.from({ length: 100 }, (__, by) => loop(`row.c${by}`, [update(cel(`r${by}.id`)), update(cel(`r${by}.ref`)), update(cel('order.id'))], `r${by}`)), 'row'),
      ...Array.from({ length: 20 }, () => call(`f${at + 1}`, { rows: cel('rows'), order: cel('order') }))])]));
    const reads = readsIn(all.f0, all);
    expect([reads.length, reads.some(({ unfollowed }) => unfollowed)]).toEqual([201, false]);
  });

  it('flows that all call each other, and each what the one before it called twice', () => {
    const names = Array.from({ length: 30 }, (_, at) => `f${at}`);
    const all = Object.fromEntries(names.map((name) => [name, flow(['a', 'b'],
      [update(cel('a')), ...names.map((other) => call(other, { a: cel('b'), b: cel('a') }))])]));
    expect(readsIn(all.f0, all).map(({ input, path }) => [input, ...path])).toEqual([['a'], ['b']]);
    const deep = Object.fromEntries(names.map((name, at) => [name, flow(['a'], [update(cel('a.id')),
      ...Array.from({ length: 8 }, (_, by) => call(names[at + 1] ?? 'gone', { a: cel(`a.m${by}`) }))])]));
    expect(readsIn(deep.f0, deep).some(({ unfollowed }) => unfollowed)).toBe(true);
  });
});

describe('a slot that names one place', () => {
  it.each([
    ['doc', ['doc'], 'doc'], ['vars.doc', ['doc'], 'doc'], ['vars["wait-1"].doc', ['wait-1', 'doc'], 'wait-1.doc'],
    ['rows[0].id', ['rows', '0', 'id'], undefined], ['rows[ i ].id', ['rows', null, 'id'], undefined],
    ['f(doc)', undefined, undefined], ['a.b ? c : d', undefined, undefined], ['"doc"', undefined, undefined],
  ])('%s', (source, place, variable) => {
    expect(placeOfSlot(cel(source))).toEqual(place);
    expect(handedOnVariable(cel(source))).toBe(variable);
  });
});

describe('mapPlaces', () => {
  const up = (value: unknown) => String(value).toUpperCase();

  it('replaces what stands at the place and changes nothing it was given', () => {
    const value = { rows: [{ id: 'a', n: 1 }, { n: 2 }, 'x', null] };
    expect(mapPlaces(value, ['rows', null, 'id'], up)).toEqual({ rows: [{ id: 'A', n: 1 }, { n: 2 }, 'x', null] });
    expect(value.rows[0]).toEqual({ id: 'a', n: 1 });
    expect(mapPlaces(['a', 'b'], ['1'], up)).toEqual(['a', 'B']);
    expect(mapPlaces({ k: 'a', l: 'b' }, [null], up)).toEqual({ k: 'A', l: 'B' });
  });

  it('reads one value where a list is read as a list of one, and passes over a place that is not there', () => {
    expect(mapPlaces('a', [null], up)).toBe('A');
    expect(mapPlaces('a', ['id'], up)).toBe('a');
    expect(mapPlaces({}, ['constructor'], up)).toEqual({});
  });
});
