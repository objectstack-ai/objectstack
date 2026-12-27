// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #39661, ruling 7411414171 (B) — a validation rule the customization pair's
 * object extension adds never replaces or switches off a package's rule.
 *
 * The pair's extension is the customer's layer (ADR-0146 D10): its stored row
 * registers as an `extend` contributor carrying `_provenance: 'org'`
 * (`registrableObjectExtension`). Before this card the fold merged its rules
 * BY NAME exactly as it merges two code layers (ADR-0029 D9.2a), so a pair
 * rule bearing a package rule's name replaced that rule whole, and
 * `active: false` turned it off. What is pinned here:
 *
 *  1. a stored pair rule under a package rule's name does not change the
 *     condition the object enforces, `active: false` and a changed condition
 *     alike: the package's rule runs, and the copy is reported once (no throw),
 *     as ruling 6545641964 has the object door's load path do;
 *  2. the vendor-upgrade case: a package version that adds a rule under a name
 *     the pair already holds (unsuffixed, from before the suffix rule) runs
 *     the package's rule;
 *  3. a suffixed pair rule runs beside the package's rule;
 *  4. CONTROL: between two code layers a later layer's same-named rule still
 *     replaces the earlier one (D9.2a, unchanged).
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SchemaRegistry } from './registry.js';
import { ObjectQL } from './index.js';

const OBJ = 'crm_account';
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
const PARTNER = 'com.partner.crm-ext';

const CAP = 'record.amount > 100';
const fields = {
  amount: { type: 'number', label: 'Amount' },
  note: { type: 'text', label: 'Note' },
};
const packageRule = (overrides: Record<string, unknown> = {}) => ({
  type: 'script',
  name: 'credit_cap',
  message: 'The amount is over the credit cap.',
  condition: CAP,
  ...overrides,
});
const ownerBody = (rules: unknown[] = [packageRule()]) => ({ name: OBJ, label: 'Account', fields, validations: rules });
/** The pair's stored row as the sync registers it (`registrableObjectExtension`). */
const pairRow = (rules: unknown[]) => ({ extend: OBJ, validations: rules, _provenance: 'org' });

function registryWith(pairRules: unknown[], owner: unknown[] = [packageRule()]) {
  const registry = new SchemaRegistry({ multiTenant: false });
  registry.logLevel = 'silent';
  registry.registerObject(ownerBody(owner) as never, BASE, undefined, 'own');
  registry.registerObjectExtension(pairRow(pairRules) as never, PAIR);
  return registry;
}

const servedRules = (registry: SchemaRegistry) =>
  ((registry.getObject(OBJ) as unknown as { validations?: Array<Record<string, unknown>> }).validations ?? []).map((r) => ({
    name: r.name, condition: r.condition, ...(r.active === undefined ? {} : { active: r.active }),
  }));

function makeDriver() {
  const rows = new Map<string, unknown>();
  return {
    name: 'com.objectstack.driver.memory.pair-rule',
    version: '1.0.0',
    async connect() { /* noop */ },
    async disconnect() { /* noop */ },
    async initObjects() { /* noop */ },
    async find() { return [...rows.values()]; },
    async findOne() { return null; },
    async count() { return rows.size; },
    async create(_o: string, data: Record<string, unknown>) { rows.set(String(data.id), data); return data; },
    async update(_o: string, data: unknown) { return data; },
    async delete() { return false; },
  } as never;
}

/** Boot an engine with the package's object and the pair's row; answer whether an insert of `record` is refused. */
async function insertRefused(pairRules: unknown[], record: Record<string, unknown>): Promise<boolean> {
  const engine = new ObjectQL();
  engine.registerDriver(makeDriver(), true);
  await engine.init();
  try {
    engine.registry.registerObject(ownerBody() as never, BASE, undefined, 'own');
    engine.registry.registerObjectExtension(pairRow(pairRules) as never, PAIR);
    try {
      await engine.insert(OBJ, record);
      return false;
    } catch {
      return true;
    }
  } finally {
    await engine.destroy();
  }
}

afterEach(() => { vi.restoreAllMocks(); });

describe('#44447 — the organization customization package is the customer\'s layer too', () => {
  it('its same-named rule does not replace the package\'s rule; its suffixed rule runs beside it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject(ownerBody() as never, BASE, undefined, 'own');
    registry.registerObjectExtension(
      pairRow([packageRule({ active: false }), packageRule({ name: 'added__c' })]) as never,
      'com.objectstack.organization-customization',
    );
    expect(servedRules(registry)).toEqual([{ name: 'credit_cap', condition: CAP }, { name: 'added__c', condition: CAP }]);
  });
});

describe('#39661 — a stored pair rule under a package rule\'s name does not change the condition the object enforces', () => {
  it('`active: false` on a same-named pair rule does not switch the package rule off', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith([packageRule({ active: false, message: 'Off.' })]);
    expect(servedRules(registry)).toEqual([{ name: 'credit_cap', condition: CAP }]);
  });

  it('a same-named pair rule with its own condition does not replace the package rule', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith([packageRule({ condition: 'record.amount > 1000000' })]);
    expect(servedRules(registry)).toEqual([{ name: 'credit_cap', condition: CAP }]);
  });

  it('the engine still refuses what the package rule refuses, with the pair\'s switched-off copy stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await insertRefused([packageRule({ active: false })], { id: 'a1', amount: 500 })).toBe(true);
    // CONTROL: a record the package rule admits is admitted.
    expect(await insertRefused([packageRule({ active: false })], { id: 'a2', amount: 5 })).toBe(false);
  });

  it('the stored copy is reported once, at error, naming the rule, the object and the pair; nothing throws', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const registry = registryWith([packageRule({ active: false })]);
    registry.getObject(OBJ);
    registry.getObject(OBJ);
    const lines = error.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('credit_cap') && l.includes(PAIR));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(OBJ);
  });
});

describe('#39661 — the vendor-upgrade collision', () => {
  it('a package version that adds a rule the pair already holds runs the package\'s rule', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const pairOld = { type: 'script', name: 'fresh_rule', message: 'Customer.', condition: 'record.note == "x"' };
    const registry = registryWith([pairOld]);
    expect(servedRules(registry)).toEqual([
      { name: 'credit_cap', condition: CAP },
      { name: 'fresh_rule', condition: 'record.note == "x"' },
    ]);
    // The upgrade: the package's next version ships `fresh_rule` itself.
    const upgraded = { type: 'script', name: 'fresh_rule', message: 'Vendor.', condition: 'record.amount < 0' };
    registry.registerObject(ownerBody([packageRule(), upgraded]) as never, BASE, undefined, 'own');
    expect(servedRules(registry)).toEqual([
      { name: 'credit_cap', condition: CAP },
      { name: 'fresh_rule', condition: 'record.amount < 0' },
    ]);
  });
});

describe('#39661 — what stays', () => {
  it('a suffixed pair rule runs beside the package rule', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const own = { type: 'script', name: 'credit_cap__c', message: 'Ours.', condition: 'record.amount > 50' };
    const registry = registryWith([own]);
    expect(servedRules(registry)).toEqual([
      { name: 'credit_cap', condition: CAP },
      { name: 'credit_cap__c', condition: 'record.amount > 50' },
    ]);
    expect(error.mock.calls.filter((c) => String(c[0]).includes(PAIR))).toEqual([]);
  });

  it('CONTROL (ADR-0029 D9.2a): between two code layers a later layer\'s same-named rule replaces the earlier one', () => {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject(ownerBody() as never, BASE, undefined, 'own');
    registry.registerObject({ name: OBJ, validations: [packageRule({ condition: 'record.amount > 7' })] } as never, PARTNER, undefined, 'extend');
    expect(servedRules(registry)).toEqual([{ name: 'credit_cap', condition: 'record.amount > 7' }]);
  });
});

describe('#39731 N3 — a `.custom` package installed as a built artifact never replaces a package rule in the compared set', () => {
  /** The pair's extension as a code layer (a built artifact): no `_provenance: 'org'`. */
  function registryWithBuiltPair(pairRules: unknown[]) {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject(ownerBody() as never, BASE, undefined, 'own');
    registry.registerObjectExtension({ extend: OBJ, validations: pairRules } as never, PAIR);
    return registry;
  }
  const pairCopy = packageRule({ condition: 'record.amount > 999999' });

  it('a tenant copy of the package rule, unchanged, is admitted: the compared rule is the package\'s, not the pair\'s', () => {
    const registry = registryWithBuiltPair([pairCopy]);
    expect(registry.tenantRuleCopyRefusal(OBJ, { name: OBJ, validations: [packageRule()] })).toBeNull();
  });

  it('a tenant copy carrying the pair\'s condition changes the package rule, and is refused', () => {
    const registry = registryWithBuiltPair([pairCopy]);
    const refusal = registry.tenantRuleCopyRefusal(OBJ, { name: OBJ, validations: [pairCopy] }) as (Error & { code?: string }) | null;
    expect(refusal).not.toBeNull();
    expect(refusal?.message).toContain('credit_cap');
  });

  it('CONTROL: a code extender that is not `.custom` still replaces the rule by name (D9.2a)', () => {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.registerObject(ownerBody() as never, BASE, undefined, 'own');
    registry.registerObjectExtension({ extend: OBJ, validations: [pairCopy] } as never, PARTNER);
    expect(registry.tenantRuleCopyRefusal(OBJ, { name: OBJ, validations: [pairCopy] })).toBeNull();
  });
});
