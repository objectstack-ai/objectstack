// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39738 (ruling 7411414171, B) — which served rules the
 * Validations tab lists as the package's, and which of the customer's rules it
 * marks as not running, are the server's word: the served object read's
 * `_validationRuleProvenance`, each served rule with the package the registry
 * fold took it from and each held pair copy with the package whose rule runs.
 * The tab never compares rule bodies, so where a body comparison and the
 * server disagree, the server wins (objectstack#39661 was the comparison).
 */

import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { NO_PAIR_RULE_PROVENANCE, pairRuleProvenance, usePairRules, type PairRuleProvenance } from './pairValidations';

const BASE = 'com.acme.billing';
const PAIR = 'com.acme.billing.custom';
const PARTNER = 'com.partner.billing-ext';

const packageRule = { type: 'script', name: 'credit_check', message: 'Package says no', condition: 'record.amount > 100' };
/** The customer's own rule, under a free suffixed name. */
const freeRule = { type: 'script', name: 'no_negative__c', message: '金额不能为负', condition: 'record.amount < 0' };
const partnerRule = { type: 'script', name: 'tax_check', message: 'Partner says no', condition: 'record.amount > 9' };

const provenance = (entries: unknown[], pair: string | null = PAIR) =>
  pairRuleProvenance({ name: 'invoice', _validationRuleProvenance: entries }, pair);

function pairRules(input: { served: unknown[]; buffer: unknown[]; provenance: PairRuleProvenance }) {
  const { result } = renderHook(() =>
    usePairRules({
      open: { body: { extend: 'invoice', validations: input.buffer }, ruleProvenance: input.provenance },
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

describe('pairRuleProvenance: the pair’s part of the served rule provenance (objectstack#39738)', () => {
  it('names the served rules the server gives the pair, and the pair’s held copies with the package whose rule runs', () => {
    const read = provenance([
      { name: 'credit_check', packageId: BASE, state: 'active' },
      { name: 'tax_check', packageId: PARTNER, state: 'active' },
      { name: 'no_negative__c', packageId: PAIR, state: 'active' },
      { name: 'credit_check', packageId: PAIR, state: 'held', heldBy: BASE },
    ]);
    expect([...read.pairOwned]).toEqual(['no_negative__c']);
    expect([...read.held]).toEqual([['credit_check', BASE]]);
  });

  it('CONTROL: no decoration (no package extends the object), or no pair, reads as nothing of the pair’s', () => {
    expect(pairRuleProvenance({ name: 'invoice' }, PAIR)).toBe(NO_PAIR_RULE_PROVENANCE);
    expect(provenance([{ name: 'no_negative__c', packageId: PAIR, state: 'active' }], null)).toBe(NO_PAIR_RULE_PROVENANCE);
    expect(pairRuleProvenance(null, PAIR)).toBe(NO_PAIR_RULE_PROVENANCE);
  });
});

describe('usePairRules: the package’s rules and the held ones are the server’s word (objectstack#39738)', () => {
  it('a served rule the server gives the pair is the customer’s; every other is the package’s, an extender’s included', () => {
    const panel = pairRules({
      served: [packageRule, partnerRule, freeRule],
      buffer: [freeRule],
      provenance: provenance([
        { name: 'credit_check', packageId: BASE, state: 'active' },
        { name: 'tax_check', packageId: PARTNER, state: 'active' },
        { name: 'no_negative__c', packageId: PAIR, state: 'active' },
      ]),
    });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check', 'tax_check']);
    expect(panel.heldRules.size).toBe(0);
  });

  it('a pair copy IDENTICAL to the package’s rule, which a body comparison read as the customer’s, is held and the package’s rule stays listed', () => {
    const panel = pairRules({
      served: [packageRule, freeRule],
      buffer: [{ ...packageRule }, freeRule],
      provenance: provenance([
        { name: 'credit_check', packageId: BASE, state: 'active' },
        { name: 'no_negative__c', packageId: PAIR, state: 'active' },
        { name: 'credit_check', packageId: PAIR, state: 'held', heldBy: BASE },
      ]),
    });
    expect(panel.packageRules).toEqual([packageRule]);
    expect([...panel.heldRules]).toEqual([['credit_check', BASE]]);
  });

  it('a pair rule served under a name the pair’s buffer does not declare is still the customer’s when the server says so', () => {
    // A stale buffer (the published row read before a publish landed) declares nothing; the server's word stands.
    const panel = pairRules({
      served: [packageRule, freeRule],
      buffer: [],
      provenance: provenance([
        { name: 'credit_check', packageId: BASE, state: 'active' },
        { name: 'no_negative__c', packageId: PAIR, state: 'active' },
      ]),
    });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check']);
  });

  it('CONTROL: with no provenance served, every served rule is the package’s and nothing is held', () => {
    const panel = pairRules({ served: [packageRule, partnerRule], buffer: [freeRule], provenance: NO_PAIR_RULE_PROVENANCE });
    expect(namesOf(panel.packageRules)).toEqual(['credit_check', 'tax_check']);
    expect(panel.heldRules.size).toBe(0);
  });
});
