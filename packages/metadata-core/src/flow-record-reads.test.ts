// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { flowRecordReads, hidesSteps, handedOnVariable, mapPlaces, placeOfSlot } from './flow-record-reads.js';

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
  const inTime = <T>(work: () => T): T => {
    const begun = performance.now();
    const answer = work();
    expect(performance.now() - begun).toBeLessThan(1000);
    return answer;
  };
  const readsIn = (root: unknown, flows: Record<string, unknown> = {}) =>
    inTime(() => flowRecordReads({ key: 'root', flow: root }, ({ name }) => (flows[name] ? { key: name, flow: flows[name] } : null)));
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

  it('a variable set from the one before it, however many: in time, and says where it stopped', () => {
    const chain = (count: number) => readsIn(flow(['v0'], [...Array.from({ length: count }, (_, at) => set({ [`v${at + 1}`]: `v${at}` })), update(cel(`v${count}`))]));
    expect(chain(100)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true }]);
    expect(chain(30_000)).toEqual([{ input: 'v0', path: [], object: 'claim', bySystem: false, inside: true, unfollowed: true }]);
  });

  it('many ways back in a flow', () => {
    const nodes = Array.from({ length: 5000 }, (_, at) => set({ [`v${at + 1}`]: 'v0.next' }, `n${at}`));
    const edges = nodes.flatMap(({ id }, at) => [{ source: id, target: `n${at + 1}`, type: 'default' }, { source: `n${at + 1}`, target: id, type: 'back' }]);
    expect(readsIn({ ...flow(['v0'], [...nodes, update(cel('v9'))]), edges })).toHaveLength(1);
  });

  it('says so too where the places handed on through many flows are more than it joins', () => {
    const names = Array.from({ length: 6 }, (_, at) => `f${at}`);
    // 200 places in each flow, handed on by 60 steps: no flow alone reads more than is followed.
    const own = Array.from({ length: 200 }, (_, at) => update(cel(`rows.c${at}`)));
    const all = Object.fromEntries(names.map((name, at) => [name, flow(['rows'], [
      ...(at === 5 ? own : []), ...Array.from({ length: 60 }, () => call(names[at + 1] ?? 'gone', { rows: cel('rows') }))])]));
    const reads = readsIn(all.f0, all);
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
    expect(readsIn(all.f0, all).some(({ unfollowed }) => unfollowed)).toBe(true);
  });

  it('an input handed on as it is, or item by item, is followed beside any number of places that are not', () => {
    const names = Array.from({ length: 8 }, (_, at) => `f${at}`);
    const handed = { rows: cel('item'), order: cel('order'), claims: cel('claims') };
    const all = Object.fromEntries(names.map((name, at) => [name, flow(['rows', 'order', 'claims'], [
      loop('rows', [...members(300), update(cel('item.id')), ...Array.from({ length: 60 }, () => call(names[at + 1] ?? 'gone', handed))]),
      update(cel('order.ref')), update(cel('claims[0].ref')),
      ...(at === 7 ? [update(cel('order'), 'order'), map('last', 'claims', { doc: cel('one') }, { iteratorVariable: 'one' })] : []),
    ])]));
    const reads = readsIn(all.f0, { ...all, last: flow(['doc'], [update(cel('doc'), 'last')]) });
    expect(reads.some(({ unfollowed }) => unfollowed)).toBe(true);
    expect(reads.filter(({ inside }) => !inside)).toEqual([
      { input: 'order', path: [], object: 'order', bySystem: false }, { input: 'claims', path: [null], object: 'last', bySystem: false },
    ]);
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
