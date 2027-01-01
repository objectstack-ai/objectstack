// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A text value that holds the NUL character (U+0000) is refused at the write,
 * whatever the database: PostgreSQL text cannot hold it, and SQLite and MySQL
 * stored it, so one write had two answers.
 */

import { describe, expect, it } from 'vitest';
import { BOUNDED_STRING_FIELD_TYPES } from '@objectstack/spec/data';
import { validateRecord, type ValidationError } from './record-validator.js';
import { ObjectQL } from '../engine.js';

const NUL = '\u0000';

const refusalOf = (def: { type: string; readonly?: boolean }, value: unknown): ValidationError['fields'] => {
  try {
    validateRecord({ fields: { f: { label: 'F', ...def } } }, { f: value }, 'insert');
    return [];
  } catch (error) {
    return (error as ValidationError).fields;
  }
};

describe('a text value with the NUL character', () => {
  it.each([...BOUNDED_STRING_FIELD_TYPES])('%s: refused as invalid_format, and the message does not repeat the value', (type) => {
    const [refused, ...more] = refusalOf({ type }, `secret${NUL}`);
    expect(more).toEqual([]);
    expect(refused).toMatchObject({ field: 'f', code: 'invalid_format' });
    expect(refused!.message).toContain('NUL character (U+0000)');
    expect(refused!.message).not.toContain('secret');
    expect(refused!.message).not.toContain('{{');
  });

  it('other control characters, and the six characters that spell the escape, are text', () => {
    expect(refusalOf({ type: 'text' }, 'a\u0001\t\n')).toEqual([]);
    expect(refusalOf({ type: 'text' }, JSON.stringify(NUL))).toEqual([]);
  });

  it('a readonly field, which the platform fills, and a JSON value are not judged here', () => {
    expect(refusalOf({ type: 'text', readonly: true }, NUL)).toEqual([]);
    expect(refusalOf({ type: 'json' }, { a: NUL })).toEqual([]);
  });

  it('the engine refuses it on a create and on an update, before the driver is asked', async () => {
    const written: unknown[] = [];
    const engine = new ObjectQL();
    engine.registerDriver({
      name: 'rec', version: '0.0.0', supports: {},
      async connect() {}, async disconnect() {},
      async find() { return []; },
      async findOne() { return { id: 'r1', name: 'a' }; },
      async create(_object: string, data: Record<string, unknown>) { written.push(data); return { id: 'r1', ...data }; },
      async update(_object: string, _id: string, data: Record<string, unknown>) { written.push(data); return { id: 'r1', ...data }; },
      async delete() { return true; },
      async count() { return 0; },
    } as never, true);
    await engine.init();
    engine.registry.registerObject({ name: 'nul_note', fields: { name: { type: 'text' } } } as never, 'test');
    const refused = { code: 'VALIDATION_FAILED', fields: [{ field: 'name', code: 'invalid_format' }] };
    await expect(engine.insert('nul_note', { name: `a${NUL}b` })).rejects.toMatchObject(refused);
    await expect(engine.update('nul_note', { id: 'r1', name: `a${NUL}b` })).rejects.toMatchObject(refused);
    await expect(engine.insert('nul_note', { name: `a${NUL}b` }, { context: { userId: 'u1' } } as never)).rejects.toMatchObject(refused);
    expect(written).toEqual([]);

    // The platform's own record (a job's error, a mail's body) is not lost over the character.
    const system = { context: { isSystem: true } } as never;
    await engine.insert('nul_note', { name: `a${NUL}b` }, system);
    await engine.update('nul_note', { id: 'r1', name: `c${NUL}d` }, system);
    expect(written).toMatchObject([{ name: `a${NUL}b` }, { name: `c${NUL}d` }]);

    // A flow or hook that runs elevated for a person writes in that context too: not judged.
    await engine.insert('nul_note', { name: `e${NUL}f` }, { context: { isSystem: true, userId: 'u1' } } as never);
    expect(written).toHaveLength(3);
    // The same flow running as the person is.
    await expect(engine.insert('nul_note', { name: `e${NUL}f` }, { context: { isSystem: false, userId: 'u1' } } as never)).rejects.toMatchObject(refused);
    expect(written).toHaveLength(3);
  });
});
