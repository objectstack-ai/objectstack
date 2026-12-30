// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { flowRecordReads, handedOnVariable, mapPlaces, placeOfSlot } from './flow-record-reads.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const flow = (inputs: Array<string | Record<string, unknown>>, nodes: unknown[], more: Record<string, unknown> = {}) => ({
  variables: inputs.map((input) => ({ type: 'json', isInput: true, ...(typeof input === 'string' ? { name: input } : input) })), nodes, edges: [], ...more,
});
const update = (id: unknown, objectName = 'claim') => ({ id: 'u', type: 'update_record', config: { objectName, filter: { id } } });
const call = (flowName: string, input: Record<string, unknown>, more: Record<string, unknown> = {}) => ({ id: 'c', type: 'subflow', config: { flowName, input, ...more } });
const map = (flowName: string, collection: string, input: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  ({ id: 'm', type: 'map', config: { flowName, collection: cel(collection), input, ...more } });
/** `input path object`, with `!` for a read by the system and `*` for one the start doors do not ask about. */
const readsOf = (root: unknown, flows: Record<string, unknown> = {}) =>
  flowRecordReads({ key: 'root', flow: root }, ({ name }) => (flows[name] ? { key: name, flow: flows[name] } : null))
    .map((read) => `${[read.input, ...read.path.map((part) => part ?? '[]')].join('.')} ${read.object}${read.bySystem ? '!' : ''}${read.inside ? '*' : ''}`);

describe('flowRecordReads: where an input holds the id of a row', () => {
  it('the input itself, by its declaration and by a step', () => {
    expect(readsOf(flow([{ name: 'doc', objectName: 'claim' }], [update(cel('doc'), 'order')]))).toEqual(['doc claim', 'doc order']);
    expect(readsOf(flow(['a', 'b'], [update({ $eq: cel('a') }), update({ $in: cel('vars.b') })], { runAs: 'system' }))).toEqual(['a claim!', 'b.[] claim!']);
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
    expect(readsOf(flow(['doc'], [call('one', { doc: cel('doc') })]), flows)).toEqual(['doc claim']);
    const self = { id: 'l', type: 'loop', config: { collection: cel('row'), iteratorVariable: 'row' } };
    expect(readsOf(flow(['row'], [self, update(cel('row'))])).length).toBeLessThan(20);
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
