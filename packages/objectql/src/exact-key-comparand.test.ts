// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A filter comparand that names a record is never rounded to another record's
 * key. Driven through the engine against a recording driver: what a refused
 * filter must not reach, and what an accepted one hands the driver.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { EngineAggregateOptions, FilterCondition } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

const ODD = '9007199254740993';
const INEXACT = 2 ** 53;
const PARENT = 'exact_key_parent';
const CHILD = 'exact_key_child';

const object = (name: string, fields: Record<string, unknown>) => ({
  name, label: name, external: { remoteName: name, writable: true }, tenancy: { enabled: false }, fields,
});

describe('a key comparand past 2^53', () => {
  let engine: ObjectQL;
  let seen: unknown[];

  beforeEach(async () => {
    seen = [];
    const record = async (_object: string, ast: { where?: unknown }) => { seen.push(ast?.where); return []; };
    const driver = {
      name: 'recording', version: '0.0.0', supports: {},
      async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
      find: record, aggregate: record,
      async findOne(name: string, ast: { where?: unknown }) { await record(name, ast); return null; },
      async count(name: string, ast: { where?: unknown }) { await record(name, ast); return 0; },
      async create(_object: string, data: object) { return data; },
      async update(_object: string, _id: string, data: object) { return data; },
      async delete() { return true; },
    };
    engine = new ObjectQL();
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject(object(PARENT, {
      id: { name: 'id', type: 'number' }, title: { name: 'title', type: 'text' }, amount: { name: 'amount', type: 'number' },
    }) as never, 'test');
    engine.registry.registerObject(object(CHILD, {
      id: { name: 'id', type: 'text' }, parent: { name: 'parent', type: 'lookup', reference: PARENT },
    }) as never, 'test');
  });

  const refusal = (run: Promise<unknown>) =>
    run.then(() => null, (e: Error & { code?: string; status?: number }) => ({ code: e.code, status: e.status, message: e.message }));

  it.each([
    ['implicit', { id: ODD }],
    ['$eq', { id: { $eq: ODD } }],
    ['$gt', { id: { $gt: ODD } }],
    ['a fraction that rounds onto a key', { id: '9007199254740992.5' }],
    ['a relation column', { parent: ODD }],
  ])('text stays the text it is: %s', async (_name, where) => {
    await engine.find('parent' in where ? CHILD : PARENT, { where: where as FilterCondition });
    expect(seen).toEqual([where]);
  });

  it('a list narrows the members a number names exactly and keeps the rest', async () => {
    await engine.find(PARENT, { where: { id: { $in: ['1', ODD] } } });
    expect(seen).toEqual([{ id: { $in: [1, ODD] } }]);
  });

  it('a safe key and a number field that is not a key narrow as before', async () => {
    await engine.find(PARENT, { where: { id: '12', amount: ODD } as FilterCondition });
    expect(seen).toEqual([{ id: 12, amount: INEXACT }]);
  });

  it.each([
    ['id, implicit', PARENT, { id: INEXACT }],
    ['id, a list member', PARENT, { id: { $in: [1, INEXACT] } }],
    ['id under $or', PARENT, { $or: [{ title: 'a' }, { id: INEXACT }] }],
    ['a text id', CHILD, { id: INEXACT }],
    ['a relation column', CHILD, { parent: INEXACT }],
    ['an exponent spelling', PARENT, { id: '9.007199254740993e15' }],
  ])('a value whose digits are already lost is refused before any read: %s', async (_name, target, where) => {
    const err = await refusal(engine.find(target, { where: where as FilterCondition }));
    expect(err).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(err!.message).toContain('names a record');
    expect(err!.message).toContain('Send the key as a string of its digits');
    expect(seen).toEqual([]);
  });

  it('a multi-row update and delete refuse it too, and so does an aggregation filter', async () => {
    const where = { id: INEXACT };
    const runs: Array<() => Promise<unknown>> = [
      () => engine.update(PARENT, { title: 'x' }, { where, multi: true }),
      () => engine.delete(PARENT, { where, multi: true }),
      () => engine.aggregate(PARENT, { aggregations: [{ function: 'count', alias: 'n', filter: where }] } as EngineAggregateOptions),
    ];
    for (const run of runs) expect(await refusal(run())).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(seen).toEqual([]);
  });

  it('a non-numeric key against a numeric id keeps the number arm\'s refusal', async () => {
    const err = await refusal(engine.find(PARENT, { where: { id: 'abc' } }));
    expect(err).toMatchObject({ code: 'INVALID_FILTER', status: 400 });
    expect(err!.message).toContain("filter on 'id' compares a declared number field");
  });
});
