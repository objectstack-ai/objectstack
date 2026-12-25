// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45058] Two packages' hooks of one name are both bound, each its own.
 *
 * `selectAuthoredHooks` and the resync that calls it, over a REAL
 * `SchemaRegistry` (the shippers, the namespaces and the customization pair
 * are read off it). The running server, with its restarts and doors, is
 * `packages/qa/dogfood/test/hook-same-name-two-packages-45058.dogfood.test.ts`.
 */

import { describe, expect, it, vi } from 'vitest';
import { storedInEnvironment, withAppAutomationOwner } from '@objectstack/core';
import { selectAuthoredHooks, type AuthoredHookSources } from './authored-hook-selection.js';
import { ObjectQLPlugin } from './plugin.js';
import type { ObjectQL } from './engine.js';
import { SchemaRegistry } from './registry.js';

const CRM = 'com.qa.crm';
const NAME = 'stamp';

/** A registry holding each package of `namespaces`, of which `shippers` ship a hook {@link NAME}. */
function registryOf(namespaces: Record<string, string | undefined>, shippers: string[] = [CRM]) {
  const registry = new SchemaRegistry({ logLevel: 'silent' } as never);
  for (const [id, namespace] of Object.entries(namespaces)) {
    registry.installPackage({ id, name: id, ...(namespace === undefined ? {} : { namespace }), version: '1.0.0', type: 'app' } as never, 'code');
  }
  for (const id of shippers) registry.registerItem('hook', hook(`shipped by ${id}`) as never, 'name', id);
  return registry;
}
const NAMESPACES = { [CRM]: 'crm', 'com.qa.hr': 'hr', 'com.qa.ops': 'ops', 'com.qa.bare': undefined, [`${CRM}.custom`]: 'crm_custom' };

const hook = (label: string, name = NAME) => ({ name, label, object: 'crm_account', events: ['beforeInsert'], body: { language: 'js', source: 'return;' } });
/** A stored row's hook, stamped with the package its ROW names, as the resync's read stamps it. */
const stored = (packageId: string | null, label = `saved in ${packageId}`, name = NAME) =>
  withAppAutomationOwner({ ...hook(label, name), ...(packageId === null ? {} : { _packageId: packageId }) }, storedInEnvironment(packageId));

function select(registry: SchemaRegistry, sources: Partial<AuthoredHookSources>) {
  const { bindable, artifactSkipped } = selectAuthoredHooks(
    { registry }, { service: null, stored: null, ...sources }, (name) => registry.getArtifactItem('hook', name) !== undefined,
  );
  return { bound: bindable.map((h) => h.label), artifactSkipped };
}

describe('the hooks the resync binds of one name (#45058)', () => {
  it('beside a hook another package ships, a package\'s own is bound; both of two packages\' are', () => {
    const registry = registryOf(NAMESPACES);
    expect(select(registry, { stored: [stored('com.qa.hr'), stored('com.qa.ops')] }))
      .toEqual({ bound: ['saved in com.qa.hr', 'saved in com.qa.ops'], artifactSkipped: 0 });
  });

  it.each([
    ['the shipping package\'s own row', CRM],
    ['a row of its customization pair', `${CRM}.custom`],
    ['a row of a package that declares no namespace', 'com.qa.bare'],
    ['a row of a package that is not installed', 'com.qa.gone'],
    ['a row with no package', null],
  ])('beside a shipped hook, %s stays unbound: the shipped one runs, once', (_what, packageId) => {
    expect(select(registryOf(NAMESPACES), { stored: [stored(packageId)] })).toEqual({ bound: [], artifactSkipped: 1 });
    // CONTROL: with nothing shipped, the same row is the one hook of the name.
    expect(select(registryOf(NAMESPACES, []), { stored: [stored(packageId)] }).bound).toEqual([`saved in ${packageId}`]);
  });

  it('judges a row by the package its row names, never by one its body claims', () => {
    const claims = withAppAutomationOwner({ ...hook('claims hr'), _packageId: 'com.qa.hr' }, storedInEnvironment(CRM));
    expect(select(registryOf(NAMESPACES), { stored: [claims] }).bound).toEqual([]);
  });

  it('is judged against every package that ships the name', () => {
    const registry = registryOf(NAMESPACES, [CRM, 'com.qa.ops']);
    expect(select(registry, { stored: [stored('com.qa.hr'), stored('com.qa.ops')] }))
      .toEqual({ bound: ['saved in com.qa.hr'], artifactSkipped: 1 });
  });

  it('a hook with no package gives way to a package\'s of the name, and to no other name\'s', () => {
    const registry = registryOf(NAMESPACES, []);
    for (const rows of [[stored('com.qa.hr'), stored(null)], [stored(null), stored('com.qa.hr')]]) {
      expect(select(registry, { stored: rows }).bound).toEqual(['saved in com.qa.hr']);
    }
    expect(select(registry, { stored: [stored(null), stored('com.qa.hr', 'other name', 'other')] }).bound)
      .toEqual(['saved in null', 'other name']);
  });

  it('the metadata service\'s copy of a stored row is not a second hook: the row replaces it', () => {
    const registry = registryOf(NAMESPACES);
    const copy = (packageId: string) => ({ ...hook(`copy of ${packageId}`), _packageId: packageId });
    expect(select(registry, { service: [copy(CRM), copy('com.qa.hr'), copy('com.qa.ops')], stored: [stored('com.qa.hr')] }))
      .toEqual({ bound: ['saved in com.qa.hr', 'copy of com.qa.ops'], artifactSkipped: 1 });
  });
});

describe('ObjectQLPlugin.resyncAuthoredHooks (#45058)', () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const ctx = { logger, getService: (name: string) => { throw new Error(`service '${name}' not registered`); } };

  it('binds the rows of two packages beside the hook a third ships', async () => {
    const row = (id: string, packageId: string) => ({
      id, type: 'hook', name: NAME, state: 'active', package_id: packageId, metadata: JSON.stringify(hook(`saved in ${packageId}`)),
    });
    const rows = [row('1', 'com.qa.hr'), row('2', 'com.qa.ops'), row('3', CRM)];
    const ql = {
      registry: registryOf(NAMESPACES),
      bindHooks: vi.fn(),
      unregisterHooksByPackage: vi.fn(),
      find: vi.fn(async (_object: string, query: any) => (query?.where?.type === 'hook' ? rows : [])),
    };
    await (new ObjectQLPlugin({ ql: ql as unknown as ObjectQL }) as any).resyncAuthoredHooks(ctx);
    expect(ql.bindHooks.mock.calls.map(([hooks, opts]) => [opts, hooks.map((h: { label: string }) => h.label)]))
      .toEqual([[{ packageId: 'metadata-service' }, ['saved in com.qa.hr', 'saved in com.qa.ops']]]);
  });
});
