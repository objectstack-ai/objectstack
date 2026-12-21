// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3, #42587] An object extension's `basedOn` (the app's version
 * the extension was written on, `ObjectExtensionSchema.basedOn`) survives
 * registration: `getObjectExtensionsOf` returns it, which is what the access
 * upgrade notice reads to tell adjustments made on the installed version from
 * ones an upgrade came after. The served object never carries it.
 *
 * Over the real `ObjectQL` engine's `registerApp`, the manifest door that
 * reads each entry through `objectExtensionContribution`.
 */
import { describe, expect, it } from 'vitest';
import { ObjectQL } from './engine.js';

const BASE = 'com.example.crm';
const PAIR = 'com.example.crm.custom';
const OPPORTUNITY = 'crm_opportunity';

const baseManifest = {
  id: BASE, name: 'crm', version: '4.0.0', type: 'app', namespace: 'crm',
  objects: [
    { name: OPPORTUNITY, label: 'Opportunity', sharingModel: 'public_read_write', fields: { name: { name: 'name', type: 'text' } } },
  ],
};

const pair = (objectExtensions: unknown[]) => ({
  id: PAIR, name: 'crm_custom', version: '1.0.0', type: 'app', namespace: 'crm_custom',
  dependencies: { [BASE]: '^4' }, objectExtensions,
});

function boot(objectExtensions: unknown[]) {
  const engine = new ObjectQL();
  (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
  engine.registerApp(baseManifest as never);
  engine.registerApp(pair(objectExtensions) as never);
  return engine.registry;
}

describe('[#42587] an object extension keeps its basedOn through registration', () => {
  it('getObjectExtensionsOf returns the basedOn the extension declares', () => {
    const registry = boot([{ extend: OPPORTUNITY, sharingModel: 'private', basedOn: '4.0.0' }]);
    const [extension] = registry.getObjectExtensionsOf(PAIR);
    expect(extension).toMatchObject({ extend: OPPORTUNITY, sharingModel: 'private', basedOn: '4.0.0' });
  });

  it('the served object does not carry basedOn, while the extension\'s sharingModel is served', () => {
    const registry = boot([{ extend: OPPORTUNITY, sharingModel: 'private', basedOn: '4.0.0' }]);
    const served = registry.getObject(OPPORTUNITY) as Record<string, unknown> | undefined;
    expect(served?.sharingModel).toBe('private');
    expect(served).not.toHaveProperty('basedOn');
  });

  it('CONTROL: an extension that declares no basedOn returns none', () => {
    const registry = boot([{ extend: OPPORTUNITY, sharingModel: 'private' }]);
    const [extension] = registry.getObjectExtensionsOf(PAIR);
    expect(extension).toMatchObject({ extend: OPPORTUNITY, sharingModel: 'private' });
    expect(extension).not.toHaveProperty('basedOn');
  });
});
