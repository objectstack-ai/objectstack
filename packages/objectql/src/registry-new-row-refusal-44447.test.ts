// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44447 — `SchemaRegistry.newRowRefusal`: what an insert of a row would be
 * refused for, by the insert path's own checks, asked by the metadata save of
 * an object extension (`@objectstack/metadata-protocol`), which cannot import
 * this package. A schema without `validations` is judged by its values, one
 * with them by its rules, as the judge asks one question at a time.
 */

import { describe, expect, it } from 'vitest';
import { SchemaRegistry } from './registry.js';

const registry = new SchemaRegistry({ multiTenant: false });
const fields = { code: { type: 'text', label: 'Code', required: true }, count: { type: 'number', label: 'Count', min: 5 } };
const rule = { type: 'script', name: 'given__c', message: 'Give a code.', condition: 'record.code == null' };

describe('SchemaRegistry.newRowRefusal', () => {
  it('answers the value check\'s refusal, and nothing for a row that passes', () => {
    // Whether a required field is filled is not a question about a value: the sign-up judge asks it itself.
    expect(registry.newRowRefusal({ fields }, { count: 6 })).toBeUndefined();
    expect(registry.newRowRefusal({ fields }, { code: 'X1', count: 1 })?.message).toMatch(/count/i);
    expect(registry.newRowRefusal({ fields }, { code: 'X1', count: 6 })).toBeUndefined();
  });

  it('answers the rule check\'s refusal when the schema carries rules, and judges no value then', () => {
    expect(registry.newRowRefusal({ fields, validations: [rule] }, { code: null })?.message).toContain('Give a code.');
    expect(registry.newRowRefusal({ fields, validations: [rule] }, { code: 'X1', count: 1 })).toBeUndefined();
  });
});
