// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which removals of a stored datasource ask the `datasource-admin` service,
 * and that its refusal is answered as it is. The guard itself, over the real
 * plugins and a real database, is pinned in `@objectstack/runtime`
 * (`package-default-datasource-47568.test.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
// Paid at collection, never inside a case (`check:test-source-alias`).
import '@objectstack/lint';
import { heldNameDeleteRefusal, heldNameDeleteVerdict, type HeldNameRemovalHost } from './protocol-held-name.js';

const REFUSAL = Object.assign(new Error('still bound'), { code: 'DATASOURCE_ADMIN_ERROR', status: 400 });

function hostOf(over: { rows?: Array<{ package_id: string | null }>; channel?: string; service?: unknown } = {}) {
  const removalRefusal = vi.fn(async (_name: string) => REFUSAL);
  const service = 'service' in over ? over.service : { removalRefusal };
  const host = {
    authoringChannel: over.channel,
    engine: {},
    readItemActiveRows: async () => over.rows ?? [{ package_id: 'com.acme.ops' }],
    getServicesRegistry: () => new Map(service === undefined ? [] : [['datasource-admin', service]]),
  } as unknown as HeldNameRemovalHost;
  return { host, removalRefusal };
}
const removal = { singularType: 'datasource', name: 'ledger', packageId: 'com.acme.ops', stillShipped: false };

describe('[#47784] the removal of a stored datasource is judged by its owner', () => {
  it('the delete door and a commit revert answer the refusal as it is', async () => {
    const { host, removalRefusal } = hostOf();
    expect((await heldNameDeleteVerdict(host, removal)).refusal).toBe(REFUSAL);
    expect(await heldNameDeleteRefusal(host, removal)).toBe(REFUSAL);
    expect(removalRefusal.mock.calls).toEqual([['ledger'], ['ledger']]);
  });

  it.each<[string, Parameters<typeof hostOf>[0], Partial<typeof removal>]>([
    ['another stored row of the name still defines it', { rows: [{ package_id: 'com.acme.ops' }, { package_id: null }] }, {}],
    ['the kernel is a package author\'s own', { channel: 'package-author' }, {}],
    ['another type is removed', {}, { singularType: 'view' }],
  ])('not asked where %s', async (_case, over, change) => {
    const { host, removalRefusal } = hostOf(over);
    expect(await heldNameDeleteRefusal(host, { ...removal, ...change })).toBeUndefined();
    expect(removalRefusal).not.toHaveBeenCalled();
  });

  it('whether code defines the name is the service\'s to say', async () => {
    const { host, removalRefusal } = hostOf();
    expect(await heldNameDeleteRefusal(host, { ...removal, stillShipped: true })).toBe(REFUSAL);
    expect(removalRefusal).toHaveBeenCalledTimes(1);
  });

  it.each([['no service', undefined], ['a service without the judge', {}]])('a host with %s removes as before', async (_case, service) => {
    expect(await heldNameDeleteRefusal(hostOf({ service }).host, removal)).toBeUndefined();
  });

  it('a judge that cannot read fails the removal', async () => {
    const service = { removalRefusal: async () => { throw new Error('listing failed'); } };
    await expect(heldNameDeleteVerdict(hostOf({ service }).host, removal)).rejects.toThrow('listing failed');
  });
});
