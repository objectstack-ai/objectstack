// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45489] A roll-up over a column the platform never returns is named when it
 * is AUTHORED: one case table, one answer from the build and from the engine
 * that would compute the roll-up.
 *
 * - **Build**: the authoring stage `os validate` and `os build` compose, in
 *   process, with the judge every CLI call site hands the rules
 *   (`engineSummaryReadRefusal`).
 * - **Engine**: a real `ObjectQL` holding the same objects. What it computes is
 *   its own index (`getOwnedSummaryDescriptors`), not a verdict asked of it.
 * - **Save**: a child object saved through the real metadata protocol.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '@objectstack/core';
import { SqliteWasmDriver } from '@objectstack/driver-sqlite-wasm';
import type { AuthoringFinding } from '@objectstack/lint';
import { SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from '@objectstack/objectql';

import { judgeAuthorTimeRules } from '../src/utils/author-time-rules.js';

const RULE = 'rollup/unreturned-column';
const PKG = 'com.example.qa';

const line = (fields: Record<string, unknown> = {}) => ({
  name: 'qa_line',
  label: 'Line',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    order: { type: 'lookup', label: 'Order', reference: 'qa_order' },
    owner_ref: { type: 'lookup', label: 'Person', reference: 'qa_person' },
    amount: { type: 'number', label: 'Amount' },
    code: { type: 'text', label: 'Code' },
    mark: { type: 'text', label: 'Mark', internal: true },
    rank: { type: 'number', label: 'Rank', internal: true },
    hidden_order: { type: 'lookup', label: 'Hidden order', reference: 'qa_order', internal: true },
    pin: { type: 'password', label: 'Pin' },
    api_token: { type: 'secret', label: 'Token' },
    ...fields,
  },
});
const person = {
  name: 'qa_person',
  label: 'Person',
  sharingModel: 'private',
  fields: {
    name: { type: 'text', label: 'Name' },
    team: { type: 'text', label: 'Team' },
    mark: { type: 'text', label: 'Mark', internal: true },
  },
};
const rollUp = (operations: Record<string, unknown>) => ({
  type: 'summary',
  label: 'N',
  summaryOperations: { object: 'qa_line', function: 'count', relationshipField: 'order', ...operations },
});
const order = (fields: Record<string, unknown>) => ({
  name: 'qa_order',
  label: 'Order',
  sharingModel: 'private',
  fields: { name: { type: 'text', label: 'Name' }, ...fields },
});

function build(objects: unknown[], more: Record<string, unknown> = {}): AuthoringFinding[] {
  const verdict = judgeAuthorTimeRules('build', {
    manifest: { id: PKG, namespace: 'qa', version: '1.0.0', name: 'QA', type: 'app' },
    objects,
    ...more,
  }, import.meta.dirname);
  if (verdict.refusal?.stage === 'schema') throw new Error(`fixture does not parse: ${verdict.refusal.error.message}`);
  return [...(verdict.refusal?.errors ?? []), ...verdict.advisories].filter((f) => f.rule === RULE);
}

const live: ObjectQL[] = [];
afterEach(async () => {
  while (live.length) await live.pop()!.destroy();
});

function engineOf(objects: unknown[]): ObjectQL {
  const engine = new ObjectQL({ logger: createLogger({ level: 'silent' }) });
  engine.registry.logLevel = 'silent';
  live.push(engine);
  for (const object of objects) engine.registry.registerObject(structuredClone(object) as never, PKG);
  return engine;
}

/** The key and column of a refused roll-up; no pair: the engine computes it. */
const CASES: ReadonlyArray<[title: string, operations: Record<string, unknown>, refused?: [key: string, column: string]]> = [
  ['a filter on an internal column', { filter: { mark: 'x' } }, ['filter', 'qa_line.mark']],
  ['a filter on one inside $or', { filter: { $or: [{ amount: 1 }, { mark: 'x' }] } }, ['filter', 'qa_line.mark']],
  ['whether an internal column holds a value', { filter: { mark: { $null: false } } }, ['filter', 'qa_line.mark']],
  ['a filter on a password field', { filter: { pin: 'x' } }, ['filter', 'qa_line.pin']],
  ['a filter on a secret field', { filter: { api_token: 'x' } }, ['filter', 'qa_line.api_token']],
  ['a condition on a related object\'s internal column', { filter: { owner_ref: { mark: 'x' } } }, ['filter', 'qa_person.mark']],
  ['an internal column that names the parent', { relationshipField: 'hidden_order' }, ['relationshipField', 'qa_line.hidden_order']],
  ['the sum of an internal column', { function: 'sum', field: 'rank' }, ['field', 'qa_line.rank']],
  ['no filter', {}],
  ['a filter on an ordinary column', { filter: { amount: { $gt: 1 } } }],
  ['a filter on a column the platform provisions', { filter: { created_at: { $null: false } } }],
  ['a condition on a related object\'s ordinary column', { filter: { owner_ref: { team: 'red' } } }],
  ['whether a password field holds a value', { filter: { pin: { $null: false } } }],
  ['whether a secret field holds a value', { filter: { api_token: { $null: true } } }],
  ['a count beside an internal column it does not read', { field: 'rank' }],
  ['the sum of an ordinary column', { function: 'sum', field: 'amount' }],
];

describe('a roll-up over a column the platform never returns: the build answers what the engine computes', () => {
  for (const [title, operations, refused] of CASES) {
    it(`${refused ? 'refused' : 'accepted'}: ${title}`, () => {
      const objects = [order({ n: rollUp(operations) }), line(), person];
      const computed = engineOf(objects).getOwnedSummaryDescriptors('qa_order').map((d) => d.summaryField);
      const found = build(objects);
      expect(computed).toEqual(refused ? [] : ['n']);
      expect(found.map(({ severity, where, path }) => ({ severity, where, path }))).toEqual(refused
        ? [{ severity: 'error', where: `object "qa_order" · field 'n'`, path: `objects[0].fields.n.summaryOperations.${refused[0]}` }]
        : []);
      if (refused) expect(found[0]!.message).toContain(`'${refused[1]}', a column the platform never returns`);
    });
  }

  it('says nothing about a child object, or a field, another package may hold', () => {
    expect(build([order({ n: rollUp({ filter: { mark: 'x' } }) }), person])).toEqual([]);
    expect(build([order({ n: rollUp({ function: 'sum', field: 'absent' }) }), line(), person])).toEqual([]);
  });

  it('judges a roll-up, and a child column, an object extension adds', () => {
    const extended = build([order({}), line(), person], {
      objectExtensions: [{ extend: 'qa_order', fields: { n: rollUp({ filter: { mark: 'x' } }) } }],
    });
    expect(extended.map((f) => f.path)).toEqual(['objectExtensions[0].fields.n.summaryOperations.filter']);
    const column = build([order({ n: rollUp({ filter: { late: 'x' } }) }), line(), person], {
      objectExtensions: [{ extend: 'qa_line', fields: { late: { type: 'text', label: 'Late', internal: true } } }],
    });
    expect(column.map((f) => f.path)).toEqual(['objects[0].fields.n.summaryOperations.filter']);
  });
});

describe('saving a child object that makes a column internal', () => {
  async function host() {
    const engine = engineOf([SysMetadataObject, SysMetadataHistoryObject, SysMetadataCommitObject]);
    engine.registerDriver(new SqliteWasmDriver({ filename: ':memory:' }) as never, true);
    await engine.init();
    engine.registry.installPackage({ id: PKG, name: PKG, version: '1.0.0', namespace: 'qa' } as never, 'authored' as never);
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map<string, any>(), 'env_test');
    const save = async (item: { name: string }) => {
      const answer = await protocol.saveMetaItem({ type: 'object', name: item.name, item, packageId: PKG });
      return (answer.advisories ?? []).filter((a: { rule?: string }) => a.rule === RULE) as Array<{ severity: string; path: string; message: string }>;
    };
    // The child names both, so they are stored before it.
    await save(person);
    await save(order({}));
    return { engine, save };
  }

  it('is accepted, names each roll-up it stops once, and says nothing at the next save', async () => {
    const { engine, save } = await host();
    expect(await save(line())).toEqual([]);
    expect(await save(order({
      n: rollUp({ filter: { code: 'x' } }),
      total: { ...rollUp({ function: 'sum', field: 'amount' }), label: 'Total' },
    }))).toEqual([]);

    const hidden = line({ code: { type: 'text', label: 'Code', internal: true } });
    const said = await save(hidden);
    expect(said).toMatchObject([{ severity: 'warning', path: 'objects.qa_order.fields.n.summaryOperations.filter' }]);
    expect(said[0]!.message).toContain(`Roll-up 'qa_order.n' filters on 'qa_line.code'`);
    expect(engine.getOwnedSummaryDescriptors('qa_order').map((d) => d.summaryField)).toEqual(['total']);

    expect(await save({ ...hidden, label: 'Lines' } as typeof hidden)).toEqual([]);
  });

  it('CONTROL: the save of the roll-up itself is refused, as before', async () => {
    const { save } = await host();
    await save(line());
    await expect(save(order({ n: rollUp({ filter: { mark: 'x' } }) }))).rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
  });
});
