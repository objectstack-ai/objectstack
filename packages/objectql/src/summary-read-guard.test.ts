// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A roll-up names no column the platform never returns: the engine's answer,
 * and its two indexes, with no driver in the path. What a write, a parent row
 * and the log then show is pinned on the SQL driver in
 * `packages/qa/dogfood/test/rollup-readable-columns.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

const PKG = 'qa.rollup.columns';

const line = {
  name: 'qa_line',
  label: 'Line',
  fields: {
    order: { type: 'lookup', reference: 'qa_order' },
    amount: { type: 'number' },
    mark: { type: 'text', internal: true },
    pin: { type: 'secret' },
  },
} as unknown as ServiceObject;
const order = (summaryOperations: Record<string, Record<string, unknown>>) => ({
  name: 'qa_order',
  label: 'Order',
  fields: {
    title: { type: 'text' },
    code: { type: 'text' },
    ...Object.fromEntries(Object.entries(summaryOperations).map(([name, ops]) => [name, { type: 'summary', summaryOperations: ops }])),
  },
}) as unknown as ServiceObject;

const over = (ops: Record<string, unknown>) => ({ object: 'qa_line', function: 'count', ...ops });

function engineOf(...objects: ServiceObject[]) {
  const errors: string[] = [];
  const quiet = () => undefined;
  const engine = new ObjectQL({ logger: { debug: quiet, info: quiet, warn: quiet, error: (message: string) => { errors.push(message); } } });
  for (const object of objects) engine.registry.registerObject(object, PKG);
  const computed = (name = 'qa_order') => engine.getOwnedSummaryDescriptors(name).map((d) => d.summaryField);
  return { engine, errors, computed };
}

describe('a roll-up names no column the platform never returns: the engine', () => {
  it('leaves out the roll-ups that name one, keeps the others of the same parent and child, and names each once', () => {
    const { computed, errors } = engineOf(line, order({
      by_mark: over({ filter: { mark: 'x' } }),
      all: over({}),
      by_pin: over({ filter: { pin: 'x' } }),
      with_pin: over({ filter: { pin: { $ne: null } } }),
      keyed: over({ relationshipField: 'mark' }),
      total: over({ function: 'sum', field: 'amount' }),
    }));
    expect(computed()).toEqual(['all', 'with_pin', 'total']);
    expect(errors.map((line) => line.split(' ')[1])).toEqual(['qa_order.by_mark', 'qa_order.by_pin', 'qa_order.keyed']);
  });

  it('judges a column wherever it stands in the filter', () => {
    const { engine } = engineOf(line, order({}));
    for (const column of ['pin', 'mark']) {
      let filter: Record<string, unknown> = { [column]: { $ne: 'x' } };
      for (let level = 0; level <= 12; level++) {
        expect(engine.summaryReadRefusal('qa_order', 'n', over({ filter })), `${column}, ${level} levels`).toMatchObject({ key: 'filter', object: 'qa_line', field: column });
        filter = [{ $and: [filter] }, { $or: [filter] }, { $not: filter }][level % 3]!;
      }
    }
  });

  it('judges each name by the column its path starts at', () => {
    const { computed, engine } = engineOf(line, order({
      summed: over({ function: 'sum', field: 'mark.size' }),
      keyed: over({ relationshipField: 'mark.id' }),
      filtered: over({ filter: { 'mark.size': 1 } }),
      nested: over({ function: 'sum', field: 'amount.value' }),
    }));
    expect(computed()).toEqual(['nested']);
    for (const [key, operations] of [
      ['field', { function: 'max', field: 'pin.x' }], ['relationshipField', { relationshipField: 'pin.x' }], ['filter', { filter: { 'pin.x': 1 } }],
    ] as const) {
      expect(engine.summaryReadRefusal('qa_order', 'n', over(operations))).toMatchObject({ key, object: 'qa_line', field: 'pin' });
    }
  });

  it('leaves out a roll-up that names a field its object does not declare, and keeps one on a column the platform provisions', () => {
    const { computed, engine, errors } = engineOf(line, order({
      summed: over({ function: 'sum', field: 'rank' }),
      keyed: over({ relationshipField: 'parent' }),
      filtered: over({ filter: { $or: [{ amount: 1 }, { rank: 1 }] } }),
      compared: over({ filter: { amount: { $gt: { $field: 'rank' } } } }),
      reached: over({ filter: { order: { rank: 1 } } }),
      unnamed: over({ function: 'sum', field: '' }),
      mixed: over({ filter: { order: { title: 'x', $eq: { $field: 'rank' } } } }),
      counted: over({ field: 'rank' }),
      paired: over({ filter: { order: { title: { $eq: { $field: 'code' } } } } }),
      recent: over({ filter: { created_at: { $gte: '{today}' }, id: { $ne: 'a' }, created_by: { $ne: null } } }),
    }));
    expect(computed()).toEqual(['counted', 'paired', 'recent']);
    expect(errors).toHaveLength(7);
    expect(engine.summaryReadRefusal('qa_order', 'n', over({ filter: { order: { rank: 1 } } })))
      .toMatchObject({ key: 'filter', object: 'qa_order', field: 'rank', withheld: false, reason: "'qa_order' has no field 'rank'" });
    const open = new Map<string, unknown>([['qa_line', { name: 'qa_line' }]]);
    expect(engine.summaryReadRefusal('qa_order', 'n', over({ function: 'sum', field: 'rank' }), open)).toBeUndefined();
  });

  it('judges a compared name on the object it is read on: an internal column of the child that shares it is not read', () => {
    const marked = { ...line, fields: { ...line.fields, code: { type: 'text', internal: true } } } as unknown as ServiceObject;
    const { computed, engine } = engineOf(marked, order({
      paired: over({ filter: { order: { title: { $eq: { $field: 'code' } } } } }),
      mixed: over({ filter: { order: { title: { $eq: { $field: 'code' } }, $ne: 'x' } } }),
      own: over({ filter: { order: { $eq: { $field: 'code' } } } }),
    }));
    expect(computed()).toEqual(['paired']);
    expect(engine.summaryReadRefusal('qa_order', 'n', over({ filter: { order: { $eq: { $field: 'code' } } } })))
      .toMatchObject({ key: 'filter', object: 'qa_line', field: 'code', withheld: true });
  });

  it('refuses a name that is not a string, for it cannot be judged', () => {
    const { computed, errors } = engineOf(line, order({
      keyed: over({ relationshipField: ['mark'] }), summed: over({ function: 'sum', field: ['rank'] }),
      zero: over({ function: 'sum', field: 0 }), no: over({ function: 'max', field: false }), all: over({}),
    }));
    expect(computed()).toEqual(['all']);
    expect(errors).toEqual(Array.from({ length: 4 }, () => expect.stringContaining('cannot be told')));
  });

  it('judges the parent reference the engine reads through: the authored link, not the first one', () => {
    const user = { name: 'sys_user', label: 'User', fields: { n: { type: 'summary', summaryOperations: over({}) } } } as unknown as ServiceObject;
    const owned = (internal: boolean) => ({
      ...line, fields: { created_by: { type: 'lookup', reference: 'sys_user', internal: !internal }, keeper: { type: 'user', reference: 'sys_user', internal } },
    }) as unknown as ServiceObject;
    expect(engineOf(owned(false), user).computed('sys_user')).toEqual(['n']);
    expect(engineOf(owned(true), user).computed('sys_user')).toEqual([]);
  });

  it('judges the parent reference it finds by itself as it judges a written one', () => {
    const hidden = { ...line, fields: { ...line.fields, order: { type: 'lookup', reference: 'qa_order', internal: true } } } as unknown as ServiceObject;
    const { computed, engine } = engineOf(hidden, order({ n: over({}) }));
    expect(computed()).toEqual([]);
    expect(engine.summaryReadRefusal('qa_order', 'n', over({}))).toMatchObject({ key: 'relationshipField', object: 'qa_line', field: 'order' });
  });

  it('judges a child when it is registered, not before', () => {
    const { computed, engine, errors } = engineOf(order({ n: over({ relationshipField: 'order', filter: { mark: 'x' } }) }));
    expect(engine.summaryReadRefusal('qa_order', 'n', over({ filter: { mark: 'x' } }))).toBeUndefined();
    computed();
    expect(errors).toEqual([]);
    engine.registry.registerObject(line, PKG);
    expect(computed()).toEqual([]);
    expect(errors).toHaveLength(1);
  });

  it('judges the definition it is handed in place of the registered one', () => {
    const { engine } = engineOf(line, order({}));
    const operations = over({ filter: { amount: 1 } });
    expect(engine.summaryReadRefusal('qa_order', 'n', operations)).toBeUndefined();
    const declared = new Map<string, unknown>([['qa_line', { name: 'qa_line', fields: { amount: { type: 'number', internal: true } } }]]);
    expect(engine.summaryReadRefusal('qa_order', 'n', operations, declared)).toMatchObject({ key: 'filter', field: 'amount' });
  });

  it('a registry that fails to answer is a failed read, not a refused roll-up', () => {
    const { engine, computed } = engineOf(line, order({ n: over({ relationshipField: 'order' }) }));
    const real = engine.registry.getObject.bind(engine.registry);
    engine.registry.getObject = () => { throw new Error('registry unavailable'); };
    expect(() => engine.summaryReadRefusal('qa_order', 'n', over({ relationshipField: 'order' }))).toThrow('registry unavailable');
    engine.registry.getObject = real;
    expect(computed()).toEqual(['n']);
  });
});
