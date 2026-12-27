// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] `SchemaRegistry.markObjectExtensionUnread` marks a package's
 * standing `'extend'` layer as not read WHERE IT STANDS: it reads the layer
 * under the key the object is filed under (not the caller's raw spelling), and
 * it keeps the layer's keys, its priority and its place in the fold. Both are
 * what `markStoredRowNotRead` leans on, and both are easy to lose — a raw-key
 * read passes a folded object over, and a re-registration moves the layer after
 * its equal-priority peers.
 */

import { describe, it, expect } from 'vitest';
import { SchemaRegistry } from './registry.js';

const quiet = () => {
  const r = new SchemaRegistry({ multiTenant: false });
  (r as any).logLevel = 'silent';
  return r;
};

const owner = (name: string) => ({ name, label: name, fields: { name: { name: 'name', type: 'text', label: 'name' } } }) as any;
const layerOf = (r: SchemaRegistry, fqn: string, packageId: string) =>
  r.getObjectContributors(fqn).find((c) => c.ownership === 'extend' && c.packageId === packageId)!;

describe('markObjectExtensionUnread', () => {
  // S1 — the layer is read under the key it is FILED under, not the caller's spelling.
  it('marks a standing layer whose object the caller names by a short name that folds to another key', () => {
    const r = quiet();
    r.registerObject(owner('crm__deal')); // short name `deal` folds to FQN `crm__deal`
    r.registerObjectExtension({ extend: 'crm__deal', fields: { note__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom');

    const marked = r.markObjectExtensionUnread('deal', 'com.acme.crm.custom'); // the SHORT name — differs from the filed key

    expect(marked).toBe(true);
    const contributors = r.getObjectContributors('crm__deal').filter((c) => c.ownership === 'extend');
    expect(contributors).toHaveLength(1); // kept, never a second standing-alone entry under `deal`
    expect(r.getObjectContributors('deal')).toEqual([]); // nothing was filed under the short name
    const def = layerOf(r, 'crm__deal', 'com.acme.crm.custom').definition as Record<string, unknown>;
    expect(def._unreadableBody).toBe(true);
    expect((def.fields as Record<string, unknown>).note__c).toBeDefined(); // the layer's own keys are kept
  });

  // S2 — marking must not move the layer among its equal-priority peers.
  it('keeps the layer\'s priority and its place in the fold, and is idempotent', () => {
    const r = quiet();
    r.registerObject(owner('crm_deal'));
    r.registerObjectExtension({ extend: 'crm_deal', fields: { a__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom'); // A, first
    r.registerObjectExtension({ extend: 'crm_deal', fields: { b__c: { type: 'text' } }, priority: 200 }, 'com.vendor.addon'); // B, second, same priority

    const order = () => r.getObjectContributors('crm_deal').filter((c) => c.ownership === 'extend').map((c) => c.packageId);
    const before = order();
    expect(before).toEqual(['com.acme.crm.custom', 'com.vendor.addon']); // A before B, the tie-winner is A

    const rev = r.objectRevision;
    expect(r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom')).toBe(true);

    const a = layerOf(r, 'crm_deal', 'com.acme.crm.custom');
    expect((a.definition as Record<string, unknown>)._unreadableBody).toBe(true);
    expect(a.priority).toBe(200); // priority unchanged
    expect(order()).toEqual(before); // A is STILL before B — a re-registration would have put it after
    expect(r.objectRevision).toBe(rev + 1); // one contributor mutation, caches invalidated

    const rev2 = r.objectRevision;
    expect(r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom')).toBe(true); // already marked
    expect(r.objectRevision).toBe(rev2); // idempotent: no second mutation
  });

  // S2 — the mark goes off at the layer's next registration (whole) or its withdrawal.
  it('the mark is taken off by a re-registration and by a withdrawal', () => {
    const r = quiet();
    r.registerObject(owner('crm_deal'));
    r.registerObjectExtension({ extend: 'crm_deal', fields: { a__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom');
    r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom');
    expect((layerOf(r, 'crm_deal', 'com.acme.crm.custom').definition as Record<string, unknown>)._unreadableBody).toBe(true);

    r.registerObjectExtension({ extend: 'crm_deal', fields: { a__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom');
    expect((layerOf(r, 'crm_deal', 'com.acme.crm.custom').definition as Record<string, unknown>)._unreadableBody).toBeUndefined(); // replaced whole

    r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom');
    expect(r.withdrawObjectExtension('crm_deal', 'com.acme.crm.custom')).toBe(true);
    expect(r.getObjectContributors('crm_deal').filter((c) => c.ownership === 'extend')).toEqual([]);
  });

  // No standing layer: the method says so, and the caller files the mark on its own.
  it('returns false when the package contributes no standing layer', () => {
    const r = quiet();
    r.registerObject(owner('crm_deal'));
    expect(r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom')).toBe(false);
  });
});
