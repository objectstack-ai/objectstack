// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { parseCelToAst } from '@objectstack/formula';
import { madeOfItemIds, MAX_ITEM_ID_WORK } from './flow-item-ids.js';

const cel = (source: string) => ({ dialect: 'cel', source });
const set = (assignments: Record<string, string>) =>
  ({ id: 's', type: 'assignment', config: { assignments: Object.fromEntries(Object.entries(assignments).map(([to, from]) => [to, cel(from)])) } });
const loop = (collection: string, iteratorVariable: string, nodes: unknown[] = []) =>
  ({ id: 'l', type: 'loop', config: { collection: cel(collection), iteratorVariable, body: { nodes, edges: [] } } });

/** What a map over `list`, after `steps`, hands on by `source`: the places, spelled out, or `undefined`. */
function made(source: string, steps: unknown[] = [], list = 'items', work = { done: 0 }) {
  const config = { collection: cel(list), indexVariable: 'i', flowName: 'f', input: {} };
  const answer = madeOfItemIds({ nodes: [...steps, { id: 'm', type: 'map', config }], edges: [] }, config, parseCelToAst, work)(cel(source));
  return answer && [answer.places.map((path) => path.map((key) => key ?? '*').join('.')).sort().join(' '), answer.via ?? ''];
}

describe('madeOfItemIds', () => {
  it.each<[string, string]>([
    ['item.id', ''], ['item["id"]', ''], ['item', 'id'], ['int(item.id)', ''], ['size(item.id)', ''], ['item.id.size()', ''], ['item.id % 11', ''], ['-item.id', ''],
    ['[item.name, item.id]', '*'], ['{"a": item.name, "b": [int(item.id)]}', 'b.*'], ['item.id == "a" ? 7 : 8', ''], ['[7, 8].filter(n, string(n) == item.id)[0]', ''],
    ['{"7": 8}[item.id]', ''], ['coalesce(item.ref, item.id)', ''], ['string(item)', ''], ['item[item.name]', ''], ['item.id.of', ''],
  ])('the item itself: %s', (source, places) => {
    expect(made(source)).toEqual([places, '']);
  });

  it.each<[string, string, string]>([
    ['items[i + 1].id', '', 'items'], ['items.map(q, int(q.id))', '*', 'items'], ['items.map(q, q.id)[0]', '', 'items'], ['items.map(q, {"r": q.id})[i].r', '', 'items'],
    ['items.filter(q, q.open)', '*.id', 'items'], ['items.map(q, q.open, q.id)', '*', 'items'], ['items + [{"id": 1}]', '*.id', 'items'], ['vars.items[0].id', '', 'items'],
  ])('its list: %s', (source, places, via) => {
    expect(made(source)).toEqual([places, via]);
  });

  it.each(['item.name', 'item.qty + 1', 'items.size() * 100', 'size(items.map(q, q.id))', 'items.map(q, q.amount)', 'items.map(q, q.amount)[i]', 'item.id == items[i].id', 'item.id != ""',
    'has(item.id) ? 1 : 2', 'item.id == null ? "a" : "b"', 'i', 'i + 1', 'items.filter(q, q.id == item.id).map(q, q.name)', 'items.exists(q, q.id == "a")', '7', 'current_user.id', 'other.id', 'vars.other.id', 'now()',
  ])('not: %s', (source) => {
    expect(made(source)).toBeUndefined();
  });

  it.each<[string, unknown[], string, string | undefined, string?]>([
    ['converted before', [set({ nums: 'items.map(q, int(q.id))' })], 'nums[i]', ' nums'],
    ['and computed again', [set({ nums: 'items.map(q, int(q.id))' })], 'nums[i] + 1000', ' nums'],
    ['in several steps, written in any order', [set({ c: 'b[0]' }), set({ b: 'a' }), set({ a: 'items.map(q, q.id.trim())' })], 'c', ' c'],
    ['one of them', [set({ first: 'int(items[0].id)' })], 'first', ' first'],
    ['in a loop', [loop('items', 'q', [set({ last: 'string(q.id)' })])], 'last', ' last'],
    ['in a loop that names no item', [{ id: 'l', type: 'loop', config: { collection: cel('rows'), body: { nodes: [set({ last: 'string(item.id)' })] } } }, set({ rows: 'items' })], 'last', ' last'],
    ['by the item an error names', [{ id: 'l', type: 'loop', config: { collection: cel('items'), iteratorVariable: 'q', body: { nodes: [{ id: 't', type: 'try_catch', config: { catch: { nodes: [set({ last: 'int(vars["$error"].item.id)' })] } } }] } } }], 'last', ' last'],
    ['as a list of values', [set({ nice: 'items.map(q, {"row": int(q.id), "n": q.name})' })], 'nice[i]', 'row nice'],
    ['the other member of it', [set({ nice: 'items.map(q, {"row": int(q.id), "n": q.name})' })], 'nice[i].n', undefined],
    ['another member of the items', [set({ sums: 'items.map(q, q.amount)', count: 'items.size()' })], 'sums[i] + count', undefined],
    ['a name with dots', [set({ 'kept.by': 'items.map(q, int(q.id))' })], 'kept.by[i]', ' kept.by'],
    ['its start', [set({ 'kept.by': 'items.map(q, int(q.id))' })], 'kept', 'by.* kept'],
    ['from where the list comes from', [set({ rows: 'order.lines.filter(q, q.open)', nums: 'order.lines.map(q, int(q.id))' })], 'nums[i]', ' nums', 'rows'],
    ['from an outer list', [loop('groups', 'g', []), set({ nums: 'groups.map(q, q.items.map(r, int(r.id)))' })], 'nums[0][i]', ' nums', 'g.items'],
    ['another member of what holds the list', [set({ n: 'order.number + "x"' })], 'n', undefined, 'order.lines'],
    ['where the id is written by the list', [set({ n: 'string(order.lines[0].ref)' })], 'n', ' n', 'order.lines.map(q, {"id": q.ref})'],
    ['where the id is computed by the list', [set({ n: 'string(order.lines[0].ref)' })], 'n', undefined, 'order.lines.map(q, {"id": q.ref + "-x"})'],
    ['a list that cannot be told', [set({ n: 'raw.of' })], 'n', ' n', 'split(raw)'],
    ['a variable by a computed name', [], 'vars[which]', ' '],
    ['a source that does not parse', [set({ n: 'a b' })], 'n', ' n'],
    ['from a filtered list', [set({ v: 'int(items.filter(q, q.open)[0].id)' })], 'v', ' v', '[items[1]]'],
    ['of an item from a filtered list', [set({ v: 'int(items[1].id)' })], 'v', ' v', '[items.filter(q, q.open)[0]]'],
    ['from the right of two lists', [set({ v: 'int(([{"id": "x"}] + items)[2].id)' })], 'v', ' v', '[items[1]]'],
    ['of an item from the right of two lists', [set({ v: 'int(items[1].id)' })], 'v', ' v', '[([{"id": "x"}] + items)[2]]'],
    ['of another item, from the left of two lists', [set({ v: 'int(items[1].id)' })], 'v', undefined, '[(items + [{"id": "x"}])[0]]'],
    ['one that holds itself', [set({ n: '{"k": n, "id": items[0].id}' })], 'n.other', ' n'],
  ])('in a variable: %s', (_how, steps, source, expected, list) => {
    expect(made(source, steps, list)?.join(' ')).toBe(expected === undefined ? undefined : expected);
  });

  it('counts every variable but the item where the flow is not known, or its steps are not all listed', () => {
    const config = { collection: cel('items'), iteratorVariable: 'x', indexVariable: 'i' };
    let deep: unknown = set({ n: 'int(items[0].id)' });
    for (let depth = 0; depth < 33; depth += 1) deep = loop('list', `d${depth}`, [deep]);
    for (const flow of [undefined, {}, { nodes: [deep], edges: [] }, { nodes: [set({ [`a${'.b'.repeat(40)}`]: 'items' })], edges: [] }]) {
      const of = madeOfItemIds(flow, config, parseCelToAst);
      expect(['n', 'x.id', 'other[0]'].map((source) => of(cel(source)) !== undefined)).toEqual([true, true, true]);
      expect(['x.name', 'i', 'current_user.id', '7'].map((source) => of(cel(source)))).toEqual([undefined, undefined, undefined, undefined]);
    }
  });

  it('of many variables, in no more work than is allowed', () => {
    const work = { done: 0 };
    const chain = Array.from({ length: 5000 }, (_, at) => set({ [`v${at + 1}`]: `v${at}.map(q, q + 1)` })).reverse();
    expect(made('v5000[0]', [...chain, set({ v0: 'items.map(q, int(q.id))' })], 'items', work)).toEqual(['', 'v5000']);
    expect(work.done).toBeLessThan(MAX_ITEM_ID_WORK / 10);
    const names = Array.from({ length: 60 }, (_, at) => `w${at}`);
    work.done = 0;
    expect(made('w7', [set({ w0: 'items' }), ...names.flatMap((from) => names.map((to) => set({ [to]: `{"${to}": ${from}}` })))], 'items', work)).toEqual(['', 'w7']);
    expect(work.done).toBeLessThan(MAX_ITEM_ID_WORK / 10);
  });

  it('counts every variable but the item where that takes more work', () => {
    // Each of them holds all the others.
    const each = (count: number, of: string) => Array.from({ length: count }, (_, at) => set({ [`x.a${at}`]: at === 0 ? of : 'x' }));
    for (const [count, stops] of [[20, false], [1500, true]] as const) {
      const work = { done: 0 };
      expect(made('x.a7', each(count, 'other'), 'items', work)).toEqual(stops ? ['', 'x.a7'] : undefined);
      expect(work.done === MAX_ITEM_ID_WORK).toBe(stops);
      expect(made('y.z', each(count, 'other'))).toEqual(stops ? ['', 'y.z'] : undefined);
      expect(made('item.name', each(count, 'other'))).toBeUndefined();
      expect(made('item.id', each(count, 'other'))).toEqual(['', '']);
    }
  });
});
