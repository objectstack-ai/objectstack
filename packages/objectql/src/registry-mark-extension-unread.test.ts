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
import { ObjectQL } from './engine.js';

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

  // S5 — a mark written inside a registration run that then refuses is rolled back
  // with the run: the mark is a NEW contributor in the slot, so the restore puts the
  // ORIGINAL (unmarked) layer back, not a layer carrying the mark.
  it('a refused registration run puts the unmarked layer back', () => {
    const r = quiet();
    r.registerObject(owner('crm_deal'));
    r.registerObjectExtension({ extend: 'crm_deal', fields: { a__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom');

    expect(() => r.restoringOnRefusal(() => {
      r.markObjectExtensionUnread('crm_deal', 'com.acme.crm.custom');
      expect((layerOf(r, 'crm_deal', 'com.acme.crm.custom').definition as Record<string, unknown>)._unreadableBody).toBe(true); // marked inside the run
      throw new Error('refused');
    })).toThrow('refused');

    const back = layerOf(r, 'crm_deal', 'com.acme.crm.custom');
    expect((back.definition as Record<string, unknown>)._unreadableBody).toBeUndefined(); // the mark did not survive the rollback
    expect((back.definition as Record<string, unknown>).fields).toBeDefined(); // the original layer is intact
  });

  // S4 — the arrangement where the two keys diverge: `vendor__deal` is registered
  // FIRST and `deal` itself SECOND, so both sit under the short name `deal` with the
  // prefixed one first. `resolveObjectKey('deal')` returns that first match
  // (`vendor__deal`), but a row with `extend: 'deal'` is FILED under `extensionTargetKey`
  // = `deal` (an explicit key beats the short-name fold). So the mark and the
  // withdrawal must read `extensionTargetKey`, not `resolveObjectKey`, or they look
  // under `vendor__deal` and miss the layer standing under `deal`.
  describe('two keys share the short name, the prefixed one registered first', () => {
    const arrange = () => {
      const r = quiet();
      r.registerObject(owner('vendor__deal')); // short name `deal`, FIRST under it
      r.registerObject(owner('deal')); // `deal` itself is also a key, SECOND under the short name
      r.registerObjectExtension({ extend: 'deal', fields: { note__c: { type: 'text' } }, _provenance: 'org', priority: 200 }, 'com.acme.crm.custom');
      return r;
    };

    it('resolveObjectKey points at the other key, so the fix cannot lean on it', () => {
      const r = arrange();
      expect((r as any).resolveObjectKey('deal')).toBe('vendor__deal'); // the first match, NOT where the row is filed
      expect(r.getObjectContributors('deal').filter((c) => c.ownership === 'extend')).toHaveLength(1); // the layer is under `deal`
      expect(r.getObjectContributors('vendor__deal').filter((c) => c.ownership === 'extend')).toEqual([]); // not under `vendor__deal`
    });

    it('marks the layer under the registration key, not resolveObjectKey\'s first match', () => {
      const r = arrange();
      expect(r.markObjectExtensionUnread('deal', 'com.acme.crm.custom')).toBe(true); // found under `deal` via extensionTargetKey
      expect((layerOf(r, 'deal', 'com.acme.crm.custom').definition as Record<string, unknown>)._unreadableBody).toBe(true);
      expect(r.getObjectContributors('vendor__deal').filter((c) => c.ownership === 'extend')).toEqual([]); // nothing mis-filed under the other key
    });

    it('withdraws the layer under the registration key, not resolveObjectKey\'s first match', () => {
      const r = arrange();
      expect(r.withdrawObjectExtension('deal', 'com.acme.crm.custom')).toBe(true); // found and removed under `deal`
      expect(r.getObjectContributors('deal').filter((c) => c.ownership === 'extend')).toEqual([]);
    });
  });

  // S7 — the mark keeps the layer's IDENTITY, so the two readers that tell a layer
  // by the object it is still recognise it. `replacingPackageBody` (#35609) withdraws
  // the layer a package's previous body wrote when the next body drops the target —
  // but only the layer that is still the same object. A mark that REPLACED the
  // contributor would hand the reader a different object, and the dropped layer would
  // stay served (carrying any default-visibility key it holds). So: a body layer,
  // marked, then a body without the target leaves no layer.
  it('a marked body-written layer is still withdrawn when the package\'s next body drops the target', () => {
    const ql = new ObjectQL();
    ql.registry.logLevel = 'silent';
    ql.registerApp({ id: 'com.t.core', name: 'core', version: '1.0.0', type: 'app', namespace: 'crm', objects: [{ name: 'crm_line', label: 'Line', fields: { name: { name: 'name', type: 'text', label: 'Name' } } }] } as never);
    ql.registerApp({ id: 'com.t.mod', name: 'mod', version: '1.0.0', type: 'module', dependencies: { 'com.t.core': '^1.0.0' }, objectExtensions: [{ extend: 'crm_line', fields: { cb_a: { name: 'cb_a', type: 'text', label: 'A' } } }] } as never);

    const extendLayers = () => ql.registry.getObjectContributors('crm_line').filter((c) => c.ownership === 'extend').map((c) => c.packageId);
    expect(extendLayers()).toEqual(['com.t.mod']); // the body wrote the layer

    expect(ql.registry.markObjectExtensionUnread('crm_line', 'com.t.mod')).toBe(true); // a refused keyless stored row marks the standing (body) layer
    expect(extendLayers()).toEqual(['com.t.mod']); // still the same package's layer, in place

    ql.registerApp({ id: 'com.t.mod', name: 'mod', version: '1.0.1', type: 'module', dependencies: { 'com.t.core': '^1.0.0' }, objectExtensions: [] } as never); // the next body drops crm_line

    expect(extendLayers()).toEqual([]); // the marked layer is withdrawn — #35609 still tells it is the body's
    expect((ql.registry.getObject('crm_line') as Record<string, any>).fields.cb_a).toBeUndefined(); // its field is no longer served
  });
});
