// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39738, ruling 7411414171 (B) — the registry reports, per validation rule of
 * a served object, the package the fold took it from and whether it runs, so a
 * console reads ownership instead of comparing rule bodies.
 *
 * Pinned here, over a real `SchemaRegistry` fold:
 *  1. each served rule names its package: the owner's, an `extend`
 *     contributor's (a partner's), the `.custom` pair's own suffixed rule;
 *  2. a pair copy under a name a package ships is reported `held`, naming the
 *     package whose rule runs, and is not served;
 *  3. a pair copy IDENTICAL to the package's rule is still `held` (the case a
 *     body comparison read as the customer's);
 *  4. the provenance is read off the served fold itself: every `active` entry
 *     is a served rule and every served rule has one;
 *  5. CONTROL: an object no package extends carries no provenance;
 *  6. the provenance rides on the served body, non-enumerable: no spread or
 *     serialisation of the body carries it.
 */

import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { SERVED_VALIDATION_RULE_PROVENANCE, servedValidationRuleProvenanceOf, type ValidationRuleProvenance } from '@objectstack/metadata-protocol';
import { SchemaRegistry } from './registry.js';
import { SERVED_VALIDATION_RULE_PROVENANCE as WRITTEN_UNDER, type ValidationRuleProvenance as WrittenShape } from './registry-pair-validation-rules.js';

const OBJ = 'crm_account';
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const PARTNER = 'com.partner.crm-ext';

const rule = (name: string, condition: string) => ({ type: 'script', name, message: `${name} refused.`, condition });
const CAP = rule('credit_cap', 'record.amount > 100');
const fields = { amount: { type: 'number', label: 'Amount' } };

function registryWith(opts: { partner?: unknown[]; pair?: unknown[] }) {
  const registry = new SchemaRegistry({ multiTenant: false });
  registry.logLevel = 'silent';
  registry.registerObject({ name: OBJ, label: 'Account', fields, validations: [CAP] } as never, BASE, undefined, 'own');
  if (opts.partner) registry.registerObject({ name: OBJ, validations: opts.partner } as never, PARTNER, undefined, 'extend');
  // The pair's stored row as the sync registers it (`registrableObjectExtension`).
  if (opts.pair) registry.registerObjectExtension({ extend: OBJ, validations: opts.pair, _provenance: 'org' } as never, PAIR);
  return registry;
}

const provenanceOf = (registry: SchemaRegistry) => servedValidationRuleProvenanceOf(registry.getObject(OBJ));

const servedNames = (registry: SchemaRegistry) =>
  ((registry.getObject(OBJ) as unknown as { validations?: Array<{ name: string }> }).validations ?? []).map((r) => r.name);

afterEach(() => { vi.restoreAllMocks(); });

describe('#39738 — each served rule names the package the fold took it from', () => {
  it('the owner\'s, a partner extender\'s and the pair\'s own suffixed rule are each reported active, under their package', () => {
    const registry = registryWith({ partner: [rule('partner_check', 'record.amount < 0')], pair: [rule('mine__c', 'record.amount == 7')] });
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'partner_check', packageId: PARTNER, state: 'active' },
      { name: 'mine__c', packageId: PAIR, state: 'active' },
    ]);
  });

  it('a pair copy under a package rule\'s name is held, naming the package whose rule runs, and is not served', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith({ pair: [rule('credit_cap', 'record.amount > 1000000'), rule('mine__c', 'record.amount == 7')] });
    expect(servedNames(registry)).toEqual(['credit_cap', 'mine__c']);
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'mine__c', packageId: PAIR, state: 'active' },
      { name: 'credit_cap', packageId: PAIR, state: 'held', heldBy: BASE },
    ]);
  });

  it('a pair copy identical to the package\'s rule is held too, and the served rule stays the package\'s', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith({ pair: [{ ...CAP }] });
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'credit_cap', packageId: PAIR, state: 'held', heldBy: BASE },
    ]);
  });

  it('a pair copy of a name a partner extender ships is held by the partner', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith({ partner: [rule('partner_check', 'record.amount < 0')], pair: [rule('partner_check', 'record.amount < 5')] });
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'partner_check', packageId: PARTNER, state: 'active' },
      { name: 'partner_check', packageId: PAIR, state: 'held', heldBy: PARTNER },
    ]);
  });

  it('every active entry is a served rule, and every served rule has one (read off the served fold)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith({ partner: [rule('partner_check', 'record.amount < 0')], pair: [rule('credit_cap', 'record.amount > 1'), rule('mine__c', 'record.amount == 7')] });
    const active = (provenanceOf(registry) ?? []).filter((e) => e.state === 'active').map((e) => e.name);
    expect(active).toEqual(servedNames(registry));
  });

  it('CONTROL: an object no package extends carries no provenance', () => {
    const registry = registryWith({});
    expect(servedNames(registry)).toEqual(['credit_cap']);
    expect(provenanceOf(registry)).toBeUndefined();
  });

  it('the provenance is not an enumerable key of the served body: a spread or a JSON copy does not carry it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith({ pair: [rule('mine__c', 'record.amount == 7')] });
    const served = registry.getObject(OBJ) as unknown as Record<string, unknown>;
    expect(provenanceOf(registry)).toHaveLength(2);
    expect(servedValidationRuleProvenanceOf({ ...served })).toBeUndefined();
    expect(servedValidationRuleProvenanceOf(JSON.parse(JSON.stringify(served)))).toBeUndefined();
    expect(Object.keys(served).some((k) => k.includes('rovenance') && k !== '_provenance')).toBe(false);
  });

  it('the fold writes under the very symbol the served object read reads', () => {
    expect(WRITTEN_UNDER).toBe(SERVED_VALIDATION_RULE_PROVENANCE);
    // The entry shape is spelled on both sides too (ADR-0076 D2 keeps the import out of `core`).
    expectTypeOf<WrittenShape>().toEqualTypeOf<ValidationRuleProvenance>();
  });

  it('CONTROL: an unknown object answers undefined', () => {
    expect(servedValidationRuleProvenanceOf(registryWith({}).getObject('no_such_object'))).toBeUndefined();
  });
});

/**
 * Two `.custom` packages extending one object can each hold a copy under one
 * packaged rule name: the save door lets a dependent's pair extend any object
 * in its dependency closure, and a package upgrade that starts shipping a name
 * both stored extensions already carry is reported at load, never refused.
 * Each held copy is reported under its own package; keyed by the rule name
 * alone, the second copy replaced the first, and a console reading the
 * dropped pair showed its non-running rule as live.
 */
describe('a held copy is recorded per holding package, not per rule name', () => {
  const OTHER_PAIR = 'com.acme.billing.custom';

  function registryWithTwoPairs(first: unknown[], second: unknown[]) {
    const registry = registryWith({ pair: first });
    registry.registerObjectExtension({ extend: OBJ, validations: second, _provenance: 'org' } as never, OTHER_PAIR);
    return registry;
  }

  it('two `.custom` packages holding one packaged name are both reported held, each under its own package', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWithTwoPairs([rule('credit_cap', 'record.amount > 1')], [rule('credit_cap', 'record.amount > 2')]);
    expect(servedNames(registry)).toEqual(['credit_cap']);
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'credit_cap', packageId: PAIR, state: 'held', heldBy: BASE },
      { name: 'credit_cap', packageId: OTHER_PAIR, state: 'held', heldBy: BASE },
    ]);
  });

  it('CONTROL: one `.custom` package holding the name still reports exactly one held copy', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWithTwoPairs([rule('credit_cap', 'record.amount > 1')], [rule('billing_only__c', 'record.amount == 3')]);
    expect(provenanceOf(registry)).toEqual([
      { name: 'credit_cap', packageId: BASE, state: 'active' },
      { name: 'billing_only__c', packageId: OTHER_PAIR, state: 'active' },
      { name: 'credit_cap', packageId: PAIR, state: 'held', heldBy: BASE },
    ]);
  });
});
