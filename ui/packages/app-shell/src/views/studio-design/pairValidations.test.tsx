// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39661 (ruling 7411414171, B) — which served rules the Validations
 * tab lists as the package's. The fold never lets a `.custom` pair's rule
 * replace or switch off a package rule: a pair copy under a name a package
 * ships is left out and the package's rule is served. So a served rule under
 * a name the pair also declares is the package's whenever it is not the
 * pair's own published copy, and the panel must list it as the package's
 * (locked), never hand the name to the customer.
 */

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePairRules } from './pairValidations';

const packageRule = {
  type: 'script',
  name: 'credit_check',
  message: 'Package says no',
  condition: 'record.amount > 100',
};
/** The customer's stored copy under the package rule's name, switched off. */
const heldCopy = { ...packageRule, message: 'Mine now', active: false };
/** The customer's own rule, under a free suffixed name. */
const freeRule = { type: 'script', name: 'no_negative__c', message: '金额不能为负', condition: 'record.amount < 0' };
/**
 * As the registry serves a free rule: the whole parsed body (defaults stamped,
 * the condition string read into its expression envelope).
 */
const servedFree = {
  ...freeRule,
  condition: { dialect: 'cel', source: 'record.amount < 0' },
  active: true,
  events: ['insert', 'update'],
  priority: 100,
  severity: 'error',
};

function pairRules(input: {
  served: unknown[];
  buffer: unknown[];
  published: Record<string, unknown>;
}) {
  const { result } = renderHook(() =>
    usePairRules({
      open: {
        body: { extend: 'invoice', validations: input.buffer },
        publishedRules: new Map(Object.entries(input.published)),
      },
      writable: true,
      served: { name: 'invoice', validations: input.served },
      shown: { name: 'invoice' },
      setBuffer: () => {},
      setDirty: () => {},
    }),
  );
  return result.current!;
}

const namesOf = (rules: readonly unknown[]) => rules.map((r) => (r as { name: string }).name);

describe('usePairRules: a served rule under a name a package holds is the package’s (objectstack#39661)', () => {
  it('a published pair copy under a package rule’s name leaves the package’s rule listed as the package’s', () => {
    const panel = pairRules({
      served: [packageRule, servedFree],
      buffer: [heldCopy, freeRule],
      published: { credit_check: heldCopy, no_negative__c: freeRule },
    });
    expect(panel.packageRules).toEqual([packageRule]);
  });

  it('a package upgrade that takes a name the pair already published lists the package’s rule as the package’s', () => {
    // The customer published `credit_check` while no package held it; the
    // package's next version ships a rule of that name.
    const customerOwn = { type: 'script', name: 'credit_check', message: 'Ours', condition: 'record.amount > 5000' };
    const panel = pairRules({
      served: [packageRule, servedFree],
      buffer: [customerOwn, freeRule],
      published: { credit_check: customerOwn, no_negative__c: freeRule },
    });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check']);
    expect(panel.packageRules[0]).toMatchObject({ message: 'Package says no' });
  });

  it('a draft copy under a package rule’s name, not yet published, leaves the package’s rule listed as the package’s', () => {
    const panel = pairRules({
      served: [packageRule, servedFree],
      buffer: [heldCopy, freeRule],
      published: { no_negative__c: freeRule },
    });
    expect(panel.packageRules).toEqual([packageRule]);
  });

  it('CONTROL: the pair’s own published rules, served as parsed, are never listed as the package’s', () => {
    // A free unsuffixed legacy rule runs as the pair's too (only its next save is refused).
    const legacy = { type: 'script', name: 'legacy_rule', message: 'Old', condition: 'record.amount == 7' };
    const servedLegacy = { ...legacy, condition: { dialect: 'cel', source: 'record.amount == 7' }, _stamp: 'x' };
    const panel = pairRules({
      served: [packageRule, servedFree, servedLegacy],
      buffer: [freeRule, legacy],
      published: { no_negative__c: freeRule, legacy_rule: legacy },
    });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check']);
  });

  it('CONTROL: a published rule the draft has since removed is still the pair’s until the Save publishes', () => {
    const panel = pairRules({
      served: [packageRule, servedFree],
      buffer: [],
      published: { no_negative__c: freeRule },
    });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check']);
  });
});
