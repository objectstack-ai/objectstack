// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { assertObjectFieldsJudgeable, objectFieldsUnjudgeableError } from './object-fields-unjudgeable.js';

const USER = { userId: 'u1', isSystem: false };
const SYSTEM = { isSystem: true };

const WITH_FIELDS = {
  name: 'inv', label: 'Invoice',
  fields: {
    id: { name: 'id', label: 'ID', type: 'text' },
    amount: { name: 'amount', label: 'Amount', type: 'number' },
  },
};
const HELD_NO_FIELDS = { name: 'ext', label: 'External', datasource: 'ext_ds' };

describe('assertObjectFieldsJudgeable — the MCP data tools’ schema-less-object gate', () => {
  it('passes when the registry does not hold the name (the engine answers existence)', () => {
    // A name no object declares reads `undefined` from the registry; the gate
    // must not turn it into a field refusal — the engine verbs settle it.
    expect(() => assertObjectFieldsJudgeable('mistyped', 'query', undefined, USER)).not.toThrow();
    expect(() => assertObjectFieldsJudgeable('mistyped', 'query', null, USER)).not.toThrow();
  });

  it('passes when the object is held WITH a resolvable field set', () => {
    expect(() => assertObjectFieldsJudgeable('inv', 'aggregate', WITH_FIELDS, USER)).not.toThrow();
  });

  it('refuses when the object is held WITHOUT a resolvable field set', () => {
    let thrown: any;
    try { assertObjectFieldsJudgeable('ext', 'aggregate', HELD_NO_FIELDS, USER); } catch (e) { thrown = e; }
    expect(thrown?.code).toBe('INVALID_FIELD');
    expect(thrown?.status).toBe(400);
    expect(thrown?.httpStatus).toBe(400);
    expect(thrown?.object).toBe('ext');
    // an empty field map, and a legacy array map, are held-without-a-field-set too
    expect(() => assertObjectFieldsJudgeable('ext', 'query', { fields: {} }, USER)).toThrow();
    expect(() => assertObjectFieldsJudgeable('ext', 'query', { fields: [] }, USER)).toThrow();
  });

  it('passes for a system caller whatever the schema', () => {
    expect(() => assertObjectFieldsJudgeable('ext', 'aggregate', HELD_NO_FIELDS, SYSTEM)).not.toThrow();
    expect(() => assertObjectFieldsJudgeable('mistyped', 'query', undefined, SYSTEM)).not.toThrow();
  });

  it('objectFieldsUnjudgeableError carries the ADR-0112 envelope', () => {
    const err: any = objectFieldsUnjudgeableError('ext', 'aggregate');
    expect(err.code).toBe('INVALID_FIELD');
    expect(err.status).toBe(400);
    expect(err.httpStatus).toBe(400);
    expect(err.object).toBe('ext');
  });
});
