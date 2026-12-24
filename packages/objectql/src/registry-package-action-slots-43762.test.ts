// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#43762, ADR-0150 D4] A package's body may ship one action name on two
// objects, or on an object and on none. The registry keeps each: the primary
// slot `<package>:<name>`, which the by-name reads answer, and one slot beside
// it per other object. These pins hold the slots through every write the
// registry has; the served answers are pinned end to end in the runtime's
// `action-pair-one-package-43762.integration.test.ts`.

import { beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';
import { SchemaRegistry } from './registry.js';
import { resolveActionByPackage } from './action-package-addressing.js';

const PKG = 'com.acme.sales';
const OTHER = 'com.acme.other';
const NAME = 'approve';
type Bound = string | undefined;

let registry: SchemaRegistry;
beforeEach(() => {
  registry = new SchemaRegistry();
  registry.logLevel = 'silent';
});

const action = (on: Bound, label = `${on ?? 'none'}`) => ({
  name: NAME, label, type: 'script', ...(on ? { objectName: on } : {}),
  body: { language: 'js', source: 'return 1;', capabilities: [] },
});
const put = (on: Bound, pkg = PKG, label?: string) => registry.registerItem('action', action(on, label), 'name' as never, pkg);
/** One registration of `pkg`'s body, shipping the name on each of `objects` in that order. */
const ship = (objects: readonly Bound[], pkg = PKG) => registry.replacingPackageBody(pkg, { id: pkg } as never, () => { for (const on of objects) put(on, pkg); });
const on = (item: unknown) => (item as { objectName?: string } | undefined)?.objectName ?? (item ? 'none' : undefined);
const kept = (pkg = PKG) => registry.getPackageOwnActions(NAME, pkg).map(on).sort();
const listed = () => registry.listItems('action').map((item) => (item as { label: string }).label).sort();
const resolved = (objectName: string) => {
  const answer = resolveActionByPackage<{ label: string }>(registry, { objectName, actionName: NAME });
  return answer.status === 'resolved' ? answer.item.label : answer.status;
};

describe('[#43762] the registry keeps a package\'s action on each object it binds', () => {
  it.each([
    [['lead', 'deal'], 'deal'], [['deal', 'lead'], 'lead'],
    [['lead', undefined], 'none'], [[undefined, 'lead'], 'none'],
    [['lead', undefined, 'deal'], 'none'], [['lead', 'deal', undefined], 'none'], [[undefined, 'deal', 'lead'], 'none'],
  ] as Array<[Bound[], string]>)('%j: every one is listed and read at its own object; by name, %s', (objects, byName) => {
    ship(objects);
    const all = objects.map((o) => o ?? 'none').sort();
    expect(kept()).toEqual(all);
    expect(listed()).toEqual(all);
    expect(on(registry.getItem('action', NAME))).toBe(byName);
    expect(on(registry.getArtifactItem('action', NAME, PKG))).toBe(byName);
    // The primary slot's is first of a package's own.
    expect(on(registry.getPackageOwnActions(NAME, PKG)[0])).toBe(byName);
    for (const object of ['lead', 'deal', 'global']) {
      const own = object === 'global' ? 'none' : object;
      expect(resolved(object), object).toBe(all.includes(own) ? own : all.includes('none') ? 'none' : 'not-found');
    }
    // One holder, however many objects.
    expect(registry.packageScopedHoldersOf('action', NAME)).toEqual([PKG]);
  });

  it('the same body registered again keeps the same set, and a new body keeps only what it ships', () => {
    ship(['lead', 'deal', undefined]);
    ship(['lead', 'deal', undefined]);
    expect(kept()).toEqual(['deal', 'lead', 'none']);
    for (const next of [['deal', 'lead'], ['lead'], [undefined, 'deal'], ['deal'], []] as Bound[][]) {
      ship(next);
      expect(kept(), JSON.stringify(next)).toEqual(next.map((o) => o ?? 'none').sort());
      expect(listed(), JSON.stringify(next)).toEqual(kept());
    }
  });

  it('an action one body declares twice on an object is one item, the later one', () => {
    registry.replacingPackageBody(PKG, { id: PKG } as never, () => { put('lead', PKG, 'first'); put('deal', PKG, 'deal'); put('lead', PKG, 'second'); });
    expect(listed()).toEqual(['deal', 'second']);
  });

  it('a registration outside a body replaces the action on its own object, else the one read by name', () => {
    ship(['lead', 'deal']);
    put('lead', PKG, 'lead again');
    expect(listed()).toEqual(['deal', 'lead again']);
    put('contact');
    expect(kept()).toEqual(['contact', 'lead']);
  });

  it('the items one run registers outside a body keep each object\'s action, and a new run keeps only its own', () => {
    const list = (objects: readonly Bound[]) => { const run = new Set<string>(); for (const o of objects) registry.registerItem('action', action(o), 'name' as never, PKG, { run }); };
    for (const next of [['lead', 'deal'], ['lead', 'deal', undefined], ['deal', undefined], ['lead', 'lead', 'deal'], ['contact']] as Bound[][]) {
      list(next);
      expect(kept(), JSON.stringify(next)).toEqual([...new Set(next.map((o) => o ?? 'none'))].sort());
      expect(listed(), JSON.stringify(next)).toEqual(kept());
    }
  });

  it('a removal by name takes the package\'s actions of the name on every object, and leaves another package\'s', () => {
    ship(['lead', 'deal', undefined]);
    ship(['contact'], OTHER);
    registry.unregisterItem('action', NAME);
    expect(kept()).toEqual([]);
    expect(kept(OTHER)).toEqual(['contact']);
    expect(listed()).toEqual(['contact']);
  });

  it('an uninstall takes every one of them, and leaves another package\'s', () => {
    ship(['lead', 'deal', undefined]);
    ship(['contact'], OTHER);
    registry.unregisterItemsByPackage(PKG);
    expect(kept()).toEqual([]);
    expect(listed()).toEqual(['contact']);
  });

  it('a body refused part way leaves the pair the previous body registered', () => {
    ship(['lead', 'deal']);
    const refusal = new Error('refused');
    expect(() => (registry as any).restoringOnRefusal(() => registry.replacingPackageBody(PKG, { id: PKG } as never, () => {
      put('deal', PKG, 'new deal'); put(undefined, PKG, 'new none'); throw refusal;
    }))).toThrow(refusal);
    expect(listed()).toEqual(['deal', 'lead']);
    expect(on(registry.getItem('action', NAME))).toBe('deal');
  });

  it('each object carries its own action, and one that moves to another object leaves the first', () => {
    const attached = (object: string) => ((registry.getObject(object) as any)?.actions ?? []).map((a: any) => a.objectName);
    for (const name of ['lead', 'deal']) registry.registerObject({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } } as never, PKG);
    ship(['lead', 'deal']);
    expect([attached('lead'), attached('deal')]).toEqual([['lead'], ['deal']]);
    ship(['lead']);
    expect([attached('lead'), attached('deal')]).toEqual([['lead'], []]);
    ship(['deal']);
    expect([attached('lead'), attached('deal')]).toEqual([[], ['deal']]);
  });

  it('a stored row over one of them takes its place on its own object only', () => {
    const attached = (object: string) => ((registry.getObject(object) as any)?.actions ?? []).filter((a: any) => a.name === NAME).map((a: any) => a.label);
    for (const name of ['lead', 'deal']) registry.registerObject({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } } as never, PKG);
    const customize = (on: Bound) => registry.registerItem('action', { ...action(on, `custom ${on ?? 'none'}`), _packageId: PKG, _provenance: 'org' }, 'name' as never, undefined, { storedRowPackage: PKG });
    const unshadow = () => registry.unregisterItemsByPackage(PKG);
    for (const objects of [['lead', 'deal'], ['deal', 'lead'], ['lead', 'deal', undefined]] as Bound[][]) for (const over of objects) {
      ship(objects);
      customize(over);
      expect([attached('lead'), attached('deal')], `${JSON.stringify(objects)} over ${over}`)
        .toEqual([[over === 'lead' ? 'custom lead' : 'lead'], [over === 'deal' ? 'custom deal' : 'deal']]);
      // By its own object each is the one the stored row is, or is not, over.
      for (const object of objects) expect(resolved(object ?? 'global')).toBe(object === over ? `custom ${over ?? 'none'}` : object ?? 'none');
      unshadow();
    }
    // A package with one action of the name: the row stands over it, as it did.
    ship(['lead']);
    customize('lead');
    expect(attached('lead')).toEqual(['custom lead']);
  });

  it('a stored row that names no package customizes the package\'s action on its own object, whichever slot holds it', () => {
    ship(['lead', 'deal']);
    for (const [object, environmentsOwn] of [['lead', []], ['deal', []], ['contact', ['contact']]] as const) {
      registry.registerItem('action', { ...action(object), _packageId: 'sys_metadata', _provenance: 'org' }, 'name' as never);
      expect(registry.getEnvironmentScopedActions(NAME).map(on), object).toEqual(environmentsOwn);
    }
  });

  it('the base\'s handler slots beneath a declared override on either object', async () => {
    const ql = new ObjectQL();
    ql.registry.logLevel = 'silent';
    ql.registry.replacingPackageBody(PKG, { id: PKG } as never, () => { for (const object of ['lead', 'deal']) ql.registry.registerItem('action', action(object), 'name' as never, PKG); });
    for (const object of ['lead', 'deal']) {
      ql.registerActionOverride(object, NAME, async () => 'override', 'metadata-service', PKG);
      ql.registerAction(object, NAME, async () => 'base', `app:${PKG}`);
      await expect(ql.executeAction(object, NAME, {}), object).resolves.toBe('override');
    }
  });
});
