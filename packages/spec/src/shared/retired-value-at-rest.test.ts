// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `retiredValueLoadedAtRest`: a retired enum member is refused at every parse
 * and kept only by the at-rest pass, and nothing that reads the enum sees it.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID, parseAtRest } from '../automation/at-rest-tolerance';
import { retiredValueLoadedAtRest } from './retired-value-at-rest';

const retired = { value: 'old', ruleId: OBJECT_OWNERSHIP_BUSINESS_UNIT_RULE_ID, prescription: '`old` was removed: use `a`.' };
const base = () => retiredValueLoadedAtRest(z.enum(['a', 'b'], { error: 'one of a, b' }), retired);

describe('retiredValueLoadedAtRest', () => {
  // Every derived schema clones through the constructor, so each is asked.
  it.each([
    ['as declared', base()],
    ['described', base().describe('x')],
    ['optional', base().describe('x').optional()],
    ['refined', base().refine((v) => v !== 'b')],
    ['defaulted', base().default('a')],
  ])('refuses the member at a plain parse and keeps it at rest: %s', (_label, field) => {
    const schema = z.strictObject({ kind: field });
    const strict = schema.safeParse({ kind: 'old' });
    expect(strict.error?.issues).toMatchObject([{ code: 'custom', path: ['kind'], message: retired.prescription }]);

    const loaded = parseAtRest(schema, { kind: 'old' });
    expect(loaded.success && loaded.data).toEqual({ kind: 'old' });
    expect(loaded.findings).toEqual([{ ruleId: retired.ruleId, path: ['kind'], message: retired.prescription }]);
    expect(schema.safeParse({ kind: 'old' }).success).toBe(false);
  });

  it('leaves the live members and every other refusal as the enum has them', () => {
    for (const live of ['a', 'b']) expect(base().parse(live)).toBe(live);
    for (const other of ['c', 3, null]) {
      expect(base().safeParse(other).error?.issues).toMatchObject([{ code: 'invalid_value', message: 'one of a, b' }]);
      expect(parseAtRest(base(), other).success).toBe(false);
    }
  });

  it('shows the live vocabulary alone to readers of the enum and in the JSON Schema', () => {
    expect(base()).toBeInstanceOf(z.ZodEnum);
    expect(base().options).toEqual(['a', 'b']);
    expect(z.toJSONSchema(base())).toMatchObject({ type: 'string', enum: ['a', 'b'] });
    expect(JSON.stringify(z.toJSONSchema(base()))).not.toContain('old');
  });

  it('refuses to be built over an enum that still lists the member', () => {
    expect(() => retiredValueLoadedAtRest(z.enum(['a', 'old']), retired)).toThrow(/still listed in the enum/);
  });
});
