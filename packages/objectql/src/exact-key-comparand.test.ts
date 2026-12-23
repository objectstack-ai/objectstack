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
/** Declares no `id`, so its remote key's type is unknown. */
const SILENT = 'exact_key_silent';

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
      sibling: { name: 'sibling', type: 'lookup', reference: CHILD }, silent: { name: 'silent', type: 'lookup', reference: SILENT },
    }) as never, 'test');
    engine.registry.registerObject(object(SILENT, { title: { name: 'title', type: 'text' } }) as never, 'test');
  });

  const refusal = (run: Promise<unknown>) =>
    run.then(() => null, (e: Error & { code?: string; status?: number }) => ({ code: e.code, status: e.status, message: e.message }));

  it.each([
    ['implicit', { id: ODD }],
    ['$eq', { id: { $eq: ODD } }],
    ['$gt', { id: { $gt: ODD } }],
    ['a relation column', { parent: ODD }],
  ])('text stays the text it is: %s', async (_name, where) => {
    await engine.find('parent' in where ? CHILD : PARENT, { where: where as FilterCondition });
    expect(seen).toEqual([where]);
  });

  it('a list narrows the members a number names exactly and keeps the rest', async () => {
    await engine.find(PARENT, { where: { id: { $in: ['1', ODD] } } });
    expect(seen).toEqual([{ id: { $in: [1, ODD] } }]);
  });

  it.each([
    ['a text id', { id: `${ODD}.0` }],
    ['a relation to a text key', { sibling: `${ODD}.0` }],
    ['a fraction a number holds, on a relation', { parent: '1.5' }],
    ['digits on a relation to an undeclared key', { silent: ODD }],
  ])('CONTROL, reaches the driver as written: %s', async (_name, where) => {
    await engine.find(CHILD, { where: where as FilterCondition });
    expect(seen).toEqual([where]);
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
    ['a zero fraction', PARENT, { id: `${ODD}.0` }],
    ['a trailing point', PARENT, { id: `${ODD}.` }],
    ['a fraction between two keys', PARENT, { id: '9007199254740992.5' }],
    ['a fraction that rounds onto a small key', PARENT, { id: '5.00000000000000000001' }],
    ['a fraction in a list', PARENT, { id: { $in: ['1', `${ODD}.0`] } }],
    ['a fraction on an external object that declares no id', SILENT, { id: `${ODD}.0` }],
    ['a fraction on a relation to a number key', CHILD, { parent: `${ODD}.0` }],
    ['a padded, signed fraction on a relation', CHILD, { parent: ` +${ODD}.0 ` }],
    ['an exponent with no whole part on a relation', CHILD, { parent: '.9007199254740993e16' }],
    ['a fraction on a relation to an undeclared key', CHILD, { silent: `${ODD}.0` }],
  ])('a value a database would round to a key is refused before any read: %s', async (_name, target, where) => {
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

  it('[#43013] a refused text says how to declare a table keyed by text, and a refused number does not', async () => {
    const remedy = "declare the object's `id` with `type: 'text'`";
    const TEXT_KEY = '12e45678';
    for (const run of [
      () => engine.find(SILENT, { where: { id: TEXT_KEY } }),
      () => engine.find(CHILD, { where: { silent: TEXT_KEY } }),
      () => engine.insert(SILENT, { id: TEXT_KEY, title: 'x' }),
      () => engine.update(SILENT, { id: TEXT_KEY, title: 'x' }),
    ]) expect((await refusal(run()))!.message).toContain(remedy);
    for (const run of [
      () => engine.find(SILENT, { where: { id: INEXACT } }),
      () => engine.insert(SILENT, { id: INEXACT, title: 'x' }),
    ]) expect((await refusal(run()))!.message).not.toContain(remedy);
    // Declared so, the same key is taken as written.
    expect(await engine.insert(CHILD, { id: TEXT_KEY })).toMatchObject({ id: TEXT_KEY });
  });

  describe('[#42994] a create names its row by a key no number holds exactly', () => {
    const FRACTION = `${ODD}.0`;
    it.each([
      ['a number, on a number key', PARENT, INEXACT],
      ['a number, on a text key', CHILD, INEXACT],
      ['a number, where no id is declared', SILENT, INEXACT],
      ['a fraction, on a number key', PARENT, FRACTION],
    ])('refuses %s', async (_label, name, id) => {
      expect(await refusal(engine.insert(name, { id, ...(name === CHILD ? {} : { title: 'x' }) }))).toMatchObject({
        code: 'VALIDATION_FAILED', message: expect.stringContaining('Send the key as a string of its digits'),
      });
    });

    it.each([
      ['the digits', PARENT, ODD], ['a safe number', PARENT, 2 ** 53 - 1], ['a text key spelled as a fraction', CHILD, FRACTION],
    ])('control: %s are written as sent', async (_label, name, id) => {
      expect(await engine.insert(name, { id })).toMatchObject({ id });
    });

    it('a batch refuses that row alone with insertMany, and whole without it', async () => {
      const rows = [{ id: INEXACT, title: 'bad' }, { id: 5, title: 'good' }];
      const outcomes = await engine.insertMany(PARENT, rows);
      expect(outcomes.map((o) => o.ok)).toEqual([false, true]);
      expect(await refusal(engine.insert(PARENT, rows))).toMatchObject({ code: 'VALIDATION_FAILED' });
    });
  });
});
